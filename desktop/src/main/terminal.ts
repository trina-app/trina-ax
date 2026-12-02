// The terminal dock's tabs (docs/decisions/20261130-desktop-terminal.md): one mycel-term helper per tab
// (desktop/native/term), tabs grouped by AI chat. Only the dock's own page reaches this (main.ts fromTerm); nothing
// here is sent to the team server.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { askAnswerable, asTermPlace, echoedLine, FrameReader, historyOffLine, TailText, encodeFrame, resizeFrame, shellCommand, shellEnv, shortFolder, type TermOwner, type TermPlace, type TermState, type TermTabView } from '../common/terminal'
import { debug } from './debug'
import { parseTerminalToolInput } from '@mycel/shared/terminal-tools'
import type { BrowserResult, TerminalOutcome } from '@mycel/shared/api/browser'
import { asTerminalData, checkCommand, lastLines } from '../common/terminal-guard'

interface Tab {
  id: string
  /** team + chat (chatKey) */
  key: string
  title: string
  /** the shell program the tab started */
  argv0: string
  by: TermOwner
  typed: boolean
  exited: number | null
  proc: ChildProcessWithoutNullStreams | null
  pid: number | null
  decoder: StringDecoder
  tail: TailText
  cols: number
  rows: number
  /** when the tab last printed (the AI's run waits for the prompt and for the output to settle) */
  outputAt?: number
}

interface Saved {
  v: 2
  /** `<team>/<project id>` → the folder linked to that project on this computer */
  projects: Record<string, string>
  /** the pane: open or closed, where, its height under the page, its width on the right, its own window's place */
  open?: boolean
  place?: TermPlace
  height?: number
  width?: number
  bounds?: { x: number; y: number; width: number; height: number }
}

/** the chat's project, as the team server says (null: none; undefined: not known yet) */
export type TermProject = { id: string; name: string } | null | undefined

export interface TerminalHostOptions {
  userData: string
  /** the helper program, or null where the terminal is off (store builds, no helper built) */
  helper: string | null
  /** the program name and version for TERM_PROGRAM */
  program: string
  version: string
  /** the dock's page: state and output */
  send(channel: string, payload: unknown): void
  /** a test shell (unpackaged builds only) */
  testShell?: string | null
  /** an AI run waits for the person's answer on the pane's bar: bring the window forward */
  asking?: () => void
}

const chatKey = (team: string, chat: string) => `${team}/${chat}`
const projectKey = (team: string, project: string) => `${team}/${project}`

export class TerminalHost {
  open = false
  place: TermPlace = 'bottom'
  private tabs = new Map<string, Tab>()
  private seq = 0
  private team = ''
  private chat = ''
  private project: TermProject = null
  /** the pane was open when the app quit: it opens again (with a new tab; tabs are not kept) once a team page shows */
  private reopen = false
  /** the tab shown, per chat */
  private active = new Map<string, string>()
  private saved: Saved
  private file: string
  private ended = false

  constructor(private o: TerminalHostOptions) {
    this.file = join(o.userData, 'terminal.json')
    this.saved = this.read()
    this.place = asTermPlace(this.saved.place) ?? 'bottom'
    this.reopen = this.saved.open === true
  }

  get available(): boolean {
    return !!this.o.helper && !this.ended
  }

