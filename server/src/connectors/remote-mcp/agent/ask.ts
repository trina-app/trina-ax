// `ask` and `ask_result`: an outside AI app asks the team's AI (docs/decisions/20261221-mcp-agent-ask.md). Each allowed
// question is one normal chat turn run as the person who connected the app, exactly as a question from Slack
// (integrations/slack/service.ts question()): their folders, skills, connections, engine, budget and usage, in a chat
// of their own that they can open and go on with in the app. A card the turn waits on (a question of the AI, a
// confirmation) is answered in the app through the chat's link, never through MCP: an outside model cannot answer it.
import type { AppContext } from '../../../context'
import type { Principal } from '../../../policy/access'
import { newId } from '../../../db'
import { audit } from '../../../admin/audit'
import { newChatEngine, turnEngine } from '../../../admin/engine-choice'
import { getChatRuntime } from '../../../chat/runtime'
import type { ChatRow } from '../../../chat/store'
import { HttpError } from '../../../http/errors'
import { redactorFor } from '../../../integrations/connections/redact'
import type { Grant, RemoteOAuth } from '../oauth'
import { AGENT_SCOPE } from '../policy'
import { agentSettings } from './settings'
import { decide, type GateResult } from './gate'
import { listSkills } from '../../../chat/skills'
import { answerFiles, previewsOf, PREVIEW_META, type MadeFile } from './outputs'
import { ASK_FILE, askFileTool, fileCall, fileTokens, FILE_TOKENS_META } from './file-view'
import { answerChoice, ASK_CARD_ANSWER, askCardAnswerTool, choicesOf, CHOICES_META } from './card-answer'

export const ASK = 'ask', ASK_RESULT = 'ask_result'
export const AGENT_TOOLS: ReadonlySet<string> = new Set([ASK, ASK_RESULT, ASK_CARD_ANSWER, ASK_FILE])
/** the client kind of these turns: the person is away from the app, as for Slack (cards wait inside the call) */
export const MCP_CLIENT = 'mcp'
export const QUESTION_MAX = 8000
/** how long one call waits for the answer before it answers "running" (Codex ends a tool call at 60 s) */
export const WAIT_MS = 45_000
const POLL_MS = 400

export const askTool = {
  name: ASK,
  description: 'Ask the team\'s own AI (this company\'s agent) and get its answer. It runs as you, with your team folders, the team\'s skills and rules, the team\'s connected services (for example Google, Slack, Linear) and your permissions; it may take actions, and anything that needs your OK waits in the Trina app (the answer gives the link). Use it for questions about the company, its documents, its processes and its data, or for work the company\'s tools should do. Write a complete question: the team\'s AI does not see this conversation. To ask a follow-up in the same chat, pass the earlier ask_id as follow_up_of. If the answer is not ready within about 45 seconds you get { status: "running", ask_id }: call ask_result with that ask_id.',
  inputSchema: { type: 'object', properties: { question: { type: 'string', minLength: 1, maxLength: QUESTION_MAX, description: 'The whole question or task, in any language.' }, follow_up_of: { type: 'string', maxLength: 64, description: 'Optional: the ask_id of an earlier ask, to continue its chat.' } }, required: ['question'], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  // MCP Apps: the answer page (ui.ts ASK_UI_URI); the flat key is the older form some hosts still read
  _meta: { ui: { resourceUri: 'ui://trina/ask-answer' }, 'ui/resourceUri': 'ui://trina/ask-answer' },
}
export const askResultTool = {
  name: ASK_RESULT,
  description: 'The answer of an earlier ask, by its ask_id: { status: "done", answer } or still { status: "running" } (call again in a few seconds), { status: "needs_you", url } (the team\'s AI waits for your answer or OK in the Trina app: open the url), { status: "waiting_approval" } (an admin decides first) or { status: "refused", reason }.',
  inputSchema: { type: 'object', properties: { ask_id: { type: 'string', maxLength: 64 } }, required: ['ask_id'], additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: 'ui://trina/ask-answer' }, 'ui/resourceUri': 'ui://trina/ask-answer' },
}

