// Local Claude Code, the pure part (docs/decisions/20261208-dev-mode-local-claude.md; wire: shared/src/api/dev-agent.ts).
// The runner is main/dev-agent.ts. Here: the CLI's fixed arguments per mode, its environment, the loopback forwarder's
// path matching, the permission prompt tool's MCP answers and result JSON, the version check, and the event batches.
//
// The arguments never hold the person's words (stdin only), the dev token or the forwarder's secret path (the MCP
// config is a file of mode 0600 in the app's data, the base URL is in the environment).
import { timingSafeEqual } from 'node:crypto'
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import { insideFolder } from './terminal-rules'
import type { DevAgentAskResult, DevAgentEffort, DevAgentEvents, DevAgentMode } from '@mycel/shared/api/dev-agent'
import { DEV_TEAM_MCP_SERVER, DEV_TOKEN_HEADER } from '@mycel/shared/api/dev-agent'

/** the app's MCP server for the run (one tool, `approve`): the CLI's --permission-prompt-tool */
export const DEV_MCP_SERVER = 'mycel_dev'
export const DEV_APPROVE_TOOL = `mcp__${DEV_MCP_SERVER}__approve`
/** what ANTHROPIC_API_KEY says to the CLI: anything, so it does not ask for a sign-in; the forwarder drops it */
export const DEV_DUMMY_KEY = 'dummy-local'

/** The mode's --permission-mode: Ask asks for every Bash, Edit and Write (the CLI's own default), Auto-edit lets edits
 * run, Full access nothing asks. (`default` is the CLI's name since before 2.1.0; newer ones also call it `manual`.) */
export const PERMISSION_MODE: Record<DevAgentMode, string> = { ask: 'default', 'auto-edit': 'acceptEdits', full: 'bypassPermissions' }

const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,99}$/
const SAFE_SESSION = /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/

/** The CLI's argument list. Only fixed flags, a model and session id that match a plain pattern (never a dash first),
 * the effort when this CLI has --effort, and the MCP config's file path. `--mcp-config` takes several values, so a flag
 * always follows it. */
export function devAgentArgs(o: { mode: DevAgentMode; model: string | null; effort: DevAgentEffort | null; resume: string | null; mcpConfig: string; effortFlag: boolean; teamTools?: boolean; contextFile?: string | null }): string[] {
  const a = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--mcp-config', o.mcpConfig, '--permission-prompt-tool', DEV_APPROVE_TOOL, '--permission-mode', PERMISSION_MODE[o.mode]]
  // the team's tools run without the CLI's own prompt: each one's card on the team server decides (as for the server
  // engine), so the approve tool never asks a second time (docs/decisions/20261208-local-claude-team-tools.md)
  if (o.teamTools) a.push('--allowedTools', DEV_TEAM_MCP_SERVER_RULE)
  if (o.contextFile) a.push('--append-system-prompt-file', o.contextFile)
  if (o.model && SAFE_MODEL.test(o.model)) a.push('--model', o.model)
  if (o.effort && o.effortFlag) a.push('--effort', o.effort)
  if (o.resume && SAFE_SESSION.test(o.resume)) a.push('--resume', o.resume)
  return a
}

/** The MCP config file's content: the app's approve server at the run's loopback address and secret path, and with
 * `team` the team's tools (forwarded to the team server's MCP route of the turn). */
export function devMcpConfig(port: number, secret: string, team = false): string {
  return JSON.stringify({ mcpServers: {
    [DEV_MCP_SERVER]: { type: 'http', url: `http://127.0.0.1:${port}/${secret}/mcp` },
    ...(team ? { [DEV_TEAM_MCP_SERVER]: { type: 'http', url: `http://127.0.0.1:${port}/${secret}/team-mcp` } } : {}),
  } })
}

/** Claude Code's allow rule for every tool of the team's MCP server */
export const DEV_TEAM_MCP_SERVER_RULE = `mcp__${DEV_TEAM_MCP_SERVER}`

/** this CLI's --help names --append-system-prompt-file (the team context goes in a file, never in argv) */
export const hasAppendFileFlag = (help: string) => /--append-system-prompt(-file\b|\[-file\])/.test(help)

/** The one stream-json user message on stdin: the person's typed words. */
export const stdinMessage = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n'

/** names (any case on Windows) the CLI must not see: another sign-in, another provider (its calls would skip the
 * forwarder), the app's own values, a parent Claude Code's session */
const DROP_ENV = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY|ANTHROPIC_BEDROCK_BASE_URL|ANTHROPIC_VERTEX_BASE_URL|ANTHROPIC_FOUNDRY_BASE_URL|CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SESSION_ID|MYCEL_.*)$/i

