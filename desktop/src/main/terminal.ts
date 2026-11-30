// The terminal dock's tabs (docs/decisions/20261130-desktop-terminal.md): one mycel-term helper per tab
// (desktop/native/term), tabs grouped by AI chat. Only the dock's own page reaches this (main.ts fromTerm); nothing
// here is sent to the team server.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { FrameReader, TailText, encodeFrame, resizeFrame, shellCommand, shellEnv, shortFolder, type TermOwner, type TermState, type TermTabView } from '../common/terminal'
import { debug } from './debug'

interface Tab {
  id: string
  /** team + chat (chatKey) */
  key: string
  title: string
  by: TermOwner
  typed: boolean
  exited: number | null
  proc: ChildProcessWithoutNullStreams | null
  pid: number | null
  decoder: StringDecoder
  tail: TailText
  cols: number
  rows: number
}

interface Saved {
  v: 1
  /** chatKey → the folder chosen for that chat */
  folders: Record<string, string>
  height?: number
}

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
}

const chatKey = (team: string, chat: string) => `${team}/${chat}`

export class TerminalHost {
  open = false
  private tabs = new Map<string, Tab>()
  private seq = 0
  private team = ''
  private chat = ''
  /** the tab shown, per chat */
  private active = new Map<string, string>()
  private saved: Saved
  private file: string
  private ended = false

  constructor(private o: TerminalHostOptions) {
    this.file = join(o.userData, 'terminal.json')
    this.saved = this.read()
  }

  get available(): boolean {
    return !!this.o.helper && !this.ended
  }

  private read(): Saved {
    try {
      const v = JSON.parse(readFileSync(this.file, 'utf8'))
      if (v && v.v === 1 && v.folders && typeof v.folders === 'object') return v as Saved
    } catch {}
    return { v: 1, folders: {} }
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
  saveHeight(h: number) {
    this.saved.height = Math.round(h)
    this.write()
  }

  private get key(): string {
    return chatKey(this.team, this.chat)
  }

  /** The team page shows this team and chat (null: a page that is not a chat, the last chat's tabs stay). */
  setContext(team: string | null, chat: string | null) {
    const t = team ?? ''
    const c = chat ?? (t === this.team ? this.chat : '')
    if (t === this.team && c === this.chat) return
    this.team = t
    this.chat = c
    this.tell()
  }

  /** The folder new tabs of the shown chat open in: the chosen one if it is still there, else the home folder. */
  folder(key = this.key): { path: string; chosen: boolean } {
    const f = this.saved.folders[key]
    try {
      if (f && statSync(f).isDirectory()) return { path: f, chosen: true }
    } catch {}
    return { path: homedir(), chosen: false }
  }

  setFolder(path: string | null) {
    if (path) this.saved.folders[this.key] = path
    else delete this.saved.folders[this.key]
    this.write()
    this.tell()
  }

  state(): TermState {
    const key = this.key
    const tabs: TermTabView[] = [...this.tabs.values()].filter((t) => t.key === key).map((t) => ({ id: t.id, title: t.title, by: t.by, typed: t.typed, exited: t.exited }))
    const active = this.active.get(key)
    const f = this.folder(key)
    return {
      open: this.open,
      available: this.available,
      chat: this.chat,
      folder: shortFolder(f.path, homedir()),
      chosen: f.chosen,
      tabs,
      active: active && this.tabs.has(active) ? active : (tabs.at(-1)?.id ?? null),
      known: [...this.tabs.keys()],
    }
  }

  private tell() {
    this.o.send('term:state', this.state())
  }

  setOpen(open: boolean) {
    if (this.open === open) return
    this.open = open
    // the first open of a chat with no tab: a tab for the person, as a terminal window opens with one
    if (open && this.available && !this.state().tabs.length) this.newTab('person')
    else this.tell()
  }

  /** A new tab in the shown chat. */
  newTab(by: TermOwner, cols = 80, rows = 24): string | null {
    if (!this.available || !this.o.helper) return null
    const id = `t${++this.seq}`
    const key = this.key
    const cwd = this.folder(key).path
    const argv = this.o.testShell ? [this.o.testShell] : shellCommand(process.platform, process.env, safeAccountShell())
    const tab: Tab = { id, key, title: shellName(argv[0]), by, typed: false, exited: null, proc: null, pid: null, decoder: new StringDecoder('utf8'), tail: new TailText(), cols, rows }
    this.tabs.set(id, tab)
    this.active.set(key, id)
    try {
      const proc = spawn(this.o.helper, ['-cols', String(cols), '-rows', String(rows), '-cwd', cwd, '--', ...argv], {
        cwd,
        env: shellEnv(process.env, { platform: process.platform, program: this.o.program, version: this.o.version }),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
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