export type AskStatus = 'done' | 'running' | 'needs_you' | 'waiting_approval' | 'refused' | 'failed'
export interface AskOut { status: AskStatus; ask_id: string; answer?: string; reason?: string; url?: string; sources?: string[]; files?: MadeFile[] }
export interface AskRow {
  id: string; grant_id: string; user_id: string; state: string; decision: string; decided_by: string; reason: string | null
  confidence: number | null; route: string | null; question: string | null; chat_id: string | null; turn_id: string | null
  message_id: string | null; created_at: string
}

/** The MCP tool result: text for every client, the same as structuredContent for clients that read it (MCP Apps). */
export const toolResult = (out: AskOut, meta?: Record<string, unknown>) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(out) }],
  structuredContent: out as unknown as Record<string, unknown>,
  ...(out.status === 'refused' || out.status === 'failed' ? { isError: true } : {}),
  // for the answer card only (MCP Apps gives a result's _meta to the page, not the model)
  ...(meta && Object.keys(meta).length ? { _meta: meta } : {}),
})

/** the tool result of an answer, with what only the card gets: previews of the small pictures it made (outputs.ts), and
 * the buttons of the question it waits on, each with its one-time token (card-answer.ts) */
const answerResult = (ctx: AppContext, grant: Grant, user: Principal, out: AskOut) => {
  const meta: Record<string, unknown> = {}
  if (out.status === 'done' && out.files?.length) {
    const p = previewsOf(ctx, user, out.files)
    if (Object.keys(p).length) meta[PREVIEW_META] = p
  }
  if (out.status === 'done' && (out.files?.length || out.sources?.length))
    meta[FILE_TOKENS_META] = fileTokens(grant, out.ask_id, user.id, [...(out.files ?? []), ...(out.sources ?? []).map(path => ({ path }))])
  if (out.status === 'needs_you' || out.status === 'waiting_approval') {
    const row = askRow(ctx, out.ask_id, user.id)
    const c = row ? choicesOf(ctx, grant, user, row) : []
    if (c.length) meta[CHOICES_META] = c
  }
  return toolResult(out, meta)
}
const error = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true })

export const askRow = (ctx: AppContext, id: string, userId: string) =>
  ctx.db.query('SELECT * FROM mcp_agent_asks WHERE id = ? AND user_id = ?').get(id, userId) as AskRow | null

/** Why this connection may not ask now, or null. */
export function askOff(ctx: AppContext, grant: Grant): string | null {
  if (!agentSettings(ctx.db).enabled) return 'This team has not opened its AI to AI apps. An owner or admin can turn it on in Admin › AI apps.'
  if (!(JSON.parse(grant.scopes) as string[]).includes(AGENT_SCOPE)) return 'This connection may not ask the team\'s AI. To ask, disconnect it in the AI app and connect again with "Ask the team\'s AI" ticked.'
  return null
}

/** The tools this connection lists: none while the switch is off or the scope was not granted. */
export const agentTools = (ctx: AppContext, grant: Grant) => askOff(ctx, grant) ? [] : [askTool, askResultTool, askCardAnswerTool, askFileTool]

