import { confidentialTurn, externalSearch } from "../safe-ops/confidential"
// Model proxy (design tab 1 "모델 프록시 예산" / "프록시 동작", tab 3 "모델 호출" / "프록시 전달 규칙"; AI connections:
// docs/DECISIONS.md "AI 연결"). The engine gets the proxy's address and a per-turn proxy token instead of a real
// credential. The proxy checks the token (turn + person + the AI connection chosen for this attempt, expiry,
// revocation), the TCP peer (the launcher finds the process; it must belong to the turn's engine session), the
// budgets, and what is asked for (forwarding rules below); then it puts the real credential of that connection on the
// request (credentials/broker.ts), streams the answer back without buffering and counts the usage itself (turns,
// credential_usage_daily; usage_source 'proxy').
//   /v1/*     Claude Code turns (family 'anthropic'): a Claude subscription token as a Bearer, or an Anthropic key
//   /codex/*  Codex turns (family 'openai'): ChatGPT sign-in or OpenAI key (./codex-path.ts)
//   CONNECT   office mode's Claude login refresh and the ChatGPT sign-in process (./connect.ts); never a Codex turn
// Office mode with the Mac user's own Claude login (`ownLogin`, TC-359): the same /v1 path and the same checks, but the
// credential is the engine's own (its Authorization / x-api-key goes on unchanged to api.anthropic.com) and the turn's
// proxy token comes in the OWN_LOGIN_TURN_HEADER header (ANTHROPIC_CUSTOM_HEADERS). No usage is counted here (the
// turn's own result does) and a refusal or limit of the Mac's login is passed back as it came (Claude Code refreshes
// on a 401 by itself).
import { BOOKKEEPING_TOOLS } from '../engine/bookkeeping-tools'
import { isReplayable } from '../engine/session-tools'
import crypto from 'node:crypto'
import net from 'node:net'
import type { IncomingMessage } from 'node:http'
import type { Database } from 'bun:sqlite'
import { audit } from '../admin/audit'
import { runningBudgetBlock } from '../admin/budgets'
import { codexConnectHandler, type ConnectOpts } from './connect'
import { gatewayModelIds } from '../app-config'
import type { CredentialBroker } from '../credentials/broker'
import type { Family } from '../credentials/resolve'
import { handleCodex } from './codex-path'
import type { FitReport } from './fit-images'
import { accountRefusal, providerError, upstreamSpeaksForAccount } from './anthropic-refusal'

/** 403s of two different accounts within this time: a cause on this server's side, nothing is marked */
const SERVER_WIDE_403_MS = 5 * 60_000

const h = (t: string) => crypto.createHash('sha256').update(t).digest('hex')

/** office own-login: the header that carries the turn's proxy token (Authorization carries the Mac's login) */
export const OWN_LOGIN_TURN_HEADER = 'x-mycel-turn'
/** office own-login: where checked requests go (the only host Claude Code's Messages API calls use) */
export const OWN_LOGIN_UPSTREAM = 'https://api.anthropic.com'

/** What one Claude attempt's model requests may name as tools (checkToolNames): `team` = the exact names (without
 * mcp__team__) the turn's tool connection lists, so a tool of another MCP server whose name only starts like ours
 * (a server named "team__x" gives mcp__team__x__<tool>) is refused too; absent (a token from before): any mcp__team__. */
/** `toolSearch`: Claude Code's ToolSearch, which only reads the tools the engine already has (engine/claude.ts
 * CLAUDE_TOOL_SEARCH) */
/** `replayed`: the full names a resumed engine session sends again because its transcript recorded them on an earlier
 * turn (engine/session-tools.ts replayedTools): allowed as client tools only; calling one is checked elsewhere */
export interface ToolPolicy { agent: boolean; webSearch: boolean; team?: readonly string[]; toolSearch?: boolean; replayed?: readonly string[] }

export function issueProxyToken(db: Database, turnId: string, userId: string, o: { ttlMs?: number; budgetUsd?: number; credentialId?: string; family?: Family; tools?: ToolPolicy } = {}) {
  const token = 'mpx_' + crypto.randomBytes(32).toString('base64url')
  db.query('INSERT INTO proxy_tokens (token_hash, turn_id, user_id, expires_at, budget_usd, credential_id, family, tools) VALUES (?,?,?,?,?,?,?,?)')
    .run(h(token), turnId, userId, new Date(Date.now() + (o.ttlMs ?? 30 * 60_000)).toISOString(), o.budgetUsd ?? null, o.credentialId ?? null, o.family ?? null,
      o.tools ? JSON.stringify({ agent: !!o.tools.agent, webSearch: !!o.tools.webSearch, ...(o.tools.team ? { team: [...o.tools.team] } : {}), ...(o.tools.toolSearch ? { toolSearch: true } : {}), ...(o.tools.replayed?.length ? { replayed: [...o.tools.replayed] } : {}) }) : null)
  // the turn remembers the connection of its latest attempt (usage per connection: Admin > Usage)
  if (o.credentialId) db.query('UPDATE turns SET credential_id = ? WHERE id = ?').run(o.credentialId, turnId)
  return token
}
export function revokeProxyTokens(db: Database, turnId: string) {
  db.query('UPDATE proxy_tokens SET revoked_at = ? WHERE turn_id = ? AND revoked_at IS NULL').run(new Date().toISOString(), turnId)
}

/** What the proxy tells the turn that owns a request (the chat runtime stops the turn, or moves it to another AI
 * connection, and shows the reason). */
export type ProxyTurnEvent =
  | { type: 'auth' }
  /** `demoRest`: a free-roam demo's gate stopped it (its daily cap, its pause, or the AI account resting), not this
   * server's budget; `until`: when the gate expects the AI back (ISO time; absent: not known) */
  | { type: 'budget'; demoRest?: true; until?: string }
  | { type: 'rate_limit'; retryAt: string | null; credentialId?: string }
  /** a short 429 or a 529: the engine tries again by itself (on); the provider answered again (off). Shown to the person
   * while it lasts (QA TC-388); the turn goes on */
  | { type: 'busy'; on: boolean }
  /** 'no_credit': an API key out of credit (held out); 'skip': refused for a reason that may not be the account's,
   * skipped in this turn only (nothing marked) */
  | { type: 'credential'; credentialId: string; reason: 'invalid' | 'needs_reconnect' | 'over_limit' | 'gone' | 'no_credit' | 'skip' }
  /** the proxy itself refused a request (its forwarding rules, the peer check, a token for the other path): never the
   * AI account's fault, so the turn does not switch accounts on the engine's error that follows */
  | { type: 'refused'; reason: string }
  /** a request named a tool outside the turn's lockdown (checkToolNames): the answer stops */
  | { type: 'lockdown'; reason: string }
  /** a Codex web search the proxy answered with something Codex ends its item on (codex-path.ts: the upstream's answer,
   * or its own for an address; never a search that failed): the commands it asked for (search_query, open, …) and, when
   * the proxy answered it itself instead of sending it (an address, not a result reference), the addresses it named.
   * Only for the step under the answer (chat/turn.ts): Codex's item names no query for an open and ends a refused one
   * as done */
  | { type: 'search'; commands: string[]; refused?: string[] }
  /** a model answer streams through for this turn (at most one every ALIVE_EVERY_MS): a sign of life for the turn's
   * stall guard (chat/turn.ts STALL_TIMEOUT_MS), since Codex and Claude's sub-agents print nothing until a call ends */
  | { type: 'activity' }

