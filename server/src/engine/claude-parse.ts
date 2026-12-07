// Claude Code `--output-format stream-json --verbose --include-partial-messages` -> EngineEvent
// (ideas from Saram run.ts: text from stream_event deltas, tool steps from assistant messages, errors from result).
import type { AgentStats, EngineEvent, EngineErrorCode } from '@mycel/shared'

/** the conversation no longer fits the model (Anthropic "prompt is too long: N tokens > M maximum", "input length and
 * `max_tokens` exceed context limit"; OpenAI "context_length_exceeded", "maximum context length", Codex "exceeds the
 * context window"; Claude Code "Conversation too long"; Anthropic's request_too_large: a fresh start sends less) */
export const CONTEXT_FULL = /prompt is too long|context[ _](window|length|limit)|context_length_exceeded|maximum context|too many tokens|conversation (is )?too long|request_too_large|request too large/

/** a per-minute token limit (Anthropic / OpenAI TPM: "too many tokens per minute", "Request too large for gpt-4o on
 * tokens per min"): a rate limit, never a full conversation, though it says "too many tokens" or "request too large" */
const PER_MINUTE = /per min|\btpm\b|per minute|rate.?limit/
/** the text says the conversation does not fit (CONTEXT_FULL), and is not a per-minute limit */
export const contextFull = (text: string): boolean => { const m = text.toLowerCase(); return CONTEXT_FULL.test(m) && !PER_MINUTE.test(m) }

export function classifyError(msg: string): EngineErrorCode {
  const m = msg.toLowerCase()
  // the error class or the leading text, never a number inside an id (a request_id with "401" in it is not a sign-in error)
  if (/not logged in|authentication_error|authentication_failed|authentication failed|failed to authenticate|invalid api key|invalid x-api-key|oauth token (has expired|has been revoked|is invalid)|please run \/login|\bunauthorized\b/.test(m)
    || /(^|\bapi error:?\s*|\bstatus:?\s*)401\b/.test(m.trim())) return 'auth'
  // only what the providers say when the conversation does not fit (limits audit 2 #13): "context" alone matched any
  // error that named a context ("execution context destroyed", a tool's "context" field) and ended the answer as full.
  // Before the limit check: a token count such as "214290 tokens" holds "429"
  if (contextFull(m)) return 'context'
  // (Claude Code's own subscription words too: "You've hit your weekly limit · resets …", "5-hour limit reached")
  if (/rate.?limit|\b429\b|overloaded|usage limit|quota|hit your [\w -]*limit|\d-hour limit reached|weekly limit reached|limit reached\|\d/.test(m) || PER_MINUTE.test(m)) return 'rate_limit'
  if (/refus/.test(m)) return 'refused'
  if (/timed? ?out|timeout/.test(m)) return 'timeout'
  return 'crash'
}

/** tool results kept for step details / search cards (the full result stays in the engine session) */
export const TOOL_OUTPUT_MAX = 20_000
/** Claude Code's own answer to a call it never ran: a tool name it does not have (the model dropped the mcp__team__
 * prefix: "rooms" for mcp__team__rooms, demo.trina.app 2026-12-06) or input its schema check rejected. No tool handler
 * saw it (no audit row) and the model tries again; a tool's own error never starts with these exact words. */
const ENGINE_REFUSED = /^<tool_use_error>(?:Error: No such tool available: |InputValidationError: )/
export const engineRefusedCall = (text: string): boolean => ENGINE_REFUSED.test(text.trimStart())

/** Claude Code's answers to a call its auto mode review did not let through (2.1.333; plan
 * 20261206-0947-terminal-auto-mode.md "Spike result"), nothing ran in each:
 * - flagged: "Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Category]. …"
 * - no verdict: "The server-side auto mode classifier gave no verdict …"
 * - the review does not run in this session (a proxy or gateway dropped it): "Auto mode is unavailable: its safety check
 *   does not run for this session …"
 * Returns the category ("[Destructive or Unwanted Actions]"), AUTO_NO_VERDICT or AUTO_UNAVAILABLE, or null: not one. */
export const AUTO_NO_VERDICT = 'no_verdict'
export const AUTO_UNAVAILABLE = 'unavailable'
export function autoBlockReason(text: string): string | null {
  const t = text.replace(/^\s*<tool_use_error>/, '').trimStart()
  const m = /^Permission for this action was denied by the Claude Code auto mode classifier\.\s*(?:Reason:\s*(\[[^\]\n]{1,120}\]|[^.\n]{1,200}))?/.exec(t)
  if (m) return (m[1] ?? '').trim() || '[blocked]'
  if (/^The server-side auto mode classifier gave no verdict/.test(t)) return AUTO_NO_VERDICT
  if (/^Auto mode is unavailable: its safety check does not run/.test(t)) return AUTO_UNAVAILABLE
  return null
}

