// The local MCP server (stdio, JSON-RPC 2.0) one AI session runs (Claude Code, Codex, Claude; docs/decisions/
// 20261201-chrome-standalone-local-mcp.md). It reaches the extension of each connected browser profile through that
// profile's helper socket (peers.ts) and sends the team mode's browser frames. This session is one run of its own
// (`mcp:local:<random>`): its own background window and tab group in each profile it uses, titled after the app. Agents
// working at once over this one connection (Claude Code's sub-agents, the Claude app's chats: the client sends no agent
// id) each pass a `task` of their own, and each task is a run of its own, with its own window, tabs, turn, idle end and
// stop (docs/decisions/20261223-chrome-runs-per-task.md). It decides nothing about sites: the extension asks the person
// and the call waits.
import { uuidv7 } from '../../../shared/src/ids'
import { CHROME_LOCAL_CALL_MS, CHROME_LOCAL_FILES_PROTOCOL, CHROME_LOCAL_MIN_PROTOCOL, CHROME_LOCAL_PROTOCOL, LOCAL_RUN_PREFIX, protocolsMeet, type LocalProfile } from '../../../shared/src/chrome-local'
import { browserDataDirs, browserRunning, chromeStoreUrl, listProfiles, type BrowserId, type ChromeEnv } from '../../../desktop/src/common/chrome-profiles'
import { historyRange, historyText } from '../../../server/src/chrome/history'
import type { BrowserResult, ChromeHistoryResult } from '../../../shared/src/api'
import { checklistText, ConnectAll, opener, profileKey } from './connect-all'
import { connectPeer, endpoints, liveProfiles, type Peer } from './peers'
import { randomHex, type Paths } from './paths'
import { BROWSER_TOOL_NAMES, CONNECT_ALL, CONNECT_PROFILE, EXT, FILE_UPLOAD, HISTORY_TOOL, INSTRUCTIONS, LIST_PROFILES, TOOLS } from './tools'
import { fileFrames, readUploadFiles } from './upload'
import { OFF_TEXT, VERSION } from './host'
import { staleNote, type StaleCheck } from './stale'

type Json = Record<string, unknown>
type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
export interface ToolOut { content: Content[]; isError?: boolean }

export interface McpDeps {
  paths: Paths
  env: ChromeEnv
  ids: string[]
  now?: () => number
  /** how long a call may take (the extension waits up to 3 minutes for the person's answer to a site) */
  callMs?: number
  /** how long to wait for a profile after opening Chrome */
  chromeWaitMs?: number
  /** how long connect tools wait before answering with the checklist */
  connectWaitMs?: number
  open?: (browser: BrowserId, dir: string, url: string) => Promise<boolean>
  /** this process's program file is looked at for a newer version installed over it (stale.ts); only when it runs from
   * its install folder */
  stale?: StaleCheck
}

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05']
/** how often a running session looks for profiles turned on since (a new one's helper sees this app within it) */
export const WATCH_MS = 5000
export const STOPPED_TEXT = 'The user stopped the AI in their browser. Do not retry; ask the user what to do next.'
/** a session's run is finished after a minute without a call (its window may go to another task) and closed after two */
export const RUN_IDLE = { ms: 60_000, closeMs: 120_000 }
/** how long a call waits for a helper still finding which profile it is (the helper itself looks for 10 s, host.ts) */
export const NAME_WAIT_MS = 10_000
/** tasks one session has live at once (each a run: its own window in each profile it uses) */
export const TASKS_MAX = 16
/** task names a session remembers (a task that comes back after its window closed keeps its run id; tiny entries) */
export const TASK_NAMES_MAX = 256
/** a task's name, as the AI gives it */
export const TASK_MAX_CHARS = 40

/** One run of this session: the session's own (no task), or one task of it. `turnId`: one turn for the whole run, as
 * the team MCP has (server remote-mcp/browser.ts `sess.turn`): the extension compares an action's page with the last
 * outline of the same turn (outline.ts: only what changed) and remembers the run's last tab by it. A new turn per call
 * meant every action returned the whole outline (benchmark 2026-12-06: 0 change lists in 291 results). */