export async function agentCall(ctx: AppContext, oauth: RemoteOAuth, grant: Grant, user: Principal, name: string, args: unknown, signal?: AbortSignal) {
  const off = askOff(ctx, grant)
  if (off) return error(off)
  const a = (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>
  if (name === ASK_FILE) {
    const ok = typeof a.ask_id === 'string' && typeof a.path === 'string' && typeof a.token === 'string' && (a.mode === 'page' || a.mode === 'text' || a.mode === 'download')
      && (a.page === undefined || (Number.isInteger(a.page) && (a.page as number) >= 1)) && Object.keys(a).every(k => ['ask_id', 'path', 'token', 'mode', 'page'].includes(k))
    if (!ok) return error('Invalid tool input: ask_file takes { ask_id, path, token, mode: page | text | download, page? }.')
    return fileCall(ctx, grant, user, a as { ask_id: string; path: string; token: string; mode: string; page?: number }, signal)
  }
  if (name === ASK_CARD_ANSWER) {
    const ok = typeof a.ask_id === 'string' && typeof a.request_id === 'string' && typeof a.token === 'string' && typeof a.value === 'string' && Object.keys(a).every(k => ['ask_id', 'request_id', 'token', 'value'].includes(k))
    if (!ok) return error('Invalid tool input: ask_card_answer takes { ask_id, request_id, token, value }.')
    const why = answerChoice(ctx, grant, user, a as { ask_id: string; request_id: string; token: string; value: string })
    return why ? error(why) : { content: [{ type: 'text' as const, text: JSON.stringify({ answered: true, ask_id: a.ask_id }) }] }
  }
  if (name === ASK_RESULT) {
    if (typeof a.ask_id !== 'string' || Object.keys(a).some(k => k !== 'ask_id')) return error('Invalid tool input: ask_result takes { ask_id }.')
    const row = askRow(ctx, a.ask_id, user.id)
    if (!row) return error('No such ask_id for you.')
    return answerResult(ctx, grant, user, await waitFor(ctx, oauth, row, signal))
  }
  const question = typeof a.question === 'string' ? a.question.trim() : ''
  if (!question || question.length > QUESTION_MAX || Object.keys(a).some(k => k !== 'question' && k !== 'follow_up_of') || (a.follow_up_of !== undefined && typeof a.follow_up_of !== 'string')) return error(`Invalid tool input: ask takes { question (1-${QUESTION_MAX} characters), follow_up_of? }.`)
  const earlier = typeof a.follow_up_of === 'string' ? askRow(ctx, a.follow_up_of, user.id) : null
  if (a.follow_up_of !== undefined && !earlier?.chat_id) return error('follow_up_of: no earlier answered ask with that id. Leave it out to start a new chat.')
  const rt = getChatRuntime(ctx), locale = rt.userLocale(user.id)
  const gate = await decide(ctx, { userId: user.id, role: user.role, groups: user.groups, question, locale, skills: () => listSkills(ctx.files, user).map(s => s.name) }, signal)
  const id = newId(), now = new Date().toISOString()
  const state = gate.decision === 'deny' ? 'refused' : gate.decision === 'escalate' ? 'escalated' : 'starting'
  ctx.db.query(`INSERT INTO mcp_agent_asks (id, grant_id, user_id, state, decision, decided_by, reason, confidence, route, jev_decision, question, chat_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, grant.id, user.id, state, gate.decision, gate.by, gate.reason, gate.confidence ?? null, gate.route ?? null, gate.logged ?? null,
    // the question is kept only while an admin has to read it (an escalation), or to start the turn
    state === 'refused' ? null : question, earlier?.chat_id ?? null, now)
  auditAsk(ctx, user.id, grant.id, id, gate)
  if (gate.decision === 'deny') return toolResult({ status: 'refused', ask_id: id, reason: gate.message ?? 'Refused by the team\'s rules.' })
  if (gate.decision === 'escalate') {
    notifyAdmins(ctx, id)
    return toolResult({ status: 'waiting_approval', ask_id: id, reason: gate.message ?? 'An admin decides first.' })
  }
  const started = startTurn(ctx, askRow(ctx, id, user.id)!)
  if (started) return toolResult({ status: 'failed', ask_id: id, reason: started })
  return answerResult(ctx, grant, user, await waitFor(ctx, oauth, askRow(ctx, id, user.id)!, signal))
}

export function auditAsk(ctx: AppContext, actor: string, grantId: string, askId: string, g: Pick<GateResult, 'decision' | 'by' | 'reason' | 'confidence' | 'logged' | 'route'>) {
  // the decision and its reason code, never the question
  audit(ctx.db, { actor, action: 'remote_mcp.agent.ask', target: grantId, detail: { ask: askId, decision: g.decision, by: g.by, reason: g.reason,
    ...(g.confidence !== undefined ? { confidence: g.confidence } : {}), ...(g.logged ? { logged: g.logged } : {}), ...(g.route ? { route: g.route } : {}) } })
}

/** Escalation listeners (escalate.ts tells admins); none until it is loaded. */
const escalated = new Set<(ctx: AppContext, askId: string) => void>()
export const onEscalated = (l: (ctx: AppContext, askId: string) => void) => { escalated.add(l); return () => escalated.delete(l) }
function notifyAdmins(ctx: AppContext, askId: string) { for (const l of escalated) try { l(ctx, askId) } catch { /* a listener changes nothing here */ } }

/**
 * The turn for an allowed (or admin-approved) ask: a new chat of the person, or the chat of the ask it follows up. null
 * when it started, else why not (for the person). The question text leaves the row once the turn has it.
 */
export function startTurn(ctx: AppContext, row: AskRow): string | null {
  const rt = getChatRuntime(ctx)
  const who = ctx.db.query("SELECT id, role FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL AND guest = 0").get(row.user_id) as { id: string; role: string } | null
  const fail = (why: string) => { ctx.db.query("UPDATE mcp_agent_asks SET state = 'failed', question = NULL WHERE id = ?").run(row.id); return why }
  if (!who || !row.question) return fail('This ask can no longer start.')
  const locale = rt.userLocale(who.id), person = { id: who.id, role: who.role as Principal['role'] }
  const existing = row.chat_id ? ctx.db.query('SELECT * FROM chats WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(row.chat_id, who.id) as ChatRow | null : null
  if (row.chat_id && !existing) return fail('The chat of that earlier ask is gone. Ask without follow_up_of.')
  const content = row.route ? `${row.question}\n\n(Use the team skill “${row.route}” for this.)` : row.question
  try {
    const fresh = existing ? null : newChatEngine(ctx, person, {}, locale)
    const te = turnEngine(ctx, person, existing ?? { engine: fresh!.engine, model: fresh!.model }, {}, locale, (e) => rt.defaultModelFor(e))
    const chatId = existing?.id ?? newId()
    const chat = existing ?? (() => {
      const ts = new Date().toISOString()
      ctx.db.query("INSERT INTO chats (id, user_id, project_id, title, title_source, engine, model, created_at, updated_at) VALUES (?, ?, NULL, '', 'auto', ?, ?, ?, ?)")
        .run(chatId, who.id, fresh!.engine, fresh!.model ?? null, ts, ts)
      return rt.store.chatRow(chatId)!
    })
    const started = rt.createTurn({
      chat, userId: who.id, locale, windowId: null, clientKind: MCP_CLIENT, engine: te.engine, model: te.model, ...(te.substitutedFrom ? { substitutedFrom: te.substitutedFrom } : {}),
      user: { parentId: existing?.active_leaf_id ?? null, content, attachments: [], clientMessageId: `mcp-${row.id}` },
      // an outside model wrote it, not the person: nothing counts as typed (chat/typed-text.ts), so no card is skipped
      // for "the person asked for it in their own words"
      typed: '',
    })
    if (!existing) rt.publishChat(who.id, chatId, 'created')
    ctx.db.query("UPDATE mcp_agent_asks SET state = 'running', chat_id = ?, turn_id = ?, message_id = ?, question = NULL WHERE id = ?").run(started.assistantMessage.chatId, started.turnId, started.assistantMessage.id, row.id)
    return null
  } catch (e) {
    if (e instanceof HttpError) return fail(e.code === 'conflict' ? 'That chat is still answering. Wait for it, or ask without follow_up_of.' : e.code === 'unavailable' || e.code === 'rate_limited' ? 'The team\'s AI is busy. Try again in a minute.' : `The team's AI could not start: ${e.userMessage ?? e.code}.`)
    return fail('The team\'s AI could not start.')
  }
}

/** Where the person opens the chat in the app (the team's public address, as the connector's own). */
const chatUrl = (oauth: RemoteOAuth, chatId: string) => { try { return `${oauth.enabled()}/c/${chatId}` } catch { return `/c/${chatId}` } }

/** The ask's state now, waiting up to WAIT_MS for a running turn to end. */
export async function waitFor(ctx: AppContext, oauth: RemoteOAuth, row: AskRow, signal?: AbortSignal, waitMs = WAIT_MS): Promise<AskOut> {
  const end = Date.now() + waitMs
  for (;;) {
    const r = askRow(ctx, row.id, row.user_id) ?? row
    const out = statusOf(ctx, oauth, r)
    if (out.status !== 'running' || Date.now() >= end || signal?.aborted) return out
    await new Promise(res => setTimeout(res, POLL_MS))
  }
}

export function statusOf(ctx: AppContext, oauth: RemoteOAuth, r: AskRow): AskOut {
  const base = { ask_id: r.id }
  if (r.state === 'refused') return { ...base, status: 'refused', reason: r.reason === 'admin' ? 'An admin did not allow this question.' : r.reason === 'expired' ? 'No admin decided on this question within 24 hours, so it was dropped. Ask again, or ask an admin directly.' : 'Refused by the team\'s rules.' }
  if (r.state === 'escalated') return { ...base, status: 'waiting_approval', reason: 'An admin decides first.' }
  if (r.state === 'failed') return { ...base, status: 'failed', reason: 'The team\'s AI could not answer this ask.' }
  if (r.state === 'starting' || !r.turn_id || !r.message_id || !r.chat_id) return { ...base, status: 'running' }
  const t = ctx.db.query('SELECT status FROM turns WHERE id = ?').get(r.turn_id) as { status: string } | null
  const url = chatUrl(oauth, r.chat_id)
  if (t && (t.status === 'queued' || t.status === 'running')) {
    let open = 0
    try { open = getChatRuntime(ctx).execFor(r.turn_id)?.openRequests().length ?? 0 } catch { /* no runtime: running */ }
    return open ? { ...base, status: 'needs_you', url, reason: 'The team\'s AI is waiting for your answer or OK in the Trina app. Open the url, decide there, then call ask_result again.' } : { ...base, status: 'running', url }
  }
  const m = ctx.db.query('SELECT content, status FROM messages WHERE id = ?').get(r.message_id) as { content: string; status: string } | null
  if (!m || m.status !== 'done' || !m.content.trim()) ctx.db.query("UPDATE mcp_agent_asks SET state = 'failed' WHERE id = ? AND state = 'running'").run(r.id)
  if (!m) return { ...base, status: 'failed', reason: 'The answer is gone.', url }
  if (m.status !== 'done' || !m.content.trim()) return { ...base, status: 'failed', reason: m.status === 'stopped' ? 'The answer was stopped.' : 'The team\'s AI could not finish the answer. Open the chat to see why.', url }
  if (r.state !== 'done') ctx.db.query("UPDATE mcp_agent_asks SET state = 'done' WHERE id = ? AND state = 'running'").run(r.id)
  let used: ReturnType<typeof answerFiles> = { sources: [], files: [] }
  try { used = answerFiles(ctx, ctx.files.principal(r.user_id), r.message_id, r.turn_id) } catch { /* the answer without them */ }
  return { ...base, status: 'done', answer: redactorFor(ctx, r.user_id).hide(m.content), url, ...(used.sources.length ? { sources: used.sources } : {}), ...(used.files.length ? { files: used.files } : {}) }
}