/** The CLI's environment: the person's (as the Chrome local engines get it) without the names above, with the
 * forwarder as its API and a dummy key. The dev token is never in it. */
export function devAgentEnv(base: NodeJS.ProcessEnv, baseUrl: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(base)) if (!DROP_ENV.test(k)) env[k] = v
  env.ANTHROPIC_BASE_URL = baseUrl
  env.ANTHROPIC_API_KEY = DEV_DUMMY_KEY
  return env
}

/** `claude --version` → "2.1.339" (null: not a version line) */
export function cliVersionOf(out: string): string | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(out)
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` : null
}

/** a >= b, on major.minor.patch (anything after is ignored) */
export function versionAtLeast(a: string, b: string): boolean {
  const p = (v: string) => (cliVersionOf(v) ?? '0.0.0').split('.').map(Number)
  const x = p(a), y = p(b)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!
  return true
}

/** this CLI's --help lists --effort */
export const hasEffortFlag = (help: string) => /(^|\s)--effort\b/m.test(help)

export type ForwardRoute = 'messages' | 'count_tokens' | 'mcp' | 'team-mcp'

/** What the loopback server does with a request: only POST under the run's secret path, the CLI's two model paths and
 * the MCP path; anything else (another method, path or secret, an odd query) is null (404). */
export function forwarderRoute(method: string | undefined, rawUrl: string | undefined, secret: string): { route: ForwardRoute; search: string } | null {
  if (method !== 'POST' || !rawUrl || !secret) return null
  const q = rawUrl.indexOf('?')
  const p = q < 0 ? rawUrl : rawUrl.slice(0, q)
  const search = q < 0 ? '' : rawUrl.slice(q)
  if (search && !/^\?[A-Za-z0-9_=&.-]{0,200}$/.test(search)) return null
  const m = /^\/([^/]+)(\/.*)$/.exec(p)
  if (!m) return null
  const a = Buffer.from(m[1]!), b = Buffer.from(secret)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  const route: ForwardRoute | null = m[2] === '/v1/messages' ? 'messages' : m[2] === '/v1/messages/count_tokens' ? 'count_tokens' : m[2] === '/mcp' ? 'mcp' : m[2] === '/team-mcp' ? 'team-mcp' : null
  if (!route || ((route === 'mcp' || route === 'team-mcp') && search)) return null
  return { route, search }
}

/** The team path a model request goes to (the CLI's count_tokens is count-tokens there: contract paths take no `_`). */
export const devProxyTarget = (proxyPath: string, route: 'messages' | 'count_tokens', search: string) =>
  `${proxyPath}${route === 'messages' ? '/v1/messages' : '/v1/messages/count-tokens'}${search}`

/** the request headers that go to the dev route (the server's FORWARD_HEADERS): never the CLI's x-api-key or
 * authorization; the turn's dev token added */
const PASS_HEADERS = ['anthropic-version', 'anthropic-beta', 'content-type', 'accept', 'user-agent', 'x-app']
export function forwardHeaders(incoming: Record<string, string | string[] | undefined>, token: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of PASS_HEADERS) {
    const v = incoming[k]
    const s = Array.isArray(v) ? v.join(', ') : v
    if (s && s.length <= 2000 && !/[\r\n]/.test(s)) out[k] = s
  }
  out[DEV_TOKEN_HEADER] = token
  return out
}

/** the headers of an MCP message to the team's tools: its JSON, what it accepts, the MCP version; the turn's dev token
 * added (never anything else of the CLI's) */
const MCP_PASS_HEADERS = ['content-type', 'accept', 'mcp-protocol-version']
export function teamMcpHeaders(incoming: Record<string, string | string[] | undefined>, token: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of MCP_PASS_HEADERS) {
    const v = incoming[k]
    const s = Array.isArray(v) ? v.join(', ') : v
    if (s && s.length <= 500 && !/[\r\n]/.test(s)) out[k] = s
  }
  out['content-type'] ??= 'application/json'
  out.accept ??= 'application/json, text/event-stream'
  out[DEV_TOKEN_HEADER] = token
  return out
}

/** the answer headers that go back to the CLI (its content type, request id, retry hints, rate limits) */
export function answerHeaders(h: Headers): Record<string, string> {
  const out: Record<string, string> = {}
  h.forEach((v, k) => {
    const n = k.toLowerCase()
    if (n === 'content-type' || n === 'request-id' || n === 'retry-after' || n === 'x-should-retry' || n.startsWith('anthropic-')) out[n] = v
  })
  return out
}

// ---------------- the permission prompt tool (MCP over HTTP, one tool) ----------------
const APPROVE_TOOL_DEF = {
  name: 'approve',
  description: 'Asks the user in the Trina chat whether a tool call may run.',
  inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] },
}

export interface ApproveArgs { tool: string; input: Record<string, unknown>; toolUseId?: string }
export type McpStep =
  | { kind: 'accepted' } // a notification or a response: 202, no body
  | { kind: 'reply'; json: unknown }
  | { kind: 'call'; id: string | number; args: ApproveArgs | null }

/** One JSON-RPC message of the CLI to the approve server. */
export function mcpStep(msg: unknown): McpStep {
  const m = (msg && typeof msg === 'object' ? msg : {}) as { id?: unknown; method?: unknown; params?: { protocolVersion?: unknown; name?: unknown; arguments?: unknown } }
  const id = typeof m.id === 'string' || typeof m.id === 'number' ? m.id : null
  if (id === null) return { kind: 'accepted' }
  const reply = (result: unknown) => ({ kind: 'reply' as const, json: { jsonrpc: '2.0', id, result } })
  switch (m.method) {
    case 'initialize': return reply({ protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion.slice(0, 40) : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: DEV_MCP_SERVER, version: '1' } })
    case 'ping': return reply({})
    case 'tools/list': return reply({ tools: [APPROVE_TOOL_DEF] })
    case 'tools/call': {
      if (m.params?.name !== 'approve') return { kind: 'reply', json: { jsonrpc: '2.0', id, error: { code: -32602, message: 'unknown tool' } } }
      const a = (m.params.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {}) as { tool_name?: unknown; input?: unknown; tool_use_id?: unknown }
      const ok = typeof a.tool_name === 'string' && a.tool_name.length > 0 && a.tool_name.length <= 100 && !!a.input && typeof a.input === 'object' && !Array.isArray(a.input)
      return { kind: 'call', id, args: ok ? { tool: a.tool_name as string, input: a.input as Record<string, unknown>, ...(typeof a.tool_use_id === 'string' && a.tool_use_id.length <= 100 ? { toolUseId: a.tool_use_id } : {}) } : null }
    }
    default: return { kind: 'reply', json: { jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } } }
  }
}

/** The permission prompt tool's answer as Claude Code reads it: allow with the input unchanged, or deny with words. The
 * answers to the CLI's AskUserQuestion go into its input as `answers` (question → chosen labels joined with ", "), the
 * shape Claude Code 2.1.x reads (docs/decisions/20261208-engine-picker-t3-style.md). */
export function approvalText(r: Pick<DevAgentAskResult, 'behavior' | 'message' | 'answers'> | null, input: Record<string, unknown>): string {
  if (r?.behavior === 'allow') return JSON.stringify({ behavior: 'allow', updatedInput: r.answers ? { ...input, answers: r.answers } : input })
  return JSON.stringify({ behavior: 'deny', message: (r?.message ?? 'The user did not allow it.').slice(0, 500) })
}

/** the CLI's tools that change a file, and the input field that names it */
export const EDIT_TOOL_PATHS: Readonly<Record<string, string>> = { Edit: 'file_path', MultiEdit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path' }
/** folders inside the project the app never lets an edit into without a card: git's own (hooks run code) and Claude
 * Code's settings (they widen its permissions and add hooks) */
const GUARDED_DIRS = /^(\.git|\.claude)$/i

/**
 * Auto-edit, decided here (the app knows the chat's folder; the team server does not): this edit call may run without a
 * card. Only an edit tool whose path is absolute, with no `..` step, inside `folder` by its real path (no symlink on the
 * way: terminal-rules.ts insideFolder; `folder` is the folder's real path) and not under `.git` or `.claude`. Anything
 * else goes to the team as an ask.
 */
export function editInFolder(tool: string, input: Record<string, unknown>, folder: string): boolean {
  const key = EDIT_TOOL_PATHS[tool]
  const p = key ? input[key] : undefined
  if (typeof p !== 'string' || !p || p.length > 4096 || p.includes('\0') || !isAbsolute(p) || !folder || !isAbsolute(folder)) return false
  if (p.split(/[\\/]/).includes('..')) return false
  const abs = resolve(normalize(p))
  const rel = relative(folder, abs)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false
  if (rel.split(sep).some((seg) => GUARDED_DIRS.test(seg))) return false
  return insideFolder(abs, folder)
}

/** the JSON-RPC result of tools/call */
export const mcpCallResult = (id: string | number, text: string) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } })

// ---------------- the CLI's lines to the team, in batches ----------------
/** a line the server takes at most (shared Line) */
export const EVENT_LINE_MAX = 4 * 1024 * 1024
export interface EventPipeOptions {
  /** a batch goes out this long after its first line (default 100 ms) */
  flushMs?: number
  /** or at this many lines (default 50) */
  maxLines?: number
  /** or at this many bytes (default 4 MB) */
  maxBytes?: number
  /** a batch the network failed is sent again until this long after its first try (default 2 minutes) */
  giveUpMs?: number
  /** the wait before try n (default 250 ms doubling, at most 5 s) */
  backoff?: (n: number) => number
  /** the server does not take the run any more (404, refused, or it gave up): the runner stops the CLI */
  onGone?: (why: string) => void
}
type Post = (body: DevAgentEvents) => Promise<{ status: number; body: unknown }>

/** The CLI's lines to POST eventsPath: batches every flushMs or maxLines, `seq` from 0 and strictly increasing, one in
 * flight; a network error or 5xx sends the same seq again; 409 with the server's `next` past this seq counts as taken;
 * any other refusal ends the pipe (onGone). end() sends what is left, then `done`. */
export class EventPipe {
  private seq = 0
  private pending: string[] = []
  private bytes = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private chain: Promise<void> = Promise.resolve()
  private dead: string | null = null
  constructor(private post: Post, private o: EventPipeOptions = {}) {}

  get gone(): string | null { return this.dead }
  /** batches handed to the sender so far */
  get sent(): number { return this.seq }

  line(l: string) {
    if (this.dead || !l || l.length > EVENT_LINE_MAX) return
    this.pending.push(l)
    this.bytes += l.length
    if (this.pending.length >= (this.o.maxLines ?? 50) || this.bytes >= (this.o.maxBytes ?? 4 * 1024 * 1024)) this.flush()
    else if (!this.timer) this.timer = setTimeout(() => this.flush(), this.o.flushMs ?? 100)
  }

  /** the heartbeat while the CLI runs (DEV_AGENT_HEARTBEAT_MS): what is waiting goes now, or an empty batch */
  beat() {
    if (this.dead) return
    if (this.pending.length) return this.flush()
    this.enqueue({ lines: [] })
  }

  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    if (!this.pending.length) return
    const lines = this.pending.splice(0)
    this.bytes = 0
    this.enqueue({ lines })
  }

  /** the rest of the lines, then the end; resolves when the server took it (or the pipe is gone) */
  end(done: Extract<DevAgentEvents, { done: unknown }>['done']): Promise<void> {
    this.flush()
    this.enqueue({ done })
    return this.chain
  }

  private enqueue(p: { lines: string[] } | { done: Extract<DevAgentEvents, { done: unknown }>['done'] }) {
    const seq = this.seq++
    this.chain = this.chain.then(() => this.send(seq, p))
  }

  private kill(why: string) {
    if (this.dead) return
    this.dead = why
    this.pending = []
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.o.onGone?.(why)
  }

  private async send(seq: number, p: { lines: string[] } | { done: Extract<DevAgentEvents, { done: unknown }>['done'] }) {
    const started = Date.now()
    for (let n = 0; !this.dead; n++) {
      let r: { status: number; body: unknown } | null = null
      try { r = await this.post({ seq, ...p } as DevAgentEvents) } catch { r = null }
      if (r && r.status >= 200 && r.status < 300) return
      if (r && r.status === 409) {
        const b = (r.body ?? {}) as { next?: unknown; params?: { next?: unknown } }
        const next = typeof b.next === 'number' ? b.next : typeof b.params?.next === 'number' ? b.params.next : null
        if (next !== null && next > seq) return
        return this.kill('out of step')
      }
      if (r && r.status !== 429 && r.status < 500) return this.kill(`refused (${r.status})`)
      if (Date.now() - started > (this.o.giveUpMs ?? 120_000)) return this.kill('unreachable')
      await new Promise((res) => setTimeout(res, (this.o.backoff ?? ((i: number) => Math.min(5000, 250 * 2 ** i)))(n)))
    }
  }
}

/** The CLI's session id in a line (its init or result line), or null. */
export function sessionIdOf(line: string): string | null {
  if (!line.includes('"session_id"')) return null
  try {
    const v = JSON.parse(line) as { type?: unknown; session_id?: unknown }
    return (v.type === 'system' || v.type === 'result') && typeof v.session_id === 'string' && SAFE_SESSION.test(v.session_id) ? v.session_id : null
  } catch { return null }
}

/** the path the server named for this turn's events or asks: exactly its own, never another */
export function turnPathOk(path: string, turnId: string, what: 'events' | 'ask' | 'token' | 'mcp'): boolean {
  return path === `/api/dev-agent/turns/${turnId}/${what}`
}

/** The team server for one run (app-window.ts devAgentHttp): POST to an `/api/` path through the team page's own
 * session, at the address the run started on; it refuses once the window shows another team or address. */
export interface DevAgentHttp {
  post(path: string, body: Uint8Array | string, headers: Record<string, string>, signal?: AbortSignal): Promise<Response>
}
