// Answering the team's AI from the answer card in the AI app ("persetujuan gpp, kalo di trina gitu ribet doang user
// harus buka trina terus terusan", "maksudnya itu yg minta permission", owner, 2026-12-21). While an ask waits on the
// person, what it waits on goes with the result's `_meta` (the page sees it, the model does not), each with a one-time
// token:
//   - a question or confirmation of the team's AI (ask_user) with one choice, or typed text where the app takes it;
//   - a site the AI's command or browser needs (dev_env_site, browser_site): once, always, deny;
//   - an admin's decision on the person's own escalated ask, when the person is an owner or admin in manage mode (the
//     same as Admin › AI apps would let them do);
//   - a service to connect (connect_service): no token, only the way to the Trina app (a sign-in page or a key never
//     goes through the card).
// The page's buttons call ASK_CARD_ANSWER, a tool only the page may call (MCP Apps visibility ['app']: hosts hide it
// from the model) and that needs that token: the model never holds one, so it cannot press a button even on a host that
// lists the tool to it. A card that asks several things at once, or picks several, stays in the Trina app.
import { randomBytes } from 'node:crypto'
import type { AppContext } from '../../../context'
import type { Principal } from '../../../policy/access'
import { isManager } from '../../../policy/access'
import { audit } from '../../../admin/audit'
import { getChatRuntime } from '../../../chat/runtime'
import type { Grant } from '../oauth'
import { ASK_UI_URI } from './ui'
import { decideAsk } from './escalate'

export const ASK_CARD_ANSWER = 'ask_card_answer'
export const CHOICES_META = 'trina/choices'
export const TOKEN_MS = 10 * 60_000
export const TEXT_MAX = 2000
const TOKENS_MAX = 2000

export type ChoiceKind = 'ask_user' | 'dev_env_site' | 'browser_site' | 'escalation' | 'connect'
export interface Choice {
  request_id: string; kind: ChoiceKind; question: string; options: { label: string; value: string }[]
  /** typed text is taken too */
  text?: true
  /** none for `connect`: done in the Trina app */
  token?: string
}
interface Held { askId: string; requestId: string; kind: Exclude<ChoiceKind, 'connect'>; userId: string; grantId: string; turnId: string | null; values: string[]; text: boolean; until: number }
const held = new Map<string, Held>()