  private read(): Saved {
    try {
      const v = JSON.parse(readFileSync(this.file, 'utf8'))
      if (v && v.v === 2 && v.projects && typeof v.projects === 'object') return v as Saved
    } catch {}
    return { v: 2, projects: {} }
  }
  private write() {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(this.saved), { mode: 0o600 })
      renameSync(tmp, this.file)
    } catch {
      /* read-only user data: kept until the app quits */
    }
  }

  get savedHeight(): number | null {
    return typeof this.saved.height === 'number' ? this.saved.height : null
  }
  get savedWidth(): number | null {
    return typeof this.saved.width === 'number' ? this.saved.width : null
  }
  get savedBounds(): Saved['bounds'] | null {
    const b = this.saved.bounds
    return b && [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n)) ? b : null
  }
  saveSize(o: { height?: number; width?: number; bounds?: Saved['bounds'] }) {
    if (o.height !== undefined) this.saved.height = Math.round(o.height)
    if (o.width !== undefined) this.saved.width = Math.round(o.width)
    if (o.bounds) this.saved.bounds = o.bounds
    this.write()
  }

  /** Move the pane: under the page, on its right, or to a window of its own (remembered). */
  setPlace(place: TermPlace) {
    if (this.place === place) return
    this.place = place
    this.saved.place = place
    this.write()
    this.tell()
  }

  private get key(): string {
    return chatKey(this.team, this.chat)
  }

  /** The team page shows this team and chat (null: a page that is not a chat, the last chat's tabs stay). `project`:
   * the chat's project as the server said (undefined: not known yet; the last answer for this chat stays). */
  setContext(team: string | null, chat: string | null, project?: TermProject) {
    const t = team ?? ''
    const c = chat ?? (t === this.team ? this.chat : '')
    const changed = t !== this.team || c !== this.chat
    if (!changed && (project === undefined || sameProject(project, this.project))) return
    if (changed) this.project = undefined
    if (project !== undefined) this.project = project
    this.team = t
    this.chat = c
    // the pane was open at the last quit: open again with a tab, now that a team page shows
    if (this.reopen && t) {
      this.reopen = false
      this.open = false
      this.setOpen(true)
      return
    }
    this.tell()
  }

  /** The folder new tabs of the shown chat open in: the folder linked to its project on this computer if it is still
   * there, else the home folder (a chat without a project too). */
  folder(): { path: string; chosen: boolean } {
    const p = this.project
    const f = p ? this.saved.projects[projectKey(this.team, p.id)] : undefined
    try {
      if (f && statSync(f).isDirectory()) return { path: f, chosen: true }
    } catch {}
    return { path: homedir(), chosen: false }
  }

  /** the shown chat's project (the folder button links a folder to it) */
  get shownProject(): TermProject {
    return this.project
  }

  /** Link a folder to the shown chat's project on this computer (null: unlink, back to the home folder). */
  setProjectFolder(path: string | null) {
    const p = this.project
    if (!p) return
    if (path) this.saved.projects[projectKey(this.team, p.id)] = path
    else delete this.saved.projects[projectKey(this.team, p.id)]
    this.write()
    this.tell()
  }

  state(): TermState {
    const key = this.key
    // the question on the bar: when it was first shown (an answer that comes sooner is not taken: answer())
    const head = this.asks[0]
    if (head && head.shownAt === undefined) head.shownAt = Date.now()
    const tabs: TermTabView[] = [...this.tabs.values()].filter((t) => t.key === key).map((t) => ({ id: t.id, title: t.title, by: t.by, typed: t.typed, exited: t.exited }))
    const active = this.active.get(key)
    const f = this.folder()
    return {
      open: this.open,
      place: this.place,
      available: this.available,
      chat: this.chat,
      folder: shortFolder(f.path, homedir()),
      project: this.project?.name ?? null,
      chosen: f.chosen,
      tabs,
      active: active && this.tabs.has(active) ? active : (tabs.at(-1)?.id ?? null),
      known: [...this.tabs.keys()],
      ask: this.asks[0] ? { id: this.asks[0].id, command: this.asks[0].command, folder: this.asks[0].folder, otherChat: this.asks[0].key !== key } : null,
    }
  }

  private tell() {
    this.o.send('term:state', this.state())
  }

  setOpen(open: boolean, o: { noTab?: boolean } = {}) {
    if (this.open === open) return
    this.open = open
    this.reopen = false
    this.saved.open = open
    this.write()
    // the first open of a chat with no tab: a tab for the person, as a terminal window opens with one
    if (open && !o.noTab && this.available && !this.state().tabs.length) this.newTab('person')
    else this.tell()
  }

  /** A new tab in the shown chat (`key`: in another chat of the open team; its tabs open in the home folder unless it is
   * the shown chat, whose project is known). */
  newTab(by: TermOwner, cols = 80, rows = 24, key = this.key): string | null {
    if (!this.available || !this.o.helper) return null
    const id = `t${++this.seq}`
    const cwd = key === this.key ? this.folder().path : homedir()
    const argv = this.o.testShell ? [this.o.testShell] : shellCommand(process.platform, process.env, safeAccountShell())
    const tab: Tab = { id, key, title: shellName(argv[0]), argv0: argv[0], by, typed: false, exited: null, proc: null, pid: null, decoder: new StringDecoder('utf8'), tail: new TailText(), cols, rows }
    this.tabs.set(id, tab)
    // a tab the AI opens is not put in front of the person's own tab
    if (by === 'person' || !this.active.has(key)) this.active.set(key, id)
    try {
      const proc = spawn(this.o.helper, ['-cols', String(cols), '-rows', String(rows), '-cwd', cwd, '--', ...argv], {
        cwd,
        env: shellEnv(process.env, { platform: process.platform, program: this.o.program, version: this.o.version }),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        // macOS and Linux: the helper in a session of its own, so a signal to the app's process group (a launcher or a
        // test harness that kills the app with its group) does not kill it before it ends the tab's processes; it sees
        // its input close and ends them (desktop/native/term/main.go). Windows: its job object does this.
        detached: process.platform !== 'win32',
      })
      // the app does not wait for the helper to quit
      proc.unref()
      tab.proc = proc
      const frames = new FrameReader()
      proc.stdout.on('data', (chunk: Buffer) => {
        for (const f of frames.push(chunk)) this.frame(tab, f.type, f.data)
      })
      proc.stderr.on('data', () => {})
      proc.stdin.on('error', () => {})
      proc.on('error', (e) => this.output(tab, `\r\n[${e.message}]\r\n`))
      proc.on('exit', () => {
        tab.proc = null
        if (tab.exited === null) {
          tab.exited = -1
          if (this.tabs.has(tab.id)) this.tell()
        }
      })
    } catch (e) {
      this.output(tab, `\r\n[${(e as Error).message}]\r\n`)
    }
    debug('terminal tab', id, by)
    this.tell()
    return id
  }

  private frame(tab: Tab, type: string, data: Uint8Array) {
    if (type === 'o') this.output(tab, tab.decoder.write(Buffer.from(data)))
    else if (type === 'p') tab.pid = Number(Buffer.from(data).toString()) || null
    else if (type === 'x') {
      tab.exited = Number(Buffer.from(data).toString())
      if (!Number.isFinite(tab.exited)) tab.exited = -1
      this.tell()
    } else if (type === 'e') this.output(tab, `\r\n[${Buffer.from(data).toString()}]\r\n`)
  }

  private output(tab: Tab, s: string) {
    if (!s) return
    tab.tail.push(s)
    tab.outputAt = Date.now()
    this.o.send('term:data', { id: tab.id, data: s })
  }

  /** What a (re)loaded dock writes into a tab before new output. */
  replay(id: string): string {
    return this.tabs.get(id)?.tail.text() ?? ''
  }

  /** Keys from the person in the dock. */
  input(id: string, data: string) {
    const tab = this.tabs.get(id)
    if (!tab?.proc || !data) return
    if (!tab.typed) {
      tab.typed = true
      this.tell()
    }
    tab.proc.stdin.write(encodeFrame('d', Buffer.from(data, 'utf8')))
  }

  resize(id: string, cols: number, rows: number) {
    const tab = this.tabs.get(id)
    if (!tab?.proc || (tab.cols === cols && tab.rows === rows)) return
    tab.cols = cols
    tab.rows = rows
    tab.proc.stdin.write(resizeFrame(cols, rows))
  }

  select(id: string) {
    const tab = this.tabs.get(id)
    if (!tab || tab.key !== this.key) return
    this.active.set(tab.key, id)
    this.tell()
  }

  /** Close a tab: every process of it ends (the helper's 'c'; its input closing does the same). */
  close(id: string) {
    const tab = this.tabs.get(id)
    if (!tab) return
    this.tabs.delete(id)
    if (this.active.get(tab.key) === id) this.active.delete(tab.key)
    this.end(tab)
    this.tell()
  }

  private end(tab: Tab) {
    const p = tab.proc
    if (!p) return
    try {
      p.stdin.write(encodeFrame('c'))
      p.stdin.end()
    } catch {}
  }

  // ------------------------------------------------------------ the AI's tools (docs/decisions/20261130-desktop-terminal-ai.md)

  private asks: { id: string; callId: string; key: string; command: string; folder: string; shownAt?: number; answer: (a: Answer) => void }[] = []
  private done = new Map<string, Promise<BrowserResult>>()

  /** A terminal tool call from the open team's page (main.ts bridge:browser-run). Each callId runs once. */
  aiCall(team: string, call: { callId: string; chatId: string; tool: string; args: unknown }): Promise<BrowserResult> {
    const had = this.done.get(call.callId)
    if (had) return had
    const p = this.aiRun(team, call).catch((e): BrowserResult => ({ callId: call.callId, ok: false, content: [], error: String((e as Error)?.message ?? e).slice(0, 500), terminal: { outcome: 'error' } }))
    this.done.set(call.callId, p)
    if (this.done.size > 200) this.done.delete(this.done.keys().next().value!)
    return p
  }

  /** The call was stopped (the answer was stopped): its question goes away as a no. */
  cancel(callId: string) {
    for (const a of [...this.asks]) if (a.callId === callId) a.answer('cancelled')
  }

  /** The person's answer on the pane's own bar (main.ts fromTerm only). Taken only for the question on the bar, with the
   * exact line the bar showed, once it has been shown for a moment: a double-click on Run cannot answer the next queued
   * line that took the first one's place under the pointer (client review D1). */
  answer(id: string, yes: boolean, shown: unknown) {
    const head = this.asks[0]
    if (!askAnswerable(head, id, shown, Date.now())) {
      debug('terminal answer not taken', id)
      return
    }
    head!.answer(yes ? 'ran' : 'declined')
  }

  private async aiRun(team: string, call: { callId: string; chatId: string; tool: string; args: unknown }): Promise<BrowserResult> {
    // what happened goes back with the text, for the team's audit log (never the tab's output)
    const result = (text: string, ok: boolean, outcome: TerminalOutcome, tab?: string): BrowserResult => ({ callId: call.callId, ok, content: [{ type: 'text', text }], ...(ok ? {} : { error: text }), terminal: { outcome, ...(tab ? { tab } : {}) } })
    if (!this.available) return result('There is no terminal in this desktop app (a store build).', false, 'error')
    const parsed = parseTerminalToolInput(call.tool, call.args)
    if (!parsed.ok) return result(parsed.error, false, 'error')
    const key = chatKey(team, call.chatId)
    const tabs = [...this.tabs.values()].filter((t) => t.key === key)
    const list = () => {
      const now = [...this.tabs.values()].filter((t) => t.key === key)
      return now.length
        ? 'Tabs of this chat: ' + now.map((t) => `${t.id} (${t.title}, ${t.by === 'ai' ? 'opened by you' : 'the user\'s'}${t.typed && t.by === 'ai' ? ', the user typed in it' : ''}, ${t.exited === null ? 'running' : 'ended'})`).join('; ') + '.'
        : 'This chat has no terminal tab.'
    }
    const view = (t: Tab) => ({ id: t.id, title: t.title, by: t.by, running: t.exited === null })
    const c = parsed.call
    if (c.tool === 'terminal_read') {
      const tab = c.input.tab ? tabs.find((t) => t.id === c.input.tab) : (tabs.find((t) => t.id === this.active.get(key)) ?? tabs.at(-1))
      if (!tab) return c.input.tab ? result(`No tab ${c.input.tab} in this chat. ${list()}`, false, 'error') : result(list(), true, 'read')
      return result(`${list()}\n${asTerminalData(view(tab), lastLines(tab.tail.text(), c.input.lines ?? 200))}`, true, 'read', tab.id)
    }
    if (c.tool === 'terminal_stop') {
      const tab = tabs.find((t) => t.id === c.input.tab)
      if (!tab) return result(`No tab ${c.input.tab} in this chat. ${list()}`, false, 'error', c.input.tab)
      if (tab.by !== 'ai') return result('Not done: this is the user\'s own tab. Only tabs you opened with terminal_run can be stopped; ask the user to stop it.', false, 'refused', tab.id)
      if (tab.typed) return result('Not done: the user typed in this tab, so it is theirs now. Ask the user to stop it.', false, 'refused', tab.id)
      if ((c.input.action ?? 'interrupt') === 'close') {
        this.close(tab.id)
        return result(`Tab ${tab.id} closed; its processes ended.`, true, 'closed', tab.id)
      }
      tab.proc?.stdin.write(encodeFrame('d', Buffer.from('\u0003')))
      await settle(tab, 600, 2000)
      return result(`Ctrl-C sent to tab ${tab.id}.\n${asTerminalData(view(tab), lastLines(tab.tail.text(), 20))}`, true, 'interrupted', tab.id)
    }
    // terminal_run: one line, checked, then the person's yes on the pane's own bar
    const command = c.input.command
    const guard = checkCommand(command, { shell: process.platform === 'win32' && !this.o.testShell ? 'powershell' : 'posix' })
    if (!guard.ok) return result(`Not run: ${guard.reason}. Send one plain command line.`, false, 'guard')
    const folder = key === this.key ? this.folder().path : homedir()
    const said = await new Promise<Answer>((resolve) => {
      const id = `a${++this.seq}`
      const timer = setTimeout(() => answer('timeout'), ASK_WAIT_MS)
      const answer = (y: Answer) => {
        clearTimeout(timer)
        const i = this.asks.findIndex((a) => a.id === id)
        if (i < 0) return
        this.asks.splice(i, 1)
        this.tell()
        resolve(y)
      }
      this.asks.push({ id, callId: call.callId, key, command, folder: shortFolder(folder, homedir()), answer })
      // the question is on the pane's bar: the pane opens (without a tab of the person's) and comes to the front
      this.o.asking?.()
      if (!this.open) this.setOpen(true, { noTab: true })
      else this.tell()
    })
    if (said === 'timeout') return result('The user did not answer within 3 minutes, so nothing was typed. Ask the user whether to run it.', false, 'timeout')
    if (said === 'cancelled') return result('The answer was stopped, so nothing was typed.', false, 'cancelled')
    if (said !== 'ran') return result('The user did not approve this command, so nothing was typed. Do not try it again in another form; ask the user what they want.', false, 'declined')
    const id = this.newTab('ai', 80, 24, key)
    const tab = id ? this.tabs.get(id) : undefined
    if (!tab?.proc) return result('The terminal tab could not start.', false, 'error')
    // the shell first prints its prompt (its startup files ran); history expansion goes off (common/terminal.ts
    // historyOffLine), then the line goes in, exactly as approved
    await settle(tab, 300, 4000)
    const off = process.platform === 'win32' && !this.o.testShell ? null : historyOffLine(tab.argv0)
    if (off) {
      tab.proc.stdin.write(encodeFrame('d', Buffer.from(off + '\r', 'utf8')))
      await settle(tab, 200, 2000)
    }
    const mark = tab.tail.text().length
    tab.proc.stdin.write(encodeFrame('d', Buffer.from(command + '\r', 'utf8')))
    await settle(tab, 800, 5000)
    // "started" only when the shell read the line (it shows it back); else say what is known (client review D2)
    const all = tab.tail.text()
    const seen = echoedLine(all.length >= mark ? all.slice(mark) : all, command)
    const where = `new tab ${tab.id} (in ${shortFolder(folder, homedir())})`
    const lead = seen
      ? `Started in ${where}. It keeps running: read it later with terminal_read, stop it with terminal_stop.`
      : `Typed into ${where}, but the shell did not show the line back, so it may not have run. Check with terminal_read before telling the user it ran.`
    return result(`${lead}\n${asTerminalData(view(tab), lastLines(all, 60))}`, true, 'ran', tab.id)
  }

  /** The app quits: every tab ends. The helpers finish ending their processes after the app is gone. */
  closeAll() {
    this.ended = true
    for (const tab of this.tabs.values()) this.end(tab)
    this.tabs.clear()
  }

  /** process ids of the shells (tests) */
  pids(): number[] {
    return [...this.tabs.values()].map((t) => t.pid).filter((p): p is number => typeof p === 'number')
  }
}

