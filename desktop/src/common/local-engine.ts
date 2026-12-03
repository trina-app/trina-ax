// The person's own Claude Code and Codex for the side panel, the pure part (shared/src/local-engine.ts,
// docs/decisions/20261129-chrome-local-engines.md): where the programs are looked for, their fixed arguments, reading
// their MCP lists, and turning their JSON lines into the panel's events. The runner is main/local-engines.ts.
//
// The arguments never hold the person's words or the page (those go on stdin): only fixed flags, a session id that
// matched a UUID, and an MCP server name that matched [A-Za-z0-9_-] (found in the CLI's own list by this team's address).
import path from 'node:path'
import type { LocalEngineEvent, LocalEngineId, LocalEngineMcp } from '@mycel/shared/local-engine'
import { SessionId } from '@mycel/shared/local-engine'
import { PRODUCT } from '@mycel/shared/product'
import { readNpmShim, type ProgramHost } from './programs'

export const ENGINE_PROGRAM: Record<LocalEngineId, string> = { 'claude-code': 'claude', codex: 'codex' }

/** where the CLIs install themselves, after PATH and the app's usual places (an app opened from the Dock or the Start
 * menu has a short PATH):
 * - Mac and Linux: Claude Code's native and older local installs, npm, bun and volta global folders, Homebrew;
 * - Windows (docs/decisions/20261203-local-engines-winlinux.md): Claude Code's native `%USERPROFILE%\.local\bin`, WinGet's
 *   `%LOCALAPPDATA%\Microsoft\WinGet\Links`, npm's `%APPDATA%\npm`, Codex's own `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`
 *   (its install.ps1), bun's `%USERPROFILE%\.bun\bin`. Only full local paths with a drive letter: a POSIX folder
 *   (`/usr/bin` is C:\usr\bin there), a relative folder or a `\\` share is dropped, so a program planted there is never
 *   started.
 * On every system, never a folder inside the person's Downloads (a file a page downloaded is not an installed CLI). */