export function toolResultText(c: unknown): string {
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map((x: any) => (x?.type === 'text' && typeof x.text === 'string' ? x.text : '')).filter(Boolean).join('\n')
  return ''
}

/** A list of search hits as sources: http(s) addresses only, each once, title and address clipped, at most 50. */
export function hitList(list: unknown): { title: string; url: string }[] {
  const out: { title: string; url: string }[] = []
  const seen = new Set<string>()
  if (!Array.isArray(list)) return out
  for (const x of list as { title?: unknown; url?: unknown }[]) {
    if (out.length >= 50) break
    if (typeof x?.url === 'string' && /^https?:\/\//i.test(x.url) && !seen.has(x.url)) { seen.add(x.url); out.push({ title: String(x.title ?? x.url).slice(0, 300), url: x.url.slice(0, 2000) }) }
  }
  return out
}

/**
 * The hits of a Claude Code WebSearch call from its structured result (stream-json `tool_use_result`, the tool's Output
 * object: { query, results: (string | { tool_use_id, content: { title, url }[] })[] }). The objects are the search
 * server's web_search_tool_result blocks; the strings are what the search model wrote, which the AI steers through its
 * query, so they are never sources. undefined: not a web search result (the caller falls back to the text).
 */
export function webSearchHits(r: unknown): { title: string; url: string }[] | undefined {
  if (!r || typeof r !== 'object' || typeof (r as { query?: unknown }).query !== 'string' || !Array.isArray((r as { results?: unknown }).results)) return undefined
  const hits: unknown[] = []
  for (const x of (r as { results: unknown[] }).results) if (x && typeof x === 'object' && Array.isArray((x as { content?: unknown }).content)) hits.push(...(x as { content: unknown[] }).content)
  return hitList(hits)
}

/** what a sub-agent did, from Claude Code's AgentOutput (the Agent call's tool_use_result) or a task_progress /
 * task_notification usage; null when there is none (a failed child's result is a plain string) */
export function agentStats(v: unknown): AgentStats | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x) : undefined)
  const toolUses = n(o.totalToolUseCount ?? o.tool_uses), ms = n(o.totalDurationMs ?? o.duration_ms), tokens = n(o.totalTokens ?? o.total_tokens)
  if (toolUses === undefined && ms === undefined && tokens === undefined) return null
  return { ...(toolUses !== undefined ? { toolUses } : {}), ...(ms !== undefined ? { ms } : {}), ...(tokens !== undefined ? { tokens } : {}) }
}

/** the Agent tool (Task in the init event of 2.1.305) */
const isAgentTool = (name: unknown) => name === 'Agent' || name === 'Task'

/** A limit's reset time in Claude Code's own words (QA TC-f3-01: a weekly limit read "try again a bit later"): the
 * older "Claude AI usage limit reached|<epoch seconds>" form. null: none in the text. */
export function limitResetIn(text: string): string | null {
  const m = /limit reached\|(\d{9,11})\b/i.exec(text)
  if (!m) return null
  const ms = Number(m[1]) * 1000
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}
/** The text names a limit of a week or longer ("weekly limit", "7-day", "monthly"): retrying soon cannot help. */
export const LONG_LIMIT = /weekly|seven.?day|7.?day|monthly|opus limit/i