interface Work {
  runId: string
  turnId: string
  chatId: string
  /** the task's name (null: the session's own run) */
  task: string | null
  /** the profiles it used (its run.end goes there) */
  used: Set<string>
  idle: ReturnType<typeof setTimeout> | null
  idleClose: ReturnType<typeof setTimeout> | null
  /** the person pressed Stop for it: its next call says so */
  stopped: boolean
  /** its calls running now: no idle end while one runs (a call waiting for the person's answer to a site may take
   * minutes; an end sent meanwhile freed the run in the helper while its window stayed) */
  running: number
}
/** a run with a window or a call running, or one whose idle end is still to come */
const isLive = (w: Work) => w.used.size > 0 || w.idle !== null || w.running > 0
const newWork = (task: string | null): Work => ({ runId: `${LOCAL_RUN_PREFIX}${randomHex(8)}`, turnId: uuidv7(), chatId: uuidv7(), task, used: new Set(), idle: null, idleClose: null, stopped: false, running: 0 })

/** The task a call names: its name (whitespace folded, at most TASK_MAX_CHARS), null for none, or what is wrong. */
export function taskOf(v: unknown): { task: string | null } | { error: string } {
  if (v === undefined || v === null) return { task: null }
  if (typeof v !== 'string') return { error: '`task` must be a short text (the name of your own task).' }
  // control, format (zero-width, bidi overrides such as U+202E) and line/paragraph separators go: the name is shown as
  // the tab group's title
  const t = Array.from(v.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim()).slice(0, TASK_MAX_CHARS).join('')
  return { task: t || null }
}

const text = (t: string, isError = false): ToolOut => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) })