export function engineSearchDirs(home: string, base: string[], platform: string = process.platform, env: NodeJS.ProcessEnv = {}): string[] {
  if (platform === 'win32') {
    const w = path.win32
    const v = (name: string, fallback: string) => {
      const k = Object.keys(env).find((x) => x.toUpperCase() === name)
      const got = k === undefined ? undefined : env[k]
      return got && /^[A-Za-z]:[\\/]/.test(got) ? got : fallback
    }
    const profile = v('USERPROFILE', home)
    const local = v('LOCALAPPDATA', w.join(home, 'AppData', 'Local'))
    const roaming = v('APPDATA', w.join(home, 'AppData', 'Roaming'))
    const own = [w.join(profile, '.local', 'bin'), w.join(local, 'Microsoft', 'WinGet', 'Links'), w.join(roaming, 'npm'), w.join(local, 'Programs', 'OpenAI', 'Codex', 'bin'), w.join(profile, '.bun', 'bin')]
    const downloads = [w.join(home, 'Downloads'), w.join(profile, 'Downloads')].map((d) => d.toLowerCase())
    const seen = new Set<string>()
    const out: string[] = []
    for (const raw of [...base, ...own]) {
      if (!/^[A-Za-z]:[\\/]/.test(raw) || /[\u0000-\u001f"%;]/.test(raw)) continue
      const n = w.normalize(raw)
      const d = n.length > 3 ? n.replace(/[\\/]+$/, '') : n
      const id = d.toLowerCase()
      if (seen.has(id) || downloads.some((x) => id === x || id.startsWith(x + '\\'))) continue
      seen.add(id)
      out.push(d)
    }
    return out
  }
  const downloads = path.posix.join(home, 'Downloads')
  return [...new Set([...base, path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), path.join(home, '.npm-global', 'bin'), path.join(home, '.bun', 'bin'), path.join(home, '.volta', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'])]
    .filter((d) => path.posix.isAbsolute(d) && !(path.posix.normalize(d) === downloads || path.posix.normalize(d).startsWith(downloads + '/')))
}

/** Where the side panel's CLIs work and their sessions list is kept: on Windows `%LOCALAPPDATA%\<app data folder>\
 * local-engine` when the app's data folder is in `%APPDATA%` (Roaming roams to other computers, and a mode such as 0o700
 * means nothing there), else (MYCEL_DESKTOP_USER_DATA) inside that folder; on a Mac and Linux `<user data>/local-engine`. */
export function engineDataDir(o: { platform: string; userData: string; env: NodeJS.ProcessEnv }): string {
  if (o.platform !== 'win32') return path.join(o.userData, 'local-engine')
  const w = path.win32
  const get = (name: string) => { const k = Object.keys(o.env).find((x) => x.toUpperCase() === name); return k === undefined ? undefined : o.env[k] }
  const abs = (p: string | undefined) => (p && /^[A-Za-z]:[\\/]/.test(p) ? p : null)
  const roaming = abs(get('APPDATA')), local = abs(get('LOCALAPPDATA'))
  const data = w.resolve(o.userData)
  if (roaming && local && w.dirname(data).toLowerCase() === w.resolve(roaming).toLowerCase()) return w.join(local, w.basename(data), 'local-engine')
  return w.join(o.userData, 'local-engine')
}

/** How a found CLI starts: its program and the arguments before the CLI's own (an npm shim's script). */
export interface EngineLaunch { file: string; pre: string[] }

/** The launch for a CLI found at `program`, or the words why it is not started. A Mac and Linux: the program itself.
 * Windows: an `.exe` as it is; a `.cmd` or `.bat` only when it is an npm shim (readNpmShim: node.exe and the script, or
 * the .exe beside it, so no cmd.exe ever reads the arguments: Codex's hold `"`, BatBadBut); anything else is refused
 * (never common/programs.ts cmdLaunch). */
export function engineLaunch(program: string, host: Pick<ProgramHost, 'platform'> & Partial<ProgramHost>): EngineLaunch | { refused: string } {
  if (host.platform !== 'win32') return { file: program, pre: [] }
  const w = path.win32
  const ext = w.extname(program).toLowerCase()
  const name = w.basename(program)
  if (ext === '.exe') return { file: program, pre: [] }
  if (ext === '.cmd' || ext === '.bat') {
    const shim = readNpmShim(program, host)
    if (shim) return { file: shim.file, pre: shim.args }
    return { refused: `${name} in ${w.dirname(program).slice(0, 120)} is a batch file that npm did not make, so ${PRODUCT.displayName} does not start it (cmd.exe would read what is passed to it). Install it again with its own installer or with npm, then press Retry.` }
  }
  return { refused: `${name} is not a program Windows starts by itself (${ext || 'no ending'}). Install it again with its own installer or with npm, then press Retry.` }
}

/** Claude Code's name for a server in tool names (`mcp__<it>__<tool>`): anything but letters, digits, _ and - becomes _ */
export const claudeToolPrefix = (server: string) => `mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}`
const SAFE_NAME = /^[A-Za-z0-9_-]{1,64}$/

/** the team's MCP address: same host, path /mcp (the connector may answer at another origin's /mcp, e.g. a tunnel;
 * that one is not matched and the steps say to add it) */
export function isTeamMcpUrl(url: string, teamOrigin: string): boolean {
  try {
    const u = new URL(url), t = new URL(teamOrigin)
    return u.protocol === t.protocol && u.host === t.host && /^\/mcp\/?$/.test(u.pathname)
  } catch { return false }
}

/** `claude mcp list`: lines `<name>: <url or command> [(HTTP)] - <status>`; the team's server, whether it is signed in
 * ("Needs authentication" is not), and every other server's name (their tools are denied in the panel's runs) */
export function claudeMcpFrom(out: string, teamOrigin: string): LocalEngineMcp & { others?: string[] } {
  // every server line, whatever its transport (a stdio command has spaces): `<name>: <anything> - <status>`
  const rows: { name: string; url: string; status: string }[] = []
  for (const line of out.split('\n')) {
    const m = /^(.+?): (.+) - (.+)$/.exec(line.trim())
    if (m) rows.push({ name: m[1]!.slice(0, 100), url: m[2]!.split(' ')[0]!, status: m[3]! })
  }
  const prefixes = rows.map((r) => claudeToolPrefix(r.name))
  const team = rows.findIndex((r) => isTeamMcpUrl(r.url, teamOrigin))
  const others = [...new Set(prefixes.filter((_, i) => i !== team).map((p) => p.slice(5)))]
  if (team < 0) return { state: 'missing', others }
  const r = rows[team]!, prefix = prefixes[team]!
  // another server with the same tool prefix ("trina.ax" and "trina_ax"): allowing one would allow both
  if (!SAFE_NAME.test(prefix.slice(5)) || prefixes.some((p, i) => i !== team && p === prefix)) return { state: 'missing', others }
  const ready = /connected|✔/i.test(r.status) && !/needs auth|fail|✗/i.test(r.status)
  return { state: ready ? 'ready' : 'signin', name: r.name, others }
}

/** `codex mcp list --json`: the team's streamable HTTP server, enabled, under a name usable in `-c` */
export function codexMcpFrom(out: string, teamOrigin: string): LocalEngineMcp {
  let list: unknown
  try { list = JSON.parse(out) } catch { return { state: 'missing' } }
  if (!Array.isArray(list)) return { state: 'missing' }
  for (const s of list as { name?: unknown; enabled?: unknown; transport?: { url?: unknown }; auth_status?: unknown }[]) {
    if (!s || typeof s.name !== 'string' || !SAFE_NAME.test(s.name) || s.enabled === false) continue
    if (typeof s.transport?.url !== 'string' || !isTeamMcpUrl(s.transport.url, teamOrigin)) continue
    // "not_logged_in" / "NotLoggedIn": the steps say `codex mcp login`; a bearer token or OAuth: ready
    return /not.?logged/i.test(String(s.auth_status ?? '')) ? { state: 'signin', name: s.name } : { state: 'ready', name: s.name }
  }
  return { state: 'missing' }
}

/** Every server name the CLI lists (`claude mcp list` lines, `codex mcp list --json`): Set up never takes one of them
 * for this team (a server of the same name pointing elsewhere, another team's, would be replaced or refused). */
export function mcpNamesFrom(engine: 'claude-code' | 'codex', out: string): string[] {
  if (engine === 'codex') {
    try {
      const list = JSON.parse(out) as unknown
      return Array.isArray(list) ? list.map((s) => (s && typeof s === 'object' ? (s as { name?: unknown }).name : null)).filter((n): n is string => typeof n === 'string') : []
    } catch { return [] }
  }
  return out.split('\n').map((l) => /^(.+?): (.+) - (.+)$/.exec(l.trim())?.[1]).filter((n): n is string => !!n)
}

/** The name Set up gives this team's server: ours ("trina-ax"), or with the team's first host label when that name is
 * taken ("trina-ax-acme"); null when both are taken. */
export function setupServerName(origin: string, taken: readonly string[]): string | null {
  const have = new Set(taken.map((n) => n.toLowerCase()))
  if (!have.has(CONNECTOR_NAME)) return CONNECTOR_NAME
  let label = ''
  try { label = new URL(origin).hostname.split('.')[0]!.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30) } catch { label = '' }
  const alt = label ? `${CONNECTOR_NAME}-${label}` : ''
  return alt && SAFE_NAME.test(alt) && !have.has(alt) ? alt : null
}

/** an MCP server a test names directly (tests only: main.ts never sets it): its address and a bearer token */
export interface ExplicitMcp { url: string; token: string; configFile?: string }

export interface EngineArgs { args: string[]; env: Record<string, string> }

/** the built-in tools Claude Code keeps in the panel: web search only (the page's words are in the prompt: no files,
 * no shell, no edits, no fetching an address the page could pick) */
export const CLAUDE_PANEL_TOOLS = 'WebSearch'
/** Codex's own tools that act on this computer or another browser, off in the panel: shell commands (they read any
 * file even in the read-only sandbox), its own browser and computer use, the person's ChatGPT apps and plugins,
 * sub-agents */
export const CODEX_OFF = ['shell_tool', 'unified_exec', 'browser_use', 'browser_use_external', 'computer_use', 'apps', 'plugins', 'multi_agent']

/** The fixed argument list of one run. `server`: the <app> MCP name the CLI's own list gave (null: no browser tools);
 * `others`: the CLI's other MCP servers (Claude Code: denied, whatever the person's own allow rules say);
 * `explicit`: a test's server instead (a config file for Claude Code, -c for Codex with the token in the environment). */
export function engineArgs(engine: LocalEngineId, o: { resume?: string; server?: string | null; others?: string[]; explicit?: ExplicitMcp | null }): EngineArgs {
  const resume = o.resume && SessionId.safeParse(o.resume).success ? o.resume : undefined
  // Claude Code: only its normalized name reaches argv (in the tool prefix); Codex: the name itself is a -c key
  const usable = (n: string) => (engine === 'claude-code' ? SAFE_NAME.test(claudeToolPrefix(n).slice(5)) : SAFE_NAME.test(n))
  const server = o.explicit ? 'trina' : o.server && usable(o.server) ? o.server : null
  if (engine === 'claude-code') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'dontAsk', '--tools', CLAUDE_PANEL_TOOLS]
    args.push('--allowedTools', [...(server ? [claudeToolPrefix(server)] : []), 'WebSearch'].join(','))
    const deny = (o.others ?? []).filter((n) => /^[A-Za-z0-9_-]{1,200}$/.test(n) && (!server || `mcp__${n}` !== claudeToolPrefix(server))).map((n) => `mcp__${n}`)
    if (deny.length) args.push('--disallowedTools', deny.join(','))
    if (o.explicit?.configFile) args.push('--mcp-config', o.explicit.configFile, '--strict-mcp-config')
    if (resume) args.push('--resume', resume)
    return { args, env: {} }
  }
  const args = ['exec']
  if (resume) args.push('resume', resume)
  args.push('--json', '--skip-git-repo-check')
  // (`exec resume` takes no --sandbox or --color: the config keys work for both)
  args.push('-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"')
  for (const f of CODEX_OFF) args.push('-c', `features.${f}=false`)
  const env: Record<string, string> = {}
  if (o.explicit) {
    args.push('-c', `mcp_servers.trina.url=${JSON.stringify(o.explicit.url)}`, '-c', 'mcp_servers.trina.bearer_token_env_var="TRINA_MCP_TOKEN"')
    env.TRINA_MCP_TOKEN = o.explicit.token
  }
  // codex exec cancels an MCP tool call that would ask (nobody can answer here); the team's own page still asks for sites
  if (server) args.push('-c', `mcp_servers.${server}.default_tools_approval_mode="approve"`)
  args.push('-')
  return { args, env }
}

/** the CLI's name for this team's <app> MCP when the setup adds it (Settings › App connectors and the panel's older
 * steps gave the same) */
export const CONNECTOR_NAME = PRODUCT.artifactBase.toLowerCase()

/** a server name the setup may put in argv: the CLI's own list gave it (Claude Code also names its claude.ai
 * connectors with spaces), never an option and no control characters */
export const setupNameOk = (engine: LocalEngineId, name: string): boolean =>
  engine === 'codex' ? SAFE_NAME.test(name) : /^[^\u0000-\u001f\u007f-][^\u0000-\u001f\u007f]{0,99}$/.test(name)

/** The setup's fixed argument lists (`engine.setup`): add the team's server (only when the CLI does not list it), then
 * the CLI's own sign-in, which opens the browser. The address is the team's origin (checked by the request schema). */
export function setupArgs(engine: LocalEngineId, name: string, origin: string): { add: string[]; login: string[] } {
  const url = `${origin}/mcp`
  return engine === 'claude-code'
    ? { add: ['mcp', 'add', '--transport', 'http', '--scope', 'user', name, url], login: ['mcp', 'login', name] }
    : { add: ['mcp', 'add', name, '--url', url], login: ['mcp', 'login', name] }
}

/** `~/.codex/config.toml` with `default_tools_approval_mode = "approve"` in `[mcp_servers.<name>]` (without it `codex
 * exec` refuses the server's tools: "approval policy is never"). Only that one line is added, right under the table's
 * header, and only when the table has no such key; every other byte stays. No file: the table as `codex mcp add`
 * writes it, with the key. A server written some other way (dotted keys, an inline table): left alone (null), as is a
 * file that already has the key. */
export function codexApproveConfig(text: string | null, name: string, url: string): string | null {
  if (!SAFE_NAME.test(name)) return null
  const KEY = 'default_tools_approval_mode = "approve"'
  const table = (nl: string) => `[mcp_servers.${name}]${nl}url = ${JSON.stringify(url)}${nl}${KEY}${nl}`
  if (text === null) return table('\n')
  const esc = name // [A-Za-z0-9_-] only: nothing to escape
  const header = new RegExp(`^[ \\t]*\\[[ \\t]*mcp_servers[ \\t]*\\.[ \\t]*(?:${esc}|"${esc}"|'${esc}')[ \\t]*\\][ \\t]*(?:#.*)?$`)
  const lines = text.split(/(?<=\n)/)
  const at = lines.findIndex((l) => header.test(l.replace(/\r?\n$/, '')))
  const nl = /\r\n/.test(text) ? '\r\n' : '\n'
  if (at < 0) {
    // the server some other way: not ours to rewrite
    if (new RegExp(`mcp_servers[ \\t]*\\.[ \\t]*["']?${esc}["']?[ \\t]*[.=\\]]`).test(text) || /^[ \t]*(?:\[[ \t]*mcp_servers[ \t]*\]|mcp_servers[ \t]*=)/m.test(text)) return null
    return `${text}${text && !text.endsWith('\n') ? nl : ''}${text.trim() ? nl : ''}${table(nl)}`
  }
  // the table ends at the next table header ([x] or [[x]]), not at a line of a multi-line array that starts with "["
  for (let i = at + 1; i < lines.length && !/^[ \t]*\[\[?[ \t]*[A-Za-z0-9_"'-][^\]]*\]\]?[ \t]*(?:#.*)?\r?\n?$/.test(lines[i]!); i++) {
    if (/^[ \t]*["']?default_tools_approval_mode["']?[ \t]*=/.test(lines[i]!)) return null
  }
  const head = lines[at]!
  const out = [...lines]
  out[at] = head.endsWith('\n') ? `${head}${KEY}${nl}` : `${head}${nl}${KEY}${nl}`
  return out.join('')
}

/** a tool's name for the panel's step line: `mcp__trina__navigate` -> "navigate" */
export function stepLabel(name: string): string {
  const n = name.startsWith('mcp__') ? name.split('__').slice(2).join('__') || name : name
  return n.replace(/_/g, ' ').slice(0, 120)
}

/** Trina's approval links in a tool's answer: only `<the MCP server's origin>/browser-ask/<id>` */
export function approvalLinks(text: string, mcpOrigin: string | null): string[] {
  if (!mcpOrigin) return []
  const out = new Set<string>()
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>)\]]+\/browser-ask\/[A-Za-z0-9_-]{6,80}/g)) {
    try {
      const u = new URL(m[0])
      if (u.origin === mcpOrigin && /^\/browser-ask\/[A-Za-z0-9_-]{6,80}$/.test(u.pathname)) out.add(`${u.origin}${u.pathname}`)
    } catch { /* not an address */ }
  }
  return [...out]
}

type Out = LocalEngineEvent
const textOf = (v: unknown): string => {
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' && typeof (x as { text?: unknown }).text === 'string' ? (x as { text: string }).text : typeof x === 'string' ? x : '')).join('\n')
  try { return JSON.stringify(v ?? '') } catch { return '' }
}

/** Reads one CLI's JSON lines into the panel's events. One per run. */
export class EngineReader {
  sessionId: string | undefined
  /** the CLI said the turn ended (Claude Code's `result`, Codex's turn.completed / turn.failed) */
  ended: { ok: boolean; detail?: string } | null = null
  private sawDelta = false
  private wroteText = false
  private steps = new Map<string, string>()
  private asked = new Set<string>()
  /** `server`: the <app> MCP name (approval links are read only from its tools' answers) */
  constructor(private engine: LocalEngineId, private runId: string, private mcpOrigin: string | null, private server: string | null = null) {}
  private ours(tool: string): boolean {
    if (!this.server) return false
    return this.engine === 'claude-code' ? tool.startsWith(`${claudeToolPrefix(this.server)}__`) : tool === this.server
  }

  line(raw: string): Out[] {
    let j: Record<string, unknown>
    try { j = JSON.parse(raw) as Record<string, unknown> } catch { return [] }
    if (!j || typeof j !== 'object') return []
    return this.engine === 'claude-code' ? this.claude(j) : this.codex(j)
  }

  private text(t: string): Out[] {
    if (!t) return []
    this.wroteText = true
    return [{ type: 'engine.text', runId: this.runId, text: t }]
  }
  private step(id: string, label: string, status: 'running' | 'ok' | 'error'): Out[] {
    if (status === 'running' && this.steps.has(id)) return []
    this.steps.set(id, label)
    return [{ type: 'engine.step', runId: this.runId, step: { id: id.slice(0, 100), label: stepLabel(label), status } }]
  }
  private asks(text: string): Out[] {
    const out: Out[] = []
    for (const url of approvalLinks(text, this.mcpOrigin)) if (!this.asked.has(url)) { this.asked.add(url); out.push({ type: 'engine.ask', runId: this.runId, url }) }
    return out
  }

  private claude(j: Record<string, unknown>): Out[] {
    const sid = j.session_id
    if (typeof sid === 'string' && SessionId.safeParse(sid).success) this.sessionId = sid
    if (j.type === 'stream_event') {
      const e = j.event as { type?: string; delta?: { type?: string; text?: string }; content_block?: { type?: string; id?: string; name?: string } } | undefined
      if (e?.type === 'content_block_start' && e.content_block?.type === 'text' && this.wroteText) return this.text('\n\n')
      if (e?.type === 'content_block_start' && e.content_block?.type === 'tool_use' && e.content_block.id) return this.step(e.content_block.id, e.content_block.name ?? 'tool', 'running')
      if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && typeof e.delta.text === 'string') { this.sawDelta = true; return this.text(e.delta.text) }
      return []
    }
    if (j.type === 'assistant') {
      const content = ((j.message as { content?: unknown })?.content ?? []) as { type?: string; text?: string; id?: string; name?: string }[]
      const out: Out[] = []
      for (const b of Array.isArray(content) ? content : []) {
        if (b?.type === 'tool_use' && b.id) out.push(...this.step(b.id, b.name ?? 'tool', 'running'))
        // without partial messages (an older CLI) the whole text comes here
        if (b?.type === 'text' && typeof b.text === 'string' && !this.sawDelta) out.push(...this.text((this.wroteText ? '\n\n' : '') + b.text))
      }
      return out
    }
    if (j.type === 'user') {
      const content = ((j.message as { content?: unknown })?.content ?? []) as { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }[]
      const out: Out[] = []
      for (const b of Array.isArray(content) ? content : []) {
        if (b?.type !== 'tool_result' || !b.tool_use_id) continue
        if (this.ours(this.steps.get(b.tool_use_id) ?? '')) out.push(...this.asks(textOf(b.content)))
        out.push(...this.step(b.tool_use_id, this.steps.get(b.tool_use_id) ?? 'tool', b.is_error ? 'error' : 'ok'))
      }
      return out
    }
    if (j.type === 'result') {
      const ok = j.subtype === 'success' && j.is_error !== true
      const result = typeof j.result === 'string' ? j.result : ''
      this.ended = ok ? { ok } : { ok, detail: (result || String(j.subtype ?? 'error')).slice(0, 500) }
      // an answer with no streamed text at all (a CLI that sent only its result)
      return ok && !this.wroteText && result ? this.text(result) : []
    }
    return []
  }

  private codex(j: Record<string, unknown>): Out[] {
    if (j.type === 'thread.started' && typeof j.thread_id === 'string' && SessionId.safeParse(j.thread_id).success) { this.sessionId = j.thread_id; return [] }
    if (j.type === 'turn.completed') { this.ended = { ok: true }; return [] }
    if (j.type === 'turn.failed' || j.type === 'error') {
      const msg = (j.error as { message?: unknown } | undefined)?.message ?? j.message
      this.ended = { ok: false, detail: String(msg ?? 'error').slice(0, 500) }
      return []
    }
    const item = j.item as { id?: string; type?: string; text?: string; status?: string; server?: string; tool?: string; command?: string; query?: string; result?: unknown; error?: unknown } | undefined
    if (!item || typeof item.id !== 'string') return []
    const done = j.type === 'item.completed'
    if (item.type === 'agent_message') return done && typeof item.text === 'string' ? this.text((this.wroteText ? '\n\n' : '') + item.text) : []
    const label = item.type === 'mcp_tool_call' ? String(item.tool ?? 'tool') : item.type === 'command_execution' ? 'command' : item.type === 'web_search' ? 'web search' : null
    if (!label) return []
    if (!done) return this.step(item.id, label, 'running')
    const failed = item.status === 'failed' || !!item.error
    const asks = item.type === 'mcp_tool_call' && this.ours(String(item.server ?? '')) ? this.asks(textOf(item.result) + textOf(item.error)) : []
    return [...asks, ...this.step(item.id, label, failed ? 'error' : 'ok')]
  }
}