/** the person's answer to a run: Run, Don't run, no answer in time, or the answer was stopped */
type Answer = 'ran' | 'declined' | 'timeout' | 'cancelled'

/** how long a run waits for the person's answer (the server waits 4 minutes for the call) */
const ASK_WAIT_MS = 3 * 60_000

/** Wait until the tab printed something and then was quiet for `quietMs`, or `maxMs` passed. */
async function settle(tab: Tab, quietMs: number, maxMs: number) {
  const start = Date.now()
  const before = tab.outputAt ?? 0
  while (Date.now() - start < maxMs) {
    await new Promise((r) => setTimeout(r, 50))
    const at = tab.outputAt ?? 0
    if (at > before && Date.now() - at >= quietMs) return
    if (tab.exited !== null) return
  }
}

function safeAccountShell(): string | null {
  try {
    return userInfo().shell
  } catch {
    return null
  }
}

function shellName(path: string): string {
  const base = path.split(/[\\/]/).pop() || path
  return base.replace(/\.exe$/i, '')
}

/** The helper next to the app's program (packaged), else the one desktop/native/term/build.sh made for this computer. */
export function findTermHelper(o: { packaged: boolean; distDir: string; store: boolean }): string | null {
  if (o.store) return null
  const name = process.platform === 'win32' ? 'mycel-term.exe' : 'mycel-term'
  const arch = process.arch === 'x64' ? 'x64' : process.arch
  const os = process.platform === 'win32' ? 'windows' : process.platform
  const file = o.packaged ? join(process.execPath, '..', name) : join(o.distDir, '..', 'native-build', 'term', `${os}-${arch}`, name)
  return existsSync(file) ? file : null
}

function sameProject(a: TermProject, b: TermProject): boolean {
  return a === b || (!!a && !!b && a.id === b.id && a.name === b.name)
}