/** the name the person knows the app by */
export function clientName(info: unknown): string {
  const n = String((info as Json | undefined)?.name ?? '').toLowerCase()
  if (n.includes('claude-code') || n === 'claude code') return 'Claude Code'
  if (n.includes('codex')) return 'Codex'
  if (n.includes('claude')) return 'Claude'
  if (n.includes('cursor')) return 'Cursor'
  const raw = String((info as Json | undefined)?.name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return raw.slice(0, 40) || 'AI app'
}

/** the words a profile is known by: the person's name for it, the browser's, the account */
const namesOf = (p: { name: string; email?: string; chromeName?: string }) => [p.name, p.chromeName, p.email].filter((x): x is string => !!x).map((x) => x.toLowerCase())
/** words of a request that say nothing about which profile ("업무 프로필" is "업무"; "my work Chrome" is "work") */
const FILLER = /^(the|my|a|in|on|profile|profiles|browser|chrome|edge|brave|프로필|크롬|브라우저|내|제|의|에서|으로|로)$/
const words = (s: string) => s.toLowerCase().split(/[\s()[\]{},.;:'"`!?/@_-]+/).filter((x) => x && !FILLER.test(x))

/** a profile the person named: its key, name, the browser's own name or account exactly; else the one profile whose
 * names hold every telling word the person used (the name "Work", the account "ann@acme.com": "work profile",
 * "acme", "업무 프로필" for "업무") */
export function matchProfile<T extends { key: string; name: string; email?: string; chromeName?: string }>(list: T[], want: string): T | null {
  const w = want.trim().toLowerCase()
  if (!w) return null
  const exact = list.find((p) => p.key.toLowerCase() === w) ?? list.find((p) => namesOf(p).includes(w))
  if (exact) return exact
  const has = (p: T, x: string) => namesOf(p).some((n) => n.includes(x))
  const one = (f: (p: T) => boolean) => { const m = list.filter(f); return m.length === 1 ? m[0]! : null }
  const ws = words(w)
  return one((p) => has(p, w)) ?? (ws.length ? one((p) => ws.every((x) => has(p, x))) : null)
}

const described = (p: { name: string; email?: string; chromeName?: string }) =>
  `"${p.name}"${p.email && p.email !== p.name ? ` (${p.email})` : ''}${p.chromeName && p.chromeName !== p.name ? ` [browser name "${p.chromeName}"]` : ''}`

/** Why this profile cannot take files of this computer now (null: it can). Pure (tests). */
export function uploadBlocked(h: { protocol: number; extProtocol?: number; extVersion?: string }): string | null {
  if (!(h.protocol >= CHROME_LOCAL_FILES_PROTOCOL)) return `The ${EXT} helper serving this browser profile is an older copy that cannot attach files (it was started before ${EXT} was updated on this computer). Nothing was attached. Ask the user to quit and reopen that browser, then try again.`
  if (!((h.extProtocol ?? 0) >= CHROME_LOCAL_FILES_PROTOCOL)) return `The ${EXT} extension in this browser profile${h.extVersion ? ` (version ${h.extVersion})` : ''} is too old to attach files from this computer. Nothing was attached. Ask the user to update it (the browser updates it by itself within a few hours; to do it now: open chrome://extensions, turn on Developer mode and press Update), then try again.`
  return null
}

export class LocalMcp {
  private peers = new Map<string, Peer>()
  private name = 'AI app'
  /** the session's own run (calls without a task) */
  private main = newWork(null)
  /** its tasks' runs, by the task's name in lower case */
  private tasks = new Map<string, Work>()
  private last: string | null = null
  private pending = new Map<string, { resolve: (r: BrowserResult) => void; peer: Peer }>()
  private histories = new Map<string, (r: ChromeHistoryResult) => void>()
  /** helpers whose person pressed Disconnect for this app: not joined again by this session */
  private refused = new Set<string>()

  constructor(private d: McpDeps) {}
  private now() { return (this.d.now ?? Date.now)() }

  /** one JSON-RPC message in; its answer (null for a notification) */
  async handle(msg: Json): Promise<Json | null> {
    const id = msg.id
    const method = String(msg.method ?? '')
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result })
    if (id === undefined || id === null) return null
    switch (method) {
      case 'initialize': {
        const p = (msg.params ?? {}) as Json
        this.name = clientName(p.clientInfo)
        // from now on, profiles turned on later join this app by themselves
        this.watch()
        const asked = String(p.protocolVersion ?? '')
        return reply({ protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0], capabilities: { tools: {} }, serverInfo: { name: 'trina-chrome', version: VERSION }, instructions: INSTRUCTIONS })
      }
      case 'ping':
        return reply({})
      case 'tools/list':
        return reply({ tools: TOOLS })
      case 'tools/call': {
        const p = (msg.params ?? {}) as Json
        // beside the call, never delaying it
        const newer = this.d.stale?.check().catch(() => null)
        const out = await this.call(String(p.name ?? ''), (p.arguments ?? {}) as Json).catch((e) => text(`Error: ${String((e as Error)?.message ?? e)}`, true))
        const installed = newer ? await newer : null
        if (installed && this.d.stale) out.content.push({ type: 'text', text: staleNote(installed, this.d.stale.version, this.name) })
        return reply(out)
      }
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${method}` } }
    }
  }

  async call(name: string, args: Json): Promise<ToolOut> {
    if (name === LIST_PROFILES) return this.list()
    if (name === CONNECT_PROFILE) return this.connect(String(args.profile ?? ''))
    if (name === CONNECT_ALL) return this.connectAll(Array.isArray(args.skip) ? args.skip.map(String) : [])
    if (name === HISTORY_TOOL) return this.history(args)
    if (!BROWSER_TOOL_NAMES.has(name)) return text(`Unknown tool ${name}.`, true)
    const { profile: want, task: named, ...rest } = args
    const t = taskOf(named)
    if ('error' in t) return text(t.error, true)
    const work = this.workOf(t.task)
    if (!work) return text(`This session already has ${TASKS_MAX} tasks working in the browser at once. Use the name of one of them again as \`task\`, or wait a couple of minutes for a quiet one to close.`, true)
    const peer = await this.pick(typeof want === 'string' ? want : '')
    if ('error' in peer) return text(peer.error, true)
    if (name === FILE_UPLOAD) return this.upload(peer.peer, rest, work)
    return this.browser(peer.peer, name, rest, work)
  }

  /** every run of this session: its own and its tasks' */
  private works(): Work[] { return [this.main, ...this.tasks.values()] }

  /** The run of a task (made on its first call; null when the session has TASKS_MAX already), or the session's own. */
  private workOf(task: string | null): Work | null {
    if (task === null) return this.main
    const key = task.toLowerCase()
    const had = this.tasks.get(key)
    // a task that comes back after its window closed keeps its run id (the helper freed it when it closed)
    if (had) {
      if (!isLive(had) && [...this.tasks.values()].filter(isLive).length >= TASKS_MAX) return null
      return had
    }
    if ([...this.tasks.values()].filter(isLive).length >= TASKS_MAX) return null
    // past TASK_NAMES_MAX names, the one that ended longest ago is forgotten (a live one never)
    if (this.tasks.size >= TASK_NAMES_MAX) {
      const gone = [...this.tasks.entries()].find(([, w]) => !isLive(w))
      if (gone) this.tasks.delete(gone[0])
    }
    const w = newWork(task)
    this.tasks.set(key, w)
    return w
  }

  /** file_upload of files of this computer (docs/decisions/20261209-chrome-local-file-upload.md): read here (as the AI
   * app may), sent to the profile's extension in pieces, then the call names them by ticket. Both the helper serving
   * the profile and its extension must speak CHROME_LOCAL_FILES_PROTOCOL: an older one is named, nothing is sent. */
  async upload(peer: Peer, args: Json, work: Work = this.main): Promise<ToolOut> {
    const why = uploadBlocked(peer.hello)
    if (why) return text(why, true)
    const { paths, ...rest } = args
    const r = await readUploadFiles(paths)
    if ('error' in r) return text(r.error, true)
    for (const f of r.files) for (const piece of fileFrames(f)) peer.send(piece)
    return this.browser(peer, FILE_UPLOAD, { ...rest, files: r.files.map((f) => ({ ticket: f.ticket, name: f.name, size: f.size, sha256: f.sha256 })) }, work)
  }

  // ---------------------------------------------------------------- profiles

  /** The helpers answering now, by profile key (new ones joined, closed ones dropped) */
  private refreshing: Promise<Map<string, Peer>> | null = null
  /** one look at a time (the watcher and a call may ask together: never two lines to one helper) */
  refresh(): Promise<Map<string, Peer>> {
    if (!this.refreshing) this.refreshing = this.refreshNow().finally(() => { this.refreshing = null })
    return this.refreshing
  }

  private async refreshNow(): Promise<Map<string, Peer>> {
    const known = new Set([...this.peers.values()].map((p) => p.path))
    for (const [k, p] of this.peers) if (p.closed) { this.peers.delete(k); this.unnamedSince.delete(p.path) }
    for (const ep of endpoints(this.d.paths.run)) {
      const file = ep.id
      if (known.has(file) || this.refused.has(file)) continue
      const p = await connectPeer(ep)
      if (!p) continue
      if (!protocolsMeet(p.hello, { protocol: CHROME_LOCAL_PROTOCOL, minProtocol: CHROME_LOCAL_MIN_PROTOCOL })) { p.close(); continue }
      const key = p.hello.profile?.key ?? `unknown/${file}`
      const old = this.peers.get(key)
      if (old && !old.closed) { p.close(); continue }
      this.peers.set(key, p)
      // the wait for its name counts from here (pendingNames)
      if (!p.hello.profile) this.unnamedSince.set(p.path, this.now())
      p.send({ type: 'client', name: this.name })
      p.onLine((m) => this.fromPeer(p, m))
      p.onClose(() => {
        for (const [cid, w] of this.pending) if (w.peer === p) { this.pending.delete(cid); w.resolve({ callId: cid, ok: false, content: [{ type: 'text', text: 'The browser profile closed (Chrome quit, or the extension restarted) before the call finished. Try again.' }] }) }
      })
    }
    return this.peers
  }

  private fromPeer(p: Peer, m: Json) {
    if (m.type === 'browser.result') {
      const r = m.result as BrowserResult
      const w = this.pending.get(r?.callId)
      if (w) { this.pending.delete(r.callId); w.resolve(r) }
    } else if (m.type === 'history.result') {
      const f = this.histories.get(String(m.id))
      if (f) { this.histories.delete(String(m.id)); f(m as unknown as ChromeHistoryResult) }
    } else if (m.type === 'run.stopped' && m.closed !== true) { const w = this.works().find((x) => x.runId === m.runId); if (w) w.stopped = true }
    else if (m.type === 'disconnected') this.refused.add(p.path)
    // the person renamed that profile in the extension
    // the person renamed that profile, or the helper found which profile it is only after this app joined
    else if (m.type === 'profile' && m.profile && typeof m.profile === 'object' && typeof (m.profile as LocalProfile).key === 'string' && typeof (m.profile as LocalProfile).name === 'string') {
      p.hello.profile = { ...(p.hello.profile ?? {}), ...(m.profile as LocalProfile) }
      // kept under its profile's key (a call names it by that)
      const key = p.hello.profile.key
      const was = [...this.peers.entries()].find(([, x]) => x === p)?.[0]
      if (was && was !== key) {
        this.peers.delete(was)
        // a second line to the same profile (two refreshes at once): one is enough
        if (this.peers.has(key)) { p.close(); return }
        this.peers.set(key, p)
        if (this.last === was) this.last = key
        for (const w of this.works()) if (w.used.delete(was)) w.used.add(key)
      }
    }
  }

  private watcher: ReturnType<typeof setInterval> | null = null
  /** A profile turned on while this AI app runs joins it by itself (no restart; the popup then shows the app as
   * connected): the run folder is looked at every WATCH_MS */
  watch(ms = WATCH_MS) {
    if (this.watcher) return
    this.watcher = setInterval(() => { void this.refresh().catch(() => {}) }, ms)
    this.watcher.unref?.()
  }

  /** the profiles behind these helpers, by name: one not named yet (the helper is still finding which profile it is, a
   * few seconds) is left out rather than shown as a file path */
  private profilesOf(peers: Map<string, Peer>): LocalProfile[] {
    return [...peers.values()].map((p) => p.hello.profile).filter((p): p is LocalProfile => !!p)
  }
  /** the helpers a call may go to: named, and not turned off by their person */
  private usable(peers: Map<string, Peer>): Map<string, Peer> {
    return new Map([...peers.entries()].filter(([, p]) => p.hello.profile && !p.hello.profile.off))
  }

  /** helpers seen without a profile: since when (by their run-folder entry) */
  private unnamedSince = new Map<string, number>()
  /** helpers that stayed unnamed past NAME_WAIT_MS: no call waits for them again (Windows QA 2026-12-09: a second helper
   * that never learned its profile made every call wait 10 s) */
  private givenUp = new Set<string>()

  /** the helpers still being named (a few seconds after they start); one unnamed past NAME_WAIT_MS is given up */
  pendingNames(all: Map<string, Peer>): Peer[] {
    const now = this.now()
    const out: Peer[] = []
    for (const p of all.values()) {
      if (p.hello.profile || this.givenUp.has(p.path)) continue
      const since = this.unnamedSince.get(p.path) ?? now
      this.unnamedSince.set(p.path, since)
      if (now - since >= NAME_WAIT_MS) { this.givenUp.add(p.path); continue }
      out.push(p)
    }
    return out
  }

  /** a helper can answer this call now: the profile asked for (on or off) is named, or, none asked for, one is usable */
  private answered(want: string, all: Map<string, Peer>): boolean {
    return want ? !!matchProfile(this.profilesOf(all), want) : this.usable(all).size > 0
  }

  /** The profile a call goes to: the one named, else this session's last, else the only one. A helper that answers it
   * now is taken at once; only when none does, a little wait for one still being named, or for any (an extension
   * restarting); then Chrome is opened when it is not running. */
  async pick(want: string): Promise<{ peer: Peer } | { error: string }> {
    let all = await this.refresh()
    // no helper at all (an extension restarting), or one still being named that may be the one: a little while. A
    // helper given up on is waited for no more
    const waiting = () => !this.answered(want, all) && (all.size === 0 || this.pendingNames(all).length > 0)
    // helpers given up on count as none here (Chrome may be closed with one left over)
    const live = () => [...all.values()].filter((p) => !this.givenUp.has(p.path)).length
    if (waiting()) {
      const end = this.now() + NAME_WAIT_MS
      while (waiting() && this.now() < end) { await new Promise((r) => setTimeout(r, 500)); all = await this.refresh() }
    }
    let peers = this.usable(all)
    if (!peers.size && !live()) {
      const opened = await this.openChromeIfClosed()
      if (opened) {
        const end = this.now() + (this.d.chromeWaitMs ?? 20_000)
        while (!peers.size && this.now() < end) { await new Promise((r) => setTimeout(r, 500)); peers = this.usable(await this.refresh()) }
      }
    }
    const offList = this.profilesOf(all).filter((p) => p.off)
    if (want) { const o = matchProfile(offList, want); if (o) return { error: `${described(o)}: ${OFF_TEXT}` } }
    if (!peers.size) return { error: offList.length ? `${offList.map(described).join(', ')}: ${OFF_TEXT}` : this.noProfileText() }
    const list = this.profilesOf(peers)
    const byKey = (k: string) => [...peers.entries()].find(([key]) => key === k)?.[1]
    if (want) {
      const m = matchProfile(list, want)
      if (m) return { peer: byKey(m.key)! }
      const other = matchProfile(listProfiles(this.d.env, this.d.ids).map((p) => ({ ...p, key: profileKey(p.browser, p.dir) })), want)
      if (other) return { error: `The browser profile ${described(other)} is not connected yet. Call ${CONNECT_PROFILE} with it, then try again.` }
      return { error: `No browser profile named "${want}". Connected: ${list.map(described).join(', ')}.` }
    }
    if (this.last && peers.has(this.last)) return { peer: peers.get(this.last)! }
    if (peers.size === 1) return { peer: [...peers.values()][0]! }
    return { error: `Several browser profiles are connected: ${list.map(described).join(', ')}. Pass \`profile\` with the one the user means (ask them if it is not clear).` }
  }

  private noProfileText(): string {
    const all = listProfiles(this.d.env, this.d.ids)
    if (!all.length) return `No Chrome, Edge or Brave profile was found on this computer. Ask the user to install Chrome and the ${EXT} extension (${chromeStoreUrl('chrome')}).`
    if (!all.some((p) => p.installed)) return `The ${EXT} extension is not installed in any browser profile. Ask the user to add it (${chromeStoreUrl('chrome')}), or call ${CONNECT_ALL}.`
    if (!this.anyBrowserRunning()) return 'Chrome is not open. Ask the user to open Chrome, then try again.'
    return `No browser profile is connected. Call ${CONNECT_ALL} (or ${CONNECT_PROFILE}), or ask the user to click the ${EXT} icon and press "Use with Claude Code or Codex".`
  }

  private anyBrowserRunning(): boolean {
    const { dirs } = browserDataDirs(this.d.env)
    return Object.values(dirs).some((d) => d && browserRunning(d))
  }

  /** Chrome closed: open the profile that has the extension (the first one) so its helper comes up */
  private async openChromeIfClosed(): Promise<boolean> {
    if (this.anyBrowserRunning()) return false
    const p = listProfiles(this.d.env, this.d.ids).find((x) => x.installed)
    if (!p) return false
    return (this.d.open ?? opener(this.d.env))(p.browser, p.dir, `chrome-extension://${p.id}/pair.html#local`)
  }

  async list(): Promise<ToolOut> {
    const peers = await this.refresh()
    const live = new Map(this.profilesOf(peers).map((p) => [p.key, p]))
    const lines: string[] = []
    for (const p of live.values()) lines.push(`- ${described(p)} · ${p.browser} · id ${p.key} · ${p.off ? 'turned off by the user (ask them to click the Trina AX extension icon in that profile and press "Turn on in this profile")' : 'connected'}`)
    for (const p of listProfiles(this.d.env, this.d.ids)) {
      const key = profileKey(p.browser, p.dir)
      if (live.has(key)) continue
      lines.push(`- ${described({ name: p.name || p.email || p.dir, email: p.email })} · ${p.browser} · id ${key} · not connected (${p.installed ? `extension installed: it connects when this profile is open; call ${CONNECT_PROFILE} to open it` : `extension not installed: call ${CONNECT_PROFILE} to open its store page`})`)
    }
    if (!lines.length) return text(this.noProfileText())
    return text(`The user's browser profiles on this computer:\n${lines.join('\n')}${[...live.values()].some((p) => !p.off) ? '' : `\nNone is connected: call ${CONNECT_ALL}.`}`)
  }

  private connectDeps() {
    return { env: this.d.env, ids: this.d.ids, live: () => liveProfiles(this.d.paths.run), ...(this.d.open ? { open: this.d.open } : {}) }
  }

  async connect(want: string): Promise<ToolOut> {
    const all = listProfiles(this.d.env, this.d.ids).map((p) => ({ ...p, key: profileKey(p.browser, p.dir), name: p.name || p.email || p.dir }))
    const m = matchProfile(all, want)
    if (!m) return text(`No browser profile named "${want}" on this computer. Call ${LIST_PROFILES} to see them.`, true)
    const job = new ConnectAll(this.connectDeps(), { skip: all.filter((p) => p.key !== m.key).map((p) => p.key), stores: true })
    const rows = (await job.run(this.d.connectWaitMs ?? 50_000)).filter((r) => r.key === m.key)
    return text(checklistText(rows))
  }

  async connectAll(skipWords: string[]): Promise<ToolOut> {
    const all = listProfiles(this.d.env, this.d.ids).map((p) => ({ ...p, key: profileKey(p.browser, p.dir), name: p.name || p.email || p.dir }))
    const skip = skipWords.map((w) => matchProfile(all, w)?.key).filter((k): k is string => !!k)
    const job = new ConnectAll(this.connectDeps(), { skip, stores: true })
    const rows = await job.run(this.d.connectWaitMs ?? 50_000)
    return text(`${checklistText(rows)}\nProfiles that need the extension connect by themselves once the user presses Add to Chrome there.`)
  }

  // ---------------------------------------------------------------- calls

  /** a call of the run starts: no idle end while it (or another of the run's calls) runs */
  private callStarts(w: Work, key: string) {
    w.used.add(key)
    w.running++
    if (w.idle) clearTimeout(w.idle)
    if (w.idleClose) clearTimeout(w.idleClose)
    w.idle = w.idleClose = null
  }

  /** a call of the run returned: once none runs, its idle end counts from now (each run on its own: a task that goes
   * quiet ends, the others not) */
  private callEnds(w: Work) {
    w.running = Math.max(0, w.running - 1)
    if (w.running > 0) return
    w.idle = setTimeout(() => this.endWork(w, false), RUN_IDLE.ms)
    w.idleClose = setTimeout(() => this.endWork(w, true), RUN_IDLE.closeMs)
  }

  /** a run of this session ends in every profile it used (close: its window closes) */
  private endWork(w: Work, close: boolean) {
    for (const k of w.used) this.peers.get(k)?.send({ type: 'run.end', runId: w.runId, close })
    if (close) {
      w.used.clear()
      if (w.idle) clearTimeout(w.idle)
      if (w.idleClose) clearTimeout(w.idleClose)
      w.idle = w.idleClose = null
    }
  }

  /** every run of this session ends in every profile it used (close: their windows close) */
  endRun(close: boolean) {
    for (const w of this.works()) this.endWork(w, close)
  }

  async browser(peer: Peer, tool: string, args: Json, work: Work = this.main): Promise<ToolOut> {
    if (work.stopped) { work.stopped = false; return text(STOPPED_TEXT, true) }
    const key = peer.hello.profile?.key ?? peer.path
    this.last = key
    this.callStarts(work, key)
    const callId = `c${randomHex(10)}`
    const ms = this.d.callMs ?? CHROME_LOCAL_CALL_MS
    const result = await new Promise<BrowserResult>((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(callId); peer.send({ type: 'browser.cancel', callId }); resolve({ callId, ok: false, content: [{ type: 'text', text: 'The browser call took too long and was stopped.' }] }) }, ms + 5000)
      this.pending.set(callId, { resolve: (r) => { clearTimeout(timer); resolve(r) }, peer })
      // a task's window and tab group say the app and the task ("Claude Code · flights")
      peer.send({ type: 'browser.call', call: { callId, turnId: work.turnId, chatId: work.chatId, tool, args, deadline: this.now() + ms, run: { id: work.runId, title: work.task ? `${this.name} · ${work.task}` : this.name } } })
    })
    this.callEnds(work)
    if (result.stopped) return text(STOPPED_TEXT, true)
    const content: Content[] = result.content.map((c) => (c.type === 'image' ? { type: 'image', data: c.data, mimeType: c.mime } : { type: 'text', text: c.text }))
    return { content: content.length ? content : [{ type: 'text', text: result.error ?? (result.ok ? 'Done.' : 'It did not work.') }], ...(result.ok ? {} : { isError: true }) }
  }

  async history(args: Json): Promise<ToolOut> {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const now = this.now()
    const range = historyRange({ when: args.when as never, from: args.from as string | undefined, to: args.to as string | undefined }, tz, now)
    if ('error' in range) return text(range.error, true)
    const peers = this.usable(await this.refresh())
    if (!peers.size) return text(this.noProfileText(), true)
    let targets = [...peers.entries()]
    if (typeof args.profile === 'string' && args.profile) {
      const m = matchProfile(this.profilesOf(peers), args.profile)
      if (!m) return text(`No connected browser profile named "${args.profile}".`, true)
      targets = targets.filter(([k]) => k === m.key)
    }
    const max = Math.min(100, Math.max(1, Number(args.max_results ?? 25) || 25))
    const query = String(args.query ?? '').slice(0, 200)
    const results = await Promise.all(targets.map(async ([, p]) => {
      const id = `h${randomHex(10)}`
      const r = await new Promise<ChromeHistoryResult | null>((resolve) => {
        const timer = setTimeout(() => { this.histories.delete(id); resolve(null) }, 55_000)
        this.histories.set(id, (x) => { clearTimeout(timer); resolve(x) })
        p.send({ type: 'history.search', id, text: query, startTime: range.start, ...(range.end !== undefined ? { endTime: range.end } : {}), max, closed: args.recently_closed === true, ask: true, deadline: now + 50_000 })
      })
      return { label: p.hello.profile?.name ?? 'Chrome profile', r }
    }))
    const notes: string[] = []
    const ok = results.filter((x): x is { label: string; r: ChromeHistoryResult } => !!x.r && x.r.outcome === 'ok')
    for (const x of results) {
      if (!x.r) notes.push(`Profile "${x.label}": no answer in time. The user may still be looking at the browser's question; ask them, then search again.`)
      else if (x.r.outcome === 'denied') notes.push(`Profile "${x.label}": the user did not allow history search. Do not search there again unless they ask.`)
      else if (x.r.outcome === 'needed') notes.push(`Profile "${x.label}": the browser is asking the user to allow history search. Tell them to look at their browser.`)
      else if (x.r.outcome !== 'ok') notes.push(`Profile "${x.label}": history search did not work there.`)
    }
    return text(historyText({ results: ok, notes, range, query, tz, teamHosts: [], max }).text)
  }

  /** stdin closed: this session's windows close */
  close() {
    if (this.watcher) clearInterval(this.watcher)
    this.endRun(true)
    for (const p of this.peers.values()) p.close()
  }
}

/** Run the server on stdin/stdout (one JSON-RPC message per line) */
export function runMcp(d: McpDeps, io: { stdin: NodeJS.ReadableStream; stdout: NodeJS.WritableStream; exit: (code: number) => void }): LocalMcp {
  const server = new LocalMcp(d)
  let buf = ''
  const out = (m: unknown) => io.stdout.write(`${JSON.stringify(m)}\n`)
  io.stdin.on('data', (c: Buffer) => {
    buf += c.toString('utf8')
    for (;;) {
      const i = buf.indexOf('\n')
      if (i < 0) break
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      let msg: Json
      try { msg = JSON.parse(line) } catch { out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue }
      void server.handle(msg).then((r) => { if (r) out(r) })
    }
  })
  const end = () => { server.close(); setTimeout(() => io.exit(0), 200) }
  io.stdin.on('end', end)
  io.stdin.on('close', end)
  return server
}