/** how often a streaming model answer tells its turn it is alive (ProxyTurnEvent 'activity') */
export const ALIVE_EVERY_MS = 10_000
/** A stream's "alive" signal to its turn, at most once per ALIVE_EVERY_MS (the first chunk always). */
export function aliveSignal(turnId: string, emit: ((turnId: string, ev: ProxyTurnEvent) => void) | undefined): () => void {
  let last = 0
  return () => {
    const now = Date.now()
    if (now - last < ALIVE_EVERY_MS) return
    last = now
    try { emit?.(turnId, { type: 'activity' }) } catch {}
  }
}

/** An upstream answer passed on to the engine as it arrives: `chunk` sees each piece after it was handed to the engine's socket, `end` runs
 * once when the answer stops for any reason, `hungUp` when the engine hung up before the end. `signal` is the engine's
 * request signal; the caller ties it to the upstream request, so a hang-up also cancels the read below.
 * A Bun "direct" stream, written to the engine's socket here: a JS stream whose async pull waits on the upstream
 * crashes Bun 1.3.x when the engine hangs up during that wait (oven-sh/bun#32111, a use-after-free in Bun.serve's
 * abort handler), and engines hang up mid-stream all the time (Codex after response.completed, every Stop). */
export function passAnswer(body: ReadableStream<Uint8Array>, signal: AbortSignal, on: { chunk: (c: Uint8Array) => void; end: () => void; hungUp: () => void }): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let cancelled = false
  const source: Bun.DirectUnderlyingSource<Uint8Array> = {
    type: 'direct',
    async pull(ctl) {
      let ended = false
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) { ended = !cancelled; break }
          if (signal.aborted || cancelled) break
          ctl.write(value)
          const f = ctl.flush()
          if (f instanceof Promise) f.catch(() => {})
          on.chunk(value)
        }
      } catch {} // the upstream broke off, or the hang-up cancelled it: what was seen so far still counts
      try { on.end() } catch {} // (counting failed, e.g. the database closing: the answer still ends)
      if (!ended) reader.cancel().catch(() => {})
      if (!ended && (signal.aborted || cancelled)) on.hungUp()
      try { ctl.close() } catch {}
    },
    // the reader gave up (Bun.serve cancels when the engine hangs up, with `signal`): the upstream read ends with it
    cancel() { cancelled = true; reader.cancel().catch(() => {}) },
  }
  // (the DOM typings this project loads hide Bun's direct-source constructor)
  return new ReadableStream<Uint8Array>(source as unknown as UnderlyingDefaultSource<Uint8Array>)
}

/** a proxy token row as the proxy reads it */
export interface TokenRow { turn_id: string; user_id: string; revoked_at: string | null; expires_at: string; budget_usd: number | null; credential_id: string | null; family: Family | null; tools: string | null }
export const tokenRow = (db: Database, tok: string) =>
  db.query('SELECT turn_id, user_id, revoked_at, expires_at, budget_usd, credential_id, family, tools FROM proxy_tokens WHERE token_hash = ?').get(h(tok)) as TokenRow | null

/** the token's tool policy; a token without one (issued before, or for something else) gets no Agent tool */
export function toolPolicyOf(row: Pick<TokenRow, 'tools'>): ToolPolicy {
  try {
    const v = row.tools ? JSON.parse(row.tools) : null
    if (v && typeof v === 'object') {
      // a policy whose `team` is not a list of names allows no team tool (fails closed)
      const team = v.team === undefined ? undefined : Array.isArray(v.team) ? v.team.filter((x: unknown): x is string => typeof x === 'string') : []
      const replayed = Array.isArray(v.replayed) ? v.replayed.filter((x: unknown): x is string => typeof x === 'string') : []
      return { agent: v.agent === true, webSearch: v.webSearch === true, ...(team ? { team } : {}), ...(v.toolSearch === true ? { toolSearch: true } : {}), ...(replayed.length ? { replayed } : {}) }
    }
  } catch {}
  return { agent: false, webSearch: true }
}

/**
 * The tool names a Claude turn's model request may carry (plan review M1): our mcp__team__ tools, the Agent tool when
 * the turn has sub-agents, WebSearch and its server tool (web_search_*) when the turn has search, ToolSearch when the
 * turn loads tools on demand. A sub-agent's own tool
 * list is decided inside Claude Code and shows nowhere else (not in the init event; deny rules only refuse calls), and
 * its requests come here with the turn's token: this one check covers forks, agent definitions from disk or managed
 * settings, the Glob / Grep exception and a changed Claude Code. null = fine, else why not.
 */
/** Claude Code's stand-in for the deferred tool list on a tool-search turn (2.1.305 and 2.1.333 send it the same way):
 * no type, an empty object schema, defer_loading, never called. Only that exact shape counts as it. */
export const DEFERRED_PLACEHOLDER = 'DeferredToolPlaceholder'
const PLACEHOLDER_KEYS = new Set(['name', 'description', 'input_schema', 'defer_loading'])
function isDeferredPlaceholder(t: Record<string, unknown>): boolean {
  if (t.name !== DEFERRED_PLACEHOLDER || t.defer_loading !== true || typeof t.description !== 'string' || t.description.length > 500) return false
  if (Object.keys(t).some((k) => !PLACEHOLDER_KEYS.has(k))) return false
  const s = t.input_schema as Record<string, unknown> | null | undefined
  if (!s || typeof s !== 'object' || Array.isArray(s) || Object.keys(s).some((k) => k !== 'type' && k !== 'properties') || s.type !== 'object') return false
  const props = s.properties
  return props === undefined || (!!props && typeof props === 'object' && !Array.isArray(props) && Object.keys(props).length === 0)
}