export const askCardAnswerTool = {
  name: ASK_CARD_ANSWER,
  description: 'Used by the answer card only: answers what the team\'s AI waits on (a button, or typed text). It needs the card\'s one-time token, which only the card has.',
  inputSchema: {
    type: 'object',
    properties: { ask_id: { type: 'string', maxLength: 64 }, request_id: { type: 'string', maxLength: 128 }, token: { type: 'string', maxLength: 128 }, value: { type: 'string', maxLength: TEXT_MAX } },
    required: ['ask_id', 'request_id', 'token', 'value'], additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  // MCP Apps: callable by the page, hidden from the model
  _meta: { ui: { resourceUri: ASK_UI_URI, visibility: ['app'] } },
}

function sweep(now: number) {
  for (const [k, h] of held) if (h.until <= now) held.delete(k)
  while (held.size > TOKENS_MAX) held.delete(held.keys().next().value!)
}

const SITE = (noAlways?: boolean) => [{ label: 'Allow once', value: 'once' }, ...(noAlways ? [] : [{ label: 'Always allow', value: 'always' }]), { label: 'Deny', value: 'deny' }]

/** What an ask waits on now, each with a fresh token for this connection (none for a service to connect). */
export function choicesOf(ctx: AppContext, grant: Grant, user: Principal, ask: { id: string; user_id: string; state: string; turn_id: string | null }, now = Date.now()): Choice[] {
  sweep(now)
  const out: Choice[] = []
  const hold = (c: Omit<Choice, 'token'>, turnId: string | null) => {
    if (c.kind === 'connect') { out.push(c); return }
    const token = randomBytes(24).toString('base64url')
    held.set(token, { askId: ask.id, requestId: c.request_id, kind: c.kind, userId: ask.user_id, grantId: grant.id, turnId, values: c.options.map((o) => o.value), text: !!c.text, until: now + TOKEN_MS })
    out.push({ ...c, token })
  }
  if (ask.state === 'escalated') {
    if (user.id === ask.user_id && isManager(user))
      hold({ request_id: ask.id, kind: 'escalation', question: 'The team\'s rules want an admin to allow this question first. You are an admin of the team: allow it?', options: [{ label: 'Allow', value: 'allow' }, { label: 'Refuse', value: 'refuse' }] }, null)
    return out
  }
  if (!ask.turn_id) return out
  let open: ReturnType<NonNullable<ReturnType<ReturnType<typeof getChatRuntime>['execFor']>>['openRequests']> = []
  try { open = getChatRuntime(ctx).execFor(ask.turn_id)?.openRequests() ?? [] } catch { return out }
  for (const { request: r } of open) {
    if (r.kind === 'ask_user') {
      if (r.multiple || r.questions?.length || r.templates?.length || (r.options?.length ?? 0) > 6) continue
      const text = !!r.allowText && r.origin !== 'server'
      if (!r.options?.length && !text) continue
      hold({ request_id: r.requestId, kind: 'ask_user', question: r.question.slice(0, 2000), options: (r.options ?? []).map((o) => ({ label: o.label.slice(0, 200), value: o.value })), ...(text ? { text: true as const } : {}) }, ask.turn_id)
    } else if (r.kind === 'dev_env_site') {
      hold({ request_id: r.requestId, kind: 'dev_env_site', question: `The team's AI wants to reach ${r.host.slice(0, 200)} from its command.`, options: SITE() }, ask.turn_id)
    } else if (r.kind === 'browser_site') {
      hold({ request_id: r.requestId, kind: 'browser_site', question: `The team's AI wants to open ${r.host.slice(0, 200)} in its browser.`, options: SITE(r.noAlways) }, ask.turn_id)
    } else if (r.kind === 'connect_service') {
      hold({ request_id: r.requestId, kind: 'connect', question: `The team's AI needs ${(r.name ?? 'a service').slice(0, 120)} connected. Signing in or adding a key happens in the Trina app.`, options: [] }, ask.turn_id)
    }
  }
  return out
}

/** ASK_CARD_ANSWER: null when answered, else why not (the page shows it and offers the Trina app). */
export function answerChoice(ctx: AppContext, grant: Grant, user: Principal, a: { ask_id: string; request_id: string; token: string; value: string }, now = Date.now()): string | null {
  const h = held.get(a.token)
  // one use: a token is spent by any try, right or wrong
  held.delete(a.token)
  if (!h || h.until <= now || h.askId !== a.ask_id || h.requestId !== a.request_id || h.userId !== user.id || h.grantId !== grant.id) return 'This button has expired. Ask for the result again, or answer in the Trina app.'
  const typed = !h.values.includes(a.value)
  if (typed && (!h.text || !a.value.trim())) return 'That is not one of the options.'
  const spend = () => { for (const [k, x] of held) if (x.requestId === h.requestId) held.delete(k) }
  if (h.kind === 'escalation') {
    // the same decision as Admin › AI apps, by the same person while they may still make it
    if (!isManager(user)) return 'Only an admin can allow this. Ask an admin.'
    const done = decideAsk(ctx, user.id, h.askId, a.value === 'allow', now)
    if (!done) return 'The question no longer waits for an admin.'
    spend()
    return null
  }
  const exec = h.turnId ? getChatRuntime(ctx).execFor(h.turnId) : undefined
  if (!exec) return 'The question is no longer waiting.'
  const done = exec.answer(h.requestId, h.kind, a.value)
  if (done === 'closed') return 'The question is no longer waiting.'
  if (done === 'not_an_option') return 'That is not one of the options.'
  spend()
  // what was answered, never the answer's words
  audit(ctx.db, { actor: user.id, action: 'remote_mcp.agent.card_answer', target: grant.id, detail: { ask: h.askId, request: h.requestId, kind: h.kind, ...(typed ? { typed: true } : { value: a.value.slice(0, 40) }) } })
  return null
}

export const _tokensForTest = held