export class ClaudeStreamParser {
  /** the newest reset time of a refused subscription limit Claude Code reported (stream-json rate_limit_event,
   * rate_limit_info.status 'rejected', resetsAt in epoch seconds), with whether it is a week or longer */
  private limit: { at: string; long: boolean } | null = null
  private sawDeltas = false
  private textOpen = false
  /** ids of the main AI's Agent calls (their tool results carry the sub-agent's totals) */
  private agentCalls = new Set<string>()
  sessionId: string | null = null
  init: any = null
  result: any = null
  /** the model's safeguards stopped a reply of the main AI and no answer came after it (Claude Code continues once
   * after such a stop, on another model: an answer in words then is the answer, never "the AI did not answer") */
  refused = false
  /** the length of `text` at the newest stop: text after it is the answer Claude Code's continuation gave */
  private refusedAt = 0
  private markRefused(): void { this.refused = true; this.refusedAt = this.text.length }
  /** the run ended at --max-turns (the per-answer limit of tool rounds): a 'limit' event, not an error */
  maxTurns = false
  /** the input tokens of the model call under way (its message_start), of the main AI ('') and of each sub-agent */
  private callInput = new Map<string, number>()
  /** the model of each open call (message_start), by the same key */
  private callModel = new Map<string, string>()
  text = ''
  /** a launch with input (stream-json in, --replay-user-messages; chat/steer.ts): the user lines Claude Code read and
   * replayed (isReplay), the turn's own message first; the results so far (one per turn the process ran: a line read
   * after a result runs as a second turn of the same process, the same answer going on), and whether the newest was an
   * error */
  replays = 0
  results = 0
  resultFailed = false
  /** the rounds of every result so far (num_turns is per result) */
  turnsUsed = 0
  /** what the results so far counted: a later result's modelUsage and total_cost_usd are the whole process's, so only
   * what it adds is counted again (2.1.333, docs/AGENTS/evidence/20261207-steer-spike) */
  private counted = { cost: 0, models: new Map<string, { i: number; o: number; c: number }>() }
  push(line: string): EngineEvent[] {
    let ev: any
    try { ev = JSON.parse(line) } catch { return [] }
    const out: EngineEvent[] = []
    // a sub-agent's message (Claude Code parent_tool_use_id, docs/DECISIONS.md "Sub-agents"): only its tool calls and
    // their results become events (steps under its sub-task). Its text, thinking, refusal and API error flags never
    // reach the answer or the turn's outcome: a failed child comes back to the main AI as an error result of its
    // Agent call, and the main AI decides what to tell the person (review M2).
    const parent = typeof ev.parent_tool_use_id === 'string' && ev.parent_tool_use_id ? ev.parent_tool_use_id as string : null
    if (ev.type === 'rate_limit_event') {
      const info = ev.rate_limit_info ?? {}
      const at = typeof info.resetsAt === 'number' && Number.isFinite(info.resetsAt) ? info.resetsAt * 1000 : NaN
      if (info.status === 'rejected' && Number.isFinite(at)) this.limit = { at: new Date(at).toISOString(), long: LONG_LIMIT.test(String(info.rateLimitType ?? '')) }
      return out
    }
    if (ev.type === 'system' && ev.subtype === 'init') {
      this.init = ev
      if (ev.session_id) { this.sessionId = ev.session_id; out.push({ type: 'session', sessionId: ev.session_id }) }
      // plugins: what Claude Code loaded (built-in ones included); the lockdown allows none (chat/subagents.ts initProblem)
      out.push({ type: 'init', tools: strings(ev.tools), agents: strings(ev.agents), mcpServers: Array.isArray(ev.mcp_servers) ? strings(ev.mcp_servers.map((m: any) => m?.name)) : [],
        plugins: Array.isArray(ev.plugins) ? strings(ev.plugins.map((p: any) => (typeof p === 'string' ? p : p?.source ?? p?.name))) : [] })
    } else if (ev.type === 'system' && !parent && (ev.subtype === 'compact_boundary' || ev.subtype === 'microcompact_boundary')) {
      // the main AI's session dropped text it saw (a compaction): reads made before it no longer allow a whole-file
      // replace (chat/carried-reads.ts); a sub-agent never replaces a whole file from an earlier read anyway
      out.push({ type: 'compacted' })
    } else if (ev.type === 'system' && (ev.subtype === 'task_progress' || ev.subtype === 'task_notification')) {
      const stats = agentStats(ev.usage)
      if (typeof ev.tool_use_id === 'string' && stats) out.push({ type: 'agent_progress', id: ev.tool_use_id, stats })
    } else if (ev.type === 'stream_event') {
      const e = ev.event ?? {}
      // one model call's tokens as soon as it ends (input from its start, output from its last delta), the main AI's
      // and each sub-agent's: the turn counts them while the run goes on, so a used-up budget stops the answer before
      // the run's total comes (result below: it includes the sub-agents and replaces these)
      const key = parent ?? ''
      if (e.type === 'message_start') {
        this.callInput.set(key, inputOf(e.message?.usage))
        if (typeof e.message?.model === 'string' && e.message.model) this.callModel.set(key, e.message.model.slice(0, 200))
      }
      else if (e.type === 'message_delta' && e.usage && typeof e.usage === 'object') {
        // the main AI's call that ends without a tool call is the answer's last: counted, but never a reason to stop
        const continues = !!parent || e.delta?.stop_reason === 'tool_use'
        const model = this.callModel.get(key)
        out.push({ type: 'usage', running: true, inputTokens: Math.max(this.callInput.get(key) ?? 0, inputOf(e.usage)), outputTokens: num(e.usage.output_tokens), ...(continues ? { continues: true } : {}), ...(model ? { model } : {}) })
        this.callInput.delete(key)
        this.callModel.delete(key)
      }
      if (parent) return out
      if (e.type === 'content_block_start' && e.content_block?.type === 'text') { this.textOpen = true; if (this.text && !this.text.endsWith('\n\n')) { this.text += '\n\n'; out.push({ type: 'text', delta: '\n\n' }) } }
      else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { this.sawDeltas = true; this.text += e.delta.text; out.push({ type: 'text', delta: e.delta.text }) }
      else if (e.type === 'content_block_delta' && e.delta?.type === 'thinking_delta') out.push({ type: 'thinking', delta: e.delta.thinking ?? '' })
      else if (e.type === 'content_block_stop') this.textOpen = false
      else if (e.type === 'message_delta' && e.delta?.stop_reason === 'refusal') this.markRefused()
    } else if (ev.type === 'assistant') {
      const msg = ev.message ?? {}
      if (parent) {
        for (const b of msg.content ?? []) if (b?.type === 'tool_use') out.push({ type: 'tool_start', id: b.id, name: b.name, summary: JSON.stringify(b.input ?? {}).slice(0, 300), input: b.input ?? {}, parentId: parent })
        return out
      }
      // an API error (401, limit …) comes as a synthetic assistant message whose text is the raw error: it becomes the
      // turn's error below, never answer text
      const apiError = !!ev.error && ev.error !== 'refusal'
      for (const b of msg.content ?? []) {
        if (b.type === 'tool_use') {
          if (isAgentTool(b.name)) this.agentCalls.add(b.id)
          out.push({ type: 'tool_start', id: b.id, name: b.name, summary: JSON.stringify(b.input ?? {}).slice(0, 300), input: b.input ?? {} })
        }
        else if (b.type === 'text' && !this.sawDeltas && b.text && !apiError) {
          // the separator goes out too, as on the delta path: the answer's pieces stay blocks of their own, so a step
          // between them is placed between them (Step.textAt, web lib/answerFlow.ts)
          const sep = this.text && !this.text.endsWith('\n\n') ? '\n\n' : ''
          this.text += sep + b.text
          out.push({ type: 'text', delta: sep + b.text })
        }
      }
      if (apiError) out.push(this.limited({ type: 'error', code: classifyError(String(ev.error) + ' ' + JSON.stringify(msg.content ?? '')), message: String(msg.content?.[0]?.text ?? ev.error) }))
      // after its text: what the stopped reply said is not an answer given after the stop
      if (msg.stop_reason === 'refusal' || ev.error === 'refusal') this.markRefused()
    } else if (ev.type === 'user') {
      const results = Array.isArray(ev.message?.content) ? ev.message.content.filter((b: any) => b?.type === 'tool_result') : []
      // a user line of ours that Claude Code read (the message, or a line written into the running answer): replayed,
      // the main session's, text only
      if ((ev.isReplay === true || ev.is_replay === true) && !parent && !results.length) { this.replays++; return out }
      // the structured result belongs to the message's one tool result (Claude Code sends each result on its own); a
      // sub-agent's WebSearch gets the same handling as the main AI's (its hits are the search server's, or none)
      const hits = results.length === 1 ? webSearchHits(ev.tool_use_result) : undefined
      for (const b of results) {
        const text = toolResultText(b.content)
        const blocked = b.is_error ? autoBlockReason(text) : null
        const end: Extract<EngineEvent, { type: 'tool_end' }> = { type: 'tool_end', id: b.tool_use_id, ok: !b.is_error, summary: text.slice(0, 200) || undefined, output: text.slice(0, TOOL_OUTPUT_MAX), ...(hits ? { sources: hits } : {}), ...(b.is_error && engineRefusedCall(text) ? { notRun: true as const } : {}), ...(blocked !== null ? { autoBlocked: blocked } : {}) }
        if (parent) end.parentId = parent
        else if (this.agentCalls.has(b.tool_use_id) && results.length === 1) {
          // the sub-agent's totals; a child that failed (API error, refusal) has a plain string here instead (M2)
          const stats = agentStats(ev.tool_use_result)
          if (stats) end.agent = stats
          if (typeof ev.tool_use_result === 'string' || (ev.tool_use_result && typeof ev.tool_use_result === 'object' && ev.tool_use_result.status && ev.tool_use_result.status !== 'completed')) end.ok = false
        }
        out.push(end)
      }
    } else if (ev.type === 'result') {
      this.result = ev
      this.results++
      this.resultFailed = !!ev.is_error
      this.turnsUsed += typeof ev.num_turns === 'number' && ev.num_turns > 0 ? ev.num_turns : 1
      if (ev.session_id && !this.sessionId) this.sessionId = ev.session_id
      // tokens of the whole run: result.usage counts the main session only; modelUsage (per model) and total_cost_usd
      // include the sub-agents (review S7). Same sums as before: input = input + cache read + cache creation.
      const u = ev.usage ?? {}
      const entries = ev.modelUsage && typeof ev.modelUsage === 'object' ? Object.entries(ev.modelUsage as Record<string, any>) : []
      // per model, what this result adds to the earlier results of the process (their modelUsage is the process's
      // total so far): the first result's numbers as they are
      const per = entries.filter(([id]) => typeof id === 'string' && id).slice(0, 20).map(([id, m]) => {
        const all = { i: num(m?.inputTokens) + num(m?.cacheReadInputTokens) + num(m?.cacheCreationInputTokens), o: num(m?.outputTokens), c: typeof m?.costUSD === 'number' && m.costUSD >= 0 ? m.costUSD : -1 }
        const before = this.counted.models.get(id) ?? { i: 0, o: 0, c: 0 }
        this.counted.models.set(id, { i: all.i, o: all.o, c: Math.max(0, all.c) })
        return { id, i: Math.max(0, all.i - before.i), o: Math.max(0, all.o - before.o), c: all.c < 0 ? -1 : Math.max(0, all.c - before.c) }
      })
      const usage = per.length
        ? { inputTokens: per.reduce((a, m) => a + m.i, 0), outputTokens: per.reduce((a, m) => a + m.o, 0) }
        : { inputTokens: num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens), outputTokens: num(u.output_tokens) }
      // the same split per model (its keys are the model ids that answered, Claude Code's own background calls on Haiku
      // included): usage by model when no model proxy counted the turn (chat/turn.ts recordModelUsage)
      const byModel = per.map((m) => ({ model: m.id.slice(0, 200), inputTokens: m.i, outputTokens: m.o, ...(m.c >= 0 ? { costUsd: m.c } : {}) }))
      const total = typeof ev.total_cost_usd === 'number' && Number.isFinite(ev.total_cost_usd) ? ev.total_cost_usd : undefined
      const costUsd = total === undefined ? undefined : Math.max(0, total - this.counted.cost)
      if (total !== undefined) this.counted.cost = Math.max(this.counted.cost, total)
      out.push({ type: 'usage', ...usage, costUsd, ...(byModel.length ? { byModel } : {}) })
      if ((ev.stop_reason === 'refusal' || ev.terminal_reason === 'refusal') && !this.refused) this.markRefused()
      // Claude Code went on after the stop and the AI answered in words: an answer, not a refusal (Mac QA 12-06)
      if (this.refused && this.text.slice(this.refusedAt).trim()) this.refused = false
      // Claude Code ends a run that reached --max-turns with result subtype "error_max_turns" (is_error true; newer
      // versions also say terminal_reason "max_turns"): the answer so far stands and the person may continue
      if (this.refused) out.push({ type: 'error', code: 'refused', message: 'the model declined this request' })
      else if (ev.subtype === 'error_max_turns' || ev.terminal_reason === 'max_turns') { this.maxTurns = true; out.push({ type: 'limit', kind: 'turns' }) }
      else if (ev.is_error) out.push(this.limited({ type: 'error', code: classifyError(String(ev.result ?? ev.subtype ?? '') + ' ' + String(ev.terminal_reason ?? '')), message: String(ev.result ?? ev.subtype ?? 'engine error') }))
      if (!this.text && typeof ev.result === 'string' && !ev.is_error) { this.text = ev.result; out.push({ type: 'text', delta: ev.result }) }
    }
    return out
  }

  /** A limit error with when it starts again, as Claude Code told it: its rate_limit_event, else the time in its words;
   * `weekly` when it names a week or longer and gives no time. Any other error as it is. */
  private limited(e: Extract<EngineEvent, { type: 'error' }>): Extract<EngineEvent, { type: 'error' }> {
    if (e.code !== 'rate_limit') return e
    const at = this.limit?.at ?? limitResetIn(e.message)
    if (at && Date.parse(at) > Date.now()) return { ...e, retryAt: at }
    return LONG_LIMIT.test(e.message) || this.limit?.long ? { ...e, weekly: true } : e
  }
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0)
/** input tokens of one model call, the same sum as the run's total: input + cache read + cache creation */
const inputOf = (u: any) => (u && typeof u === 'object' ? num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens) : 0)

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