/** Which of our team tools (the name without mcp__team__) a turn's policy allows: the turn's exact list, a bookkeeping
 * tool (engine/bookkeeping-tools.ts) on any turn, offered or not (#903); a token without a list (from before) any.
 * The Claude path (checkToolNames) and the Codex path (codex-path.ts checkCodexToolNames) share it. */
export function teamToolAllowed(policy: Pick<ToolPolicy, 'team'>): (name: string) => boolean {
  const team = policy.team ? new Set(policy.team) : null
  return (name) => !team || team.has(name) || BOOKKEEPING_TOOLS.has(name)
}

export function checkToolNames(body: unknown, policy: ToolPolicy): string | null {
  const tools = (body as { tools?: unknown } | null)?.tools
  if (!Array.isArray(tools)) return null
  const bad: string[] = []
  const teamOk = teamToolAllowed(policy)
  // a resumed session's recorded tools (engine/session-tools.ts): ours and Claude Code's Agent / WebSearch / ToolSearch
  const replayed = new Set((policy.replayed ?? []).filter(isReplayable))
  const ours = (name: string) => name.startsWith('mcp__team__') && teamOk(name.slice('mcp__team__'.length))
  for (const t of tools as Record<string, unknown>[]) {
    const type = t && typeof t === 'object' ? t.type : undefined
    const name = t && typeof t === 'object' ? t.name : undefined
    if (typeof type === 'string' && /^web_search_\d+$/.test(type)) { if (!policy.webSearch) bad.push(`${type}`); continue }
    // a name is allowed only for a tool of ours (a client tool: no type, or custom), never for a server tool of that name
    const client = type === undefined || type === null || type === 'custom'
    if (typeof name === 'string' && client && (ours(name) || (name === 'Agent' && policy.agent) || (name === 'WebSearch' && policy.webSearch) || (name === 'ToolSearch' && policy.toolSearch === true) || replayed.has(name))) continue
    // tool search (#883): Claude Code's placeholder for the deferred list, in its exact shape, on a tool-search turn only
    if (policy.toolSearch === true && t && typeof t === 'object' && isDeferredPlaceholder(t)) continue
    bad.push(typeof name === 'string' ? name : String(type))
  }
  return bad.length ? `tools outside the lockdown: ${bad.slice(0, 10).map((b) => b.slice(0, 60)).join(', ')}` : null
}

export interface ProxyOpts {
  db: Database
  /** the team's AI connections (credentials/broker.ts); null = no team connection: the Claude path answers 503, or
   * with `ownLogin` forwards the engine's own login (office mode with the Mac user's login) */
  broker: CredentialBroker | null
  /** return false to refuse (TCP peer not in the turn's engine session; the launcher finds the process) */
  peerCheck?: (clientPort: number, serverPort: number, turnId: string) => Promise<boolean>
  /** a turn's request hit a refused / limited connection, a used-up budget */
  onTurnEvent?: (turnId: string, ev: ProxyTurnEvent) => void
  /** the locked Codex catalog's model slugs (the Codex path forwards these models only) */
  codexModels?: () => string[]
  /** HTTPS tunnels on the same port (CONNECT, ./connect.ts); absent = CONNECT is refused */
  connect?: Omit<ConnectOpts, 'db'>
  /** office mode with the Mac user's own Claude login (with broker null): Claude turns' model requests come here in
   * plain HTTP with the engine's own credential, get the same checks as managed mode and go to `upstream` (default
   * OWN_LOGIN_UPSTREAM) with that credential (TC-359) */
  ownLogin?: { upstream?: string }
  /** fits the pictures of a Claude request before it goes on (./fit-images.ts: older ones smaller, the oldest out past
   * one request's limits); a failure forwards the request as it came */
  fitImages?: (body: unknown, signal: AbortSignal) => Promise<FitReport | null>
  port?: number
  /** the internal Bun.serve's port on 127.0.0.1 (see below); absent or 0 = one the OS picks. A fixed one lets a host
   * firewall allow the server's own user just its ports (demo-gate's Linux nft table) instead of every ephemeral port. */
  innerPort?: number
  hostname?: string
  /** why a request was refused or failed: status, path and the error's type + message only (never a body, a header
   * or a credential). Without it the reason is lost: the engine shows most refusals as an authentication failure.
   * A request that ended because its turn was stopped is an info line; an answer given on purpose (Codex's background
   * calls, ./codex-path.ts) a debug line. */
  log?: { warn(msg: string, f?: Record<string, unknown>): void; info?(msg: string, f?: Record<string, unknown>): void; debug?(msg: string, f?: Record<string, unknown>): void }
  /** why a turn was stopped, null while it runs (server.ts: the core's turn registry). A request its engine gives up
   * because of the stop is logged as that stop, not as a model service that could not be reached. */
  stopReason?: (turnId: string) => TurnStopReason | null
}

/** Turn.stop(): 'stopped' = the person (the Stop button, the chat deleted), 'timeout' = the stall guard (the engine
 * produced nothing for 15 minutes; one answer has no time limit), 'shutdown' */
export type TurnStopReason = 'stopped' | 'timeout' | 'shutdown'
/** the `by` of the log line of a request a stop ended */
const stopBy = (why: TurnStopReason) => (why === 'stopped' ? 'person' : why === 'timeout' ? 'stalled' : 'shutdown')

/** answers the proxy gives on purpose (Codex's background calls, ./codex-path.ts): not logged as failures */
const EXPECTED = new WeakSet<Response>()
export function expectedAnswer(r: Response): Response { EXPECTED.add(r); return r }
/** the upstream call was cancelled because the engine hung up (its connection closed: the turn was stopped, or the
 * engine gave up by itself); nobody reads this answer. Logged as the stop, or as the hang-up, never as a model
 * service that could not be reached (QA 2026-10-30: the Stop button was logged as an outage). */
const HUNG_UP = new WeakSet<Response>()
export function unreachable(req: Request): Response {
  if (!req.signal.aborted) return apiError(502, 'api_error', 'the model service could not be reached')
  const r = apiError(502, 'api_error', 'the engine hung up')
  HUNG_UP.add(r)
  return r
}

// ---------------- forwarding rules (design tab 7 "모델 프록시를 통한 외부 전송", tab 3 "프록시 전달 규칙") ----------------
// The proxy holds the real credential. A broken or new-version engine could ask the model company to send data out for
// it: an MCP connector (mcp_servers), code execution (container), server tools such as web_fetch, or image / document
// blocks the API downloads from a URL. Only what Claude Code needs passes: POST /v1/messages (and count_tokens),
// custom tools plus the web_search server tool, and content blocks whose data is inline. Anything else is a 403.
// With an Anthropic-compatible gateway (engine.anthropicGateway) the model must be one of its configured ids: a
// claude-* name would reach Anthropic through the gateway at Anthropic's price, an unknown one is not what the
// owner chose.

/** content block types that carry nothing the API would fetch or run */
const BLOCK_TYPES = new Set(['text', 'image', 'document', 'tool_use', 'tool_result', 'thinking', 'redacted_thinking', 'server_tool_use', 'web_search_tool_result', 'tool_reference', 'search_result'])
/** image / document sources that are inline data */
const INLINE_SOURCES = new Set(['base64', 'text', 'content'])
export const PROXY_PATHS = new Set(['/v1/messages', '/v1/messages/count_tokens'])
const MODEL_RE = /^claude-[a-z0-9][a-z0-9.-]{0,79}$/
/** request headers that reach the upstream (everything else, the engine's credential included, is dropped). Besides
 * the design's anthropic-version / anthropic-beta / content-type: accept, and user-agent + x-app, which name the client
 * as Claude Code (the subscription endpoint may check them; they carry nothing of the team). */
const FORWARD_HEADERS = ['anthropic-version', 'anthropic-beta', 'content-type', 'accept', 'user-agent', 'x-app']
/** beta flags look like name-YYYY-MM-DD; anything else is dropped */
const BETA_RE = /^[a-z0-9][a-z0-9-]{0,80}-\d{4}-\d{2}-\d{2}$/
/** response headers never passed back (hop-by-hop, encodings Bun already undid, cookies) */
const DROP_RESPONSE = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'set-cookie', 'proxy-authenticate', 'upgrade'])
/** a 429 with retry-after above this is the subscription's 5-hour / weekly limit, not a short burst limit */
export const SHORT_RETRY_S = 60

function checkBlocks(v: unknown, depth: number): string | null {
  if (typeof v === 'string') return null
  if (!Array.isArray(v)) return 'content must be a string or a list of blocks'
  if (depth > 8) return 'content nested too deep'
  for (const b of v as Record<string, unknown>[]) {
    if (!b || typeof b !== 'object') return 'bad content block'
    const type = String(b.type)
    if (!BLOCK_TYPES.has(type)) return `content block type ${type.slice(0, 40)} is not allowed`
    if (type === 'image' || type === 'document') {
      const src = b.source as Record<string, unknown> | undefined
      if (!src || !INLINE_SOURCES.has(String(src.type))) return `${type} blocks must carry their data inline (no url / file sources)`
      if (src.type === 'content') { const r = checkBlocks(src.content, depth + 1); if (r) return r }
    }
    if (type === 'server_tool_use' && b.name !== 'web_search') return `server tool ${String(b.name).slice(0, 40)} is not allowed`
    if ((type === 'tool_result' || type === 'search_result') && b.content !== undefined) { const r = checkBlocks(b.content, depth + 1); if (r) return r }
  }
  return null
}

/** null = forward; else why the request is refused. `body` is the parsed JSON (null when there is none / not JSON).
 * `models`: the gateway's model ids (exactly these; absent = a Claude model name). */
export function checkProxyRequest(method: string, url: URL, body: unknown, models?: ReadonlySet<string>): string | null {
  if (method !== 'POST' || !PROXY_PATHS.has(url.pathname)) return `${method} ${url.pathname.slice(0, 80)} is not forwarded`
  for (const [k, v] of url.searchParams) if (k !== 'beta' || v !== 'true') return 'unexpected query parameter'
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'the body must be a JSON object'
  const b = body as Record<string, unknown>
  for (const k of ['mcp_servers', 'container']) if (k in b) return `${k} is not allowed`
  if (models) { if (typeof b.model !== 'string' || !models.has(b.model)) return 'model is not one of this server\'s gateway models' }
  else if (typeof b.model !== 'string' || !MODEL_RE.test(b.model)) return 'model is not a Claude model name'
  if (b.tools !== undefined) {
    if (!Array.isArray(b.tools)) return 'tools must be a list'
    for (const t of b.tools as Record<string, unknown>[]) {
      const type = t && typeof t === 'object' ? t.type : undefined
      if (type === undefined || type === null || type === 'custom') continue
      if (typeof type === 'string' && /^web_search_\d+$/.test(type)) continue
      return `tool type ${String(type).slice(0, 40)} is not allowed`
    }
  }
  if (b.system !== undefined) { const r = checkBlocks(b.system, 0); if (r) return r }
  if (!Array.isArray(b.messages)) return 'messages must be a list'
  for (const m of b.messages as Record<string, unknown>[]) {
    if (!m || typeof m !== 'object') return 'bad message'
    const r = checkBlocks(m.content, 0)
    if (r) return r
  }
  return null
}

/** The largest engine request the proxy takes in (Bun answers 413 past it, before any check). The engine sends every
 * picture of the conversation again with each request and the proxy fits them (./fit-images.ts) down to what the
 * provider takes (32 MB), so it takes in more than that: 64 MB. Memory: a request is held about four times while it is
 * checked and fitted (the bytes, the decoded text, the parsed object, the body written again), so up to about 256 MB
 * for each request of that size at the same time; a turn's own images stay below this (files/vision.ts
 * VISION_FITTED_BYTES, 48 MB of base64). */
export const PROXY_BODY_MAX = 64 * 1024 * 1024

export function apiError(status: number, type: string, message: string, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status, headers: { 'content-type': 'application/json', ...extra } })
}

/** Why this request may not spend: the token's own cap (turn budget) or a used-up "block" budget of the person
 * (team / their groups / them; the same rule the chat routes check before a turn starts). */
export function overBudget(db: Database, userId: string, turnId: string, tokenBudget: number | null): string | null {
  if (tokenBudget !== null) {
    const c = (db.query('SELECT cost_usd FROM turns WHERE id = ?').get(turnId) as { cost_usd: number | null } | null)?.cost_usd ?? 0
    if (c >= tokenBudget) return 'turn budget reached'
  }
  // a running answer's request: the free-roam demo lets an answer that began under its limit finish (runningBudgetBlock)
  return runningBudgetBlock(db, userId, turnId, 'en') ? 'budget reached' : null
}

/** Seconds of a Retry-After header (delta-seconds or an HTTP date); null when absent or unreadable. */
export function retryAfterSeconds(v: string | null, now = Date.now()): number | null {
  if (!v) return null
  if (/^\d+$/.test(v.trim())) return Number(v.trim())
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : Math.max(0, Math.round((t - now) / 1000))
}

export interface ModelProxy { url: string; port: number; stop(): Promise<void> }

/** Listens on 127.0.0.1:<port> (model requests and CONNECT tunnels, see below); rejects when the port is taken (no
 * reusePort). */
export async function startModelProxy(o: ProxyOpts): Promise<ModelProxy> {
  const { db } = o
  let serverPort = 0
  // turns told "busy" (a short 429 or a 529) and not yet told it is over: only those hear "busy: off" on the next answer.
  // A turn that ends while busy stays here; the set is emptied when it grows large (the web app clears the line itself)
  const busyTurns = new Set<string>()
  /** AI connections Anthropic refused with an account-level 403 lately (connection id -> when) */
  const recent403 = new Map<string, number>()
  const busy = (turnId: string, on: boolean) => {
    if (on === busyTurns.has(turnId)) return
    if (on) { if (busyTurns.size >= 10_000) busyTurns.clear(); busyTurns.add(turnId) } else busyTurns.delete(turnId)
    o.onTurnEvent?.(turnId, { type: 'busy', on })
  }
  const refusedAudit = (row: TokenRow | null, reason: string, extra: Record<string, unknown> = {}) =>
    audit(db, { actor: row?.user_id ?? null, action: 'proxy.refused', target: row?.turn_id ?? null, detail: { reason, ...(row?.credential_id ? { credentialId: row.credential_id } : {}), ...extra } })
  /** the turn of a request whose token was found (also a revoked one): for the log line of a request a stop ended */
  const turnOf = new WeakMap<Request, { turnId: string; revoked: boolean }>()

  /** token + peer: the request's proxy token row, or a Response that refuses it */
  async function admit(req: Request, clientPort: number, family: Family, path: string, ownLogin = false): Promise<TokenRow | Response> {
    // Claude Code sends its per-turn token as x-api-key (API key kind) or as a Bearer (subscription kind); Codex as a
    // Bearer (its placeholder auth.json carries it as the access token / API key). Office own-login: only the turn
    // header (Authorization is the Mac's login, never looked up as a token)
    const tok = (ownLogin ? req.headers.get(OWN_LOGIN_TURN_HEADER) ?? ''
      : req.headers.get('x-api-key') || req.headers.get('authorization')?.replace(/^Bearer\s*/i, '') || '').trim()
    if (!tok) return apiError(401, 'authentication_error', 'missing proxy token')
    const row = tokenRow(db, tok)
    if (row) turnOf.set(req, { turnId: row.turn_id, revoked: !!row.revoked_at })
    if (!row || row.revoked_at || row.expires_at < new Date().toISOString()) return apiError(401, 'authentication_error', 'invalid proxy token')
    // each path is for its own family's turns only: a Codex turn's token, a Claude turn's token on the Codex path, the
    // ChatGPT sign-in token (the engine's process passes the peer check, so the token has to say what it is for)
    if (row.family !== family) {
      refusedAudit(row, family === 'anthropic' ? 'not a Claude turn' : 'not a Codex turn', { path: path.slice(0, 120) })
      o.onTurnEvent?.(row.turn_id, { type: 'refused', reason: 'wrong_path' })
      return apiError(403, 'permission_error', `this token is not for the ${family === 'anthropic' ? 'Claude' : 'Codex'} path`)
    }
    if (o.peerCheck) {
      if (!clientPort || !(await o.peerCheck(clientPort, serverPort, row.turn_id))) {
        o.onTurnEvent?.(row.turn_id, { type: 'refused', reason: 'peer' })
        return apiError(403, 'permission_error', 'caller is not part of this turn')
      }
    }
    return row
  }

  // the Claude path: `req` carries a signal that fires when the engine hangs up
  async function handle(req: Request, clientPort: number): Promise<Response> {
      const url = new URL(req.url)
      if (req.headers.get('upgrade')) return apiError(400, 'invalid_request_error', 'no protocol upgrades on the model proxy')
      if (url.pathname.startsWith('/codex/')) {
        return handleCodex(req, url, {
          db, broker: o.broker, codexModels: o.codexModels ?? (() => []), onTurnEvent: o.onTurnEvent, refused: refusedAudit, log: o.log,
          admit: (r) => admit(r, clientPort, 'openai', url.pathname),
          onStreamCancel: () => streamEndedByStop(req, url.pathname.slice(0, 120)),
        })
      }
      if (!url.pathname.startsWith('/v1/')) return apiError(404, 'not_found_error', 'not found')
      const own = !o.broker && !!o.ownLogin
      const admitted = await admit(req, clientPort, 'anthropic', url.pathname, own)
      if (admitted instanceof Response) return admitted
      const row = admitted
      if (!o.broker && !own) return apiError(503, 'api_error', 'no AI connection path on this team server')
      const broker = o.broker
      const gateway = broker?.gateway ?? null
      const body = await req.arrayBuffer()
      let parsed: unknown = null
      try { if (body.byteLength) parsed = JSON.parse(new TextDecoder().decode(body)) } catch {}
      const refused = (confidentialTurn(db,row.turn_id) && externalSearch(parsed) ? 'search is disabled for this confidential conversation' : null)
        ?? checkProxyRequest(req.method, url, parsed, gateway ? new Set(gatewayModelIds(gateway)) : undefined)
      if (refused) {
        refusedAudit(row, refused)
        o.onTurnEvent?.(row.turn_id, { type: 'refused', reason: refused.slice(0, 200) })
        return apiError(403, 'permission_error', `refused by the team server: ${refused}`)
      }
      // the lockdown of the turn's tools, for the main AI and every sub-agent alike: the answer stops (M1)
      const outside = checkToolNames(parsed, toolPolicyOf(row))
      if (outside) {
        refusedAudit(row, outside)
        o.log?.warn('model request refused: tools outside the lockdown', { turn: row.turn_id, reason: outside })
        o.onTurnEvent?.(row.turn_id, { type: 'lockdown', reason: outside })
        return apiError(403, 'permission_error', `refused by the team server: ${outside}`)
      }
      // 403, not 429: the SDK retries a 429 by itself (design tab 1 "예산 초과")
      if (overBudget(db, row.user_id, row.turn_id, row.budget_usd)) {
        o.onTurnEvent?.(row.turn_id, { type: 'budget' })
        return apiError(403, 'permission_error', 'budget_exceeded')
      }
      // office own-login: the engine's own credential, exactly one kind, on to the fixed upstream
      const ownCred = () => {
        const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
        const key = req.headers.get('x-api-key')?.trim() ?? ''
        if (!bearer === !key) return { ok: false as const, status: 401, type: 'authentication_error', message: 'the engine sent no Claude login', event: undefined, retryAfter: undefined }
        return { ok: true as const, credentialId: '', upstream: o.ownLogin?.upstream ?? OWN_LOGIN_UPSTREAM,
          inject: bearer ? { type: 'anthropic-bearer' as const, token: bearer } : { type: 'anthropic-x-api-key' as const, key } }
      }
      const cred = broker ? await broker.forRequest({ credentialId: row.credential_id, family: row.family, turnId: row.turn_id, userId: row.user_id }, 'anthropic') : ownCred()
      if (!cred.ok) {
        if (cred.event) o.onTurnEvent?.(row.turn_id, cred.event)
        return apiError(cred.status, cred.type, cred.message, cred.retryAfter ? { 'retry-after': String(cred.retryAfter) } : {})
      }

      const headers = new Headers()
      for (const k of FORWARD_HEADERS) { const v = req.headers.get(k); if (v) headers.set(k, v) }
      // the body that goes out is the one checked above, written again: a raw body could say more than JSON.parse
      // saw (a duplicate key: JSON.parse keeps the last, another parser the first, e.g. a refused tool list)
      headers.set('content-type', 'application/json')
      if (o.fitImages && url.pathname.startsWith('/v1/messages')) {
        try {
          const fit = await o.fitImages(parsed, req.signal)
          if (fit && (fit.shrunk || fit.dropped || fit.pending)) o.log?.debug?.('model request images fitted', { turn: row.turn_id, ...fit, bodyBytes: body.byteLength })
        } catch (e) {
          if (req.signal.aborted) return unreachable(req)
          o.log?.warn('model request images not fitted', { turn: row.turn_id, err: (e as Error).message?.slice(0, 120) })
        }
      }
      const outBody = JSON.stringify(parsed)
      const beta = new Set((headers.get('anthropic-beta') ?? '').split(',').map((s) => s.trim()).filter((s) => BETA_RE.test(s)))
      if (cred.inject.type === 'anthropic-x-api-key') { headers.set('x-api-key', cred.inject.key); beta.delete('oauth-2025-04-20') }
      else if (cred.inject.type === 'anthropic-bearer') {
        headers.set('authorization', 'Bearer ' + cred.inject.token)
        beta.add('oauth-2025-04-20')
      } else return apiError(403, 'permission_error', 'this AI connection is not for Claude')
      if (beta.size) headers.set('anthropic-beta', [...beta].join(','))
      else headers.delete('anthropic-beta')

      // a gateway's turn is priced by the id it was asked for (server.json prices), not by what the answer calls it
      let model = String((parsed as { model?: unknown }).model ?? 'unknown')
      const answerModel = (m: unknown) => (!gateway && typeof m === 'string' ? m : model)
      // the engine hanging up (turn stopped) cancels the upstream request too
      const abort = new AbortController()
      req.signal.addEventListener('abort', () => abort.abort(), { once: true })
      let up: Response
      // when it went out: a refusal of a request sent before a passed check belongs to that check (credentials/confirm.ts)
      const sentAt = Date.now()
      try {
        // never follow a redirect: it would carry the request (and an x-api-key, which fetch keeps across origins) to
        // another host, or the real credential to a path the rules above do not allow
        up = await fetch(cred.upstream.replace(/\/$/, '') + url.pathname + url.search, { method: 'POST', headers, body: outBody, signal: abort.signal, redirect: 'manual' })
      } catch {
        return unreachable(req)
      }
      if (up.status >= 300 && up.status < 400) {
        await up.body?.cancel().catch(() => {})
        return apiError(502, 'api_error', 'the model service answered with a redirect; it is not followed')
      }
      const outHeaders = new Headers()
      for (const [k, v] of up.headers) if (!DROP_RESPONSE.has(k.toLowerCase())) outHeaders.set(k, v)

      // a free-roam demo (credentials/broker.ts freeRoam): its one connection is a stand-in that the demo gate swaps for
      // the real one, so whatever the upstream answers says nothing about it; nothing is marked and the answer goes on as it
      // came (the gate words its errors itself)
      const marks = !!broker && !broker.freeRoam
      // ...but the demo gate's own stop (its daily cap or its pause: a 403 budget_exceeded, the shape this proxy gives) ends
      // the turn on the budget path, like the demo limit
      if (up.status === 403 && broker?.freeRoam) {
        const text = await up.text()
        let gateStop = false, until: string | undefined
        try {
          const e = (JSON.parse(text) as { error?: { type?: unknown; message?: unknown; resume_at?: unknown } }).error
          gateStop = e?.type === 'budget_exceeded' || e?.message === 'budget_exceeded'
          // the gate's AI account is resting until a time it knows (the gate's rest stop): only a sane ISO time
          const at = typeof e?.resume_at === 'string' && e.resume_at.length <= 40 ? Date.parse(e.resume_at) : NaN
          if (Number.isFinite(at)) until = new Date(at).toISOString()
        } catch {}
        if (gateStop) o.onTurnEvent?.(row.turn_id, { type: 'budget', demoRest: true, ...(until ? { until } : {}) })
        return new Response(text, { status: up.status, headers: outHeaders })
      }
      // A refusal the free check does not confirm (credentials/confirm.ts): nothing is marked and no account event goes
      // to the turn; the engine gets a 529, which its SDK retries on the same account (a retry never runs a tool twice,
      // unlike moving the turn to another account after a tool ran). A refusal again marks it.
      const checkPassed = (status: number) => {
        o.log?.warn('model proxy: a refusal of an AI connection was not confirmed by its free check; the engine retries', { turn: row.turn_id, credential: cred.credentialId, status })
        busy(row.turn_id, true)
        return apiError(529, 'overloaded_error', 'the AI account is being checked again; try again')
      }
      if (up.status === 401 && broker && marks) {
        // this connection only, once its free check agrees: marked refused (the owner is told), the turn moves to
        // another connection or ends
        const text = await up.text().catch(() => '')
        const seen = { status: 401, code: 'upstream_401', error: providerError(401, text) }
        const r = 'kind' in cred ? await broker.confirmRefusal(cred.credentialId, sentAt, seen) : 'marked'
        if (r === 'passed') return checkPassed(401)
        o.onTurnEvent?.(row.turn_id, { type: 'credential', credentialId: cred.credentialId, reason: 'invalid' })
        return new Response(text, { status: up.status, headers: outHeaders })
      }
      // Anthropic's own refusal of the account (a subscription that ended, an API key out of credit, an account switched
      // off): marked, so it is not "healthy" again on the next turn, and the turn moves on (QA TC-4835,
      // ./anthropic-refusal.ts). Any other 403 skips the account in this turn only. Only /v1/messages, only an answer
      // in Anthropic's error shape with a request-id, only from Anthropic itself (never a gateway or another upstream).
      if ((up.status === 400 || up.status === 402 || up.status === 403) && broker && marks && 'kind' in cred && upstreamSpeaksForAccount(cred.upstream, !!gateway)) {
        const text = await up.text()
        let r = accountRefusal({ path: url.pathname, status: up.status, body: text, requestId: up.headers.get('request-id'), kind: cred.kind })
        if (r?.action === 'invalid' && up.status === 403) {
          // two different accounts refused with a 403 within a few minutes: more likely this server (a region, an IP)
          // than both accounts, so nothing is marked, the account is only skipped
          const now = Date.now()
          for (const [id, at] of recent403) if (now - at > SERVER_WIDE_403_MS) recent403.delete(id)
          const others = [...recent403.keys()].some((id) => id !== cred.credentialId)
          recent403.set(cred.credentialId, now)
          if (others) r = { action: 'skip' }
        }
        if (r?.action === 'invalid') {
          // an account-level 403 is confirmed by the free check first; a billing answer is marked as it came
          if (up.status === 403 && (await broker.confirmRefusal(cred.credentialId, sentAt, { status: 403, code: r.code, error: r.error })) === 'passed') return checkPassed(403)
          if (up.status !== 403) broker.markInvalid(cred.credentialId, r.code, up.status, r.error)
          o.onTurnEvent?.(row.turn_id, { type: 'credential', credentialId: cred.credentialId, reason: 'invalid' })
        } else if (r?.action === 'no_credit') {
          broker.onNoCredit(cred.credentialId)
          o.onTurnEvent?.(row.turn_id, { type: 'credential', credentialId: cred.credentialId, reason: 'no_credit' })
        } else if (r?.action === 'skip') {
          o.log?.warn('model proxy: the provider refused an AI connection (403); it is skipped in this turn', { turn: row.turn_id, credential: cred.credentialId })
          o.onTurnEvent?.(row.turn_id, { type: 'credential', credentialId: cred.credentialId, reason: 'skip' })
        }
        return new Response(text, { status: up.status, headers: outHeaders })
      }
      if (up.status === 429) {
        const s = retryAfterSeconds(up.headers.get('retry-after'))
        if (s !== null && s > SHORT_RETRY_S && broker) {
          // the subscription's own limit: this connection stays out until it resets; the turn moves on or ends
          await up.body?.cancel().catch(() => {})
          const until = new Date(Date.now() + s * 1000)
          // (a free-roam demo's stand-in is never held out: the answer ends, the next one tries the gate again)
          if (marks) broker.onLongLimit(cred.credentialId, until)
          o.onTurnEvent?.(row.turn_id, { type: 'rate_limit', retryAt: until.toISOString(), credentialId: cred.credentialId })
          return apiError(403, 'permission_error', 'subscription_limited', { 'retry-after': String(s) })
        }
        // a short burst limit: status and retry-after as they came, the SDK retries; the person is told it is busy
        busy(row.turn_id, true)
      }
      // 529: the provider is overloaded; the SDK retries it like a short limit
      if (up.status === 529) busy(row.turn_id, true)
      if (up.status >= 200 && up.status < 300) {
        broker?.succeeded(cred.credentialId)
        busy(row.turn_id, false)
      }
      const counts = url.pathname === '/v1/messages' && up.status < 400
      const record = (m: string, u: Record<string, unknown>) => { if (broker && Object.keys(u).length) broker.record(cred.credentialId, row.turn_id, m, u) }
      if (counts && (up.headers.get('content-type') ?? '').includes('text/event-stream') && up.body) {
        // pass the stream through as it arrives while reading usage from message_start / message_delta. Input and
        // cache numbers come from message_start, output from the last message_delta (a running total, not added up).
        const usage: Record<string, unknown> = {}
        let buf = ''
        let recorded = false
        const done = () => { if (!recorded) { recorded = true; record(model, usage) } }
        const dec = new TextDecoder()
        const alive = aliveSignal(row.turn_id, o.onTurnEvent)
        const scan = (chunk: Uint8Array) => {
          buf += dec.decode(chunk, { stream: true })
          let i
          while ((i = buf.indexOf('\n')) >= 0) {
            const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
            if (!l.startsWith('data:')) continue
            try {
              const ev = JSON.parse(l.slice(5))
              if (ev.type === 'message_start') { Object.assign(usage, ev.message?.usage ?? {}); model = answerModel(ev.message?.model) }
              if (ev.type === 'message_delta' && ev.usage) Object.assign(usage, ev.usage)
            } catch {}
          }
          if (buf.length > 1 << 20) buf = '' // no line that long in a real stream
        }
        const stream = passAnswer(up.body, req.signal, {
          chunk: (c) => { alive(); scan(c) },
          end: done,
          hungUp: () => streamEndedByStop(req, url.pathname.slice(0, 120)),
        })
        return new Response(stream, { status: up.status, headers: outHeaders })
      }
      const text = await up.text()
      if (counts) try { const j = JSON.parse(text); if (j.usage) record(answerModel(j.model), j.usage) } catch {}
      // a gateway without token counting (OpenRouter answers 404): passed on as it came, not logged as a failure (a
      // side request; the answer itself is on /v1/messages, and the connection stays as it is)
      if (gateway && up.status === 404 && url.pathname === '/v1/messages/count_tokens') return expectedAnswer(new Response(text, { status: up.status, headers: outHeaders }))
      return new Response(text, { status: up.status, headers: outHeaders })
  }

  // One port, two kinds of callers (design tab 1 '리슨'): Codex tunnels (CONNECT) and Claude's HTTP requests. A small
  // TCP front reads the first bytes of each connection: CONNECT goes to the tunnel handler (./connect.ts), anything
  // else is piped to an internal Bun.serve on another loopback port. Not node:http: Bun's node:http server never
  // reports a caller that hung up (no 'close'), so a stopped turn would keep the upstream request streaming; Bun.serve
  // aborts req.signal, and the pipe closes it when the engine's connection closes. Bun.serve alone cannot take a
  // CONNECT. The internal port answers only connections the front opened (it maps them back to the engine's port for
  // the peer check), so reaching it directly gets a 403; pf and the sandbox do not let the engine reach it anyway. Its
  // port is the OS's choice unless `innerPort` names one (taken: the start fails like a taken front port).
  const MAX_HEAD = 16 * 1024
  const links = new Map<number, number>() // internal client port -> the engine's client port on the front
  const inner = Bun.serve({
    hostname: '127.0.0.1', port: o.innerPort ?? 0, reusePort: false,
    // a long answer can stream for many minutes; Bun's default idle timeout (10 s) would cut a quiet stream
    idleTimeout: 0,
    maxRequestBodySize: PROXY_BODY_MAX,
    async fetch(req, srv) {
      const ip = srv.requestIP(req)
      const clientPort = ip ? links.get(ip.port) : undefined
      if (clientPort === undefined) return apiError(403, 'permission_error', 'not through the model proxy port')
      const path = new URL(req.url).pathname.slice(0, 120)
      let res: Response
      try { res = await handle(req, clientPort) } catch (e) {
        // reading a non-streamed answer when the engine hung up throws (the upstream call was cancelled with it)
        if (!(req.signal.aborted && endedByStop(req, path, true))) o.log?.warn('model proxy: request failed', { err: String((e as Error)?.message ?? e).slice(0, 200) })
        return apiError(502, 'api_error', 'the team server could not reach the model API')
      }
      if (res.status >= 400 && EXPECTED.has(res)) { o.log?.debug?.('model proxy: answered here', { status: res.status, path }); return res }
      if (HUNG_UP.has(res) ? endedByStop(req, path, true) : res.status === 401 && endedByStop(req, path, false)) return res
      // our refusals carry the message written above, the model service's its own error type and message
      if (res.status >= 400 && o.log) {
        let reason = ''
        try {
          const j = await res.clone().json() as { error?: { type?: unknown; message?: unknown } }
          reason = `${String(j.error?.type ?? '')}: ${String(j.error?.message ?? '')}`.slice(0, 200)
        } catch {}
        o.log.warn('model proxy: request not ok', { status: res.status, path, reason })
      }
      return res
    },
  })
  /** A request that lost its answer because the engine hung up (`hungUp`), or a 401 for a token its turn's stop
   * revoked: when the turn was stopped, one info line that says by what (the person, a time limit, shutdown) and
   * true; the caller logs nothing else. A hang-up while the turn runs is a warning of its own (true); a 401 of a turn
   * nobody stopped is the caller's usual warning (false). */
  function endedByStop(req: Request, path: string, hungUp: boolean): boolean {
    const t = turnOf.get(req)
    if (!hungUp && !t?.revoked) return false
    // outside the handler's try: a failing lookup (the database closing at shutdown) only loses the attribution
    let why: TurnStopReason | null = null
    try { why = t ? o.stopReason?.(t.turnId) ?? null : null } catch {}
    if (why) {
      o.log?.info?.('model proxy: request ended by a stop', { path, turn: t!.turnId, by: stopBy(why) })
      return true
    }
    if (!hungUp) return false
    o.log?.warn('model proxy: the engine hung up before its answer', { path, ...(t ? { turn: t.turnId } : {}) })
    return true
  }
  /** The engine hung up while an answer streamed (the stream was cancelled): the same info line when its turn was
   * stopped (QA 2026-10-30 B3: a Codex answer stopped mid-stream left no line at all). Nothing otherwise: Codex hangs
   * up by itself after response.completed, and an engine that stops reading for another reason is not this request's
   * failure. */
  function streamEndedByStop(req: Request, path: string): void {
    const t = turnOf.get(req)
    let why: TurnStopReason | null = null
    try { why = t ? o.stopReason?.(t.turnId) ?? null : null } catch {}
    if (why) o.log?.info?.('model proxy: request ended by a stop', { path, turn: t!.turnId, by: stopBy(why) })
  }
  const onConnect = o.connect ? codexConnectHandler({ db, ...o.connect }) : null
  const sockets = new Set<net.Socket>()
  let closing = false

  function connectRequest(sock: net.Socket, first: Buffer) {
    let buf = first
    const go = () => {
      const end = buf.indexOf('\r\n\r\n')
      if (end < 0) {
        if (buf.length > MAX_HEAD) { sock.end('HTTP/1.1 431 Request Header Fields Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return }
        sock.once('data', (d: Buffer) => { buf = Buffer.concat([buf, d]); go() })
        return
      }
      const lines = buf.subarray(0, end).toString('latin1').split('\r\n')
      const m = /^CONNECT (\S+) HTTP\/1\.[01]$/.exec(lines[0] ?? '')
      if (!m) { sock.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return }
      const headers: Record<string, string> = {}
      for (const l of lines.slice(1)) { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim() }
      const head = buf.subarray(end + 4)
      sock.pause()
      if (onConnect) { void onConnect({ url: m[1], headers } as unknown as IncomingMessage, sock, head); return }
      audit(db, { actor: null, action: 'proxy.connect_refused', target: null, detail: { reason: 'no tunnels on this proxy', host: m[1]!.slice(0, 120) } })
      sock.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    }
    go()
  }
  function pipeToInner(sock: net.Socket, first: Buffer) {
    sock.pause()
    const up = net.connect(inner.port!, '127.0.0.1')
    let localPort = 0
    up.on('error', () => sock.destroy())
    up.on('connect', () => {
      if (sock.destroyed) { up.destroy(); return }
      localPort = up.localPort ?? 0
      links.set(localPort, sock.remotePort ?? 0)
      up.write(first)
      sock.pipe(up)
      up.pipe(sock)
    })
    sock.on('close', () => up.destroy())
    up.on('close', () => { if (localPort) links.delete(localPort); sock.destroy() })
  }
  const front = net.createServer((sock) => {
    if (closing) { sock.destroy(); return }
    sockets.add(sock)
    sock.on('close', () => sockets.delete(sock))
    sock.on('error', () => {})
    let buf = Buffer.alloc(0)
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      // "CONNECT " decides; a shorter first chunk that could still become it waits for more
      if (buf.length < 8 && 'CONNECT '.startsWith(buf.toString('latin1'))) return
      sock.off('data', onData)
      if (buf.subarray(0, 8).toString('latin1') === 'CONNECT ') connectRequest(sock, buf)
      else pipeToInner(sock, buf)
    }
    sock.on('data', onData)
  })
  try {
    await new Promise<void>((ok, fail) => {
      front.once('error', fail)
      front.listen({ port: o.port ?? 0, host: o.hostname ?? '127.0.0.1', exclusive: true }, () => { front.off('error', fail); ok() })
    })
  } catch (e) {
    inner.stop(true)
    throw e
  }
  serverPort = (front.address() as net.AddressInfo).port
  return {
    port: serverPort,
    url: `http://${o.hostname ?? '127.0.0.1'}:${serverPort}`,
    stop: () => new Promise<void>((ok) => {
      closing = true
      onConnect?.closeAll()
      for (const s of sockets) s.destroy()
      inner.stop(true)
      front.close(() => ok())
    }),
  }
}
