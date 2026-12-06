// The terminal dock's tabs (docs/decisions/20261130-desktop-terminal.md): one mycel-term helper per tab
// (desktop/native/term), tabs grouped by AI chat. Only the dock's own page reaches this (main.ts fromTerm); nothing
// here is sent to the team server.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { homedir, tmpdir, userInfo } from 'node:os'
import { isAbsolute, join, parse as parsePath, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { askAnswerable, asTermPlace, echoedLine, FrameReader, historyOffLine, TailText, encodeFrame, resizeFrame, shellCommand, shellEnv, shortFolder, type TermOwner, type TermPlace, type TermGitHubView, type TermState, type TermSyncView, type TermTabView } from '../common/terminal'
import { debug } from './debug'
import { aiSealScript, aiShellKind, aiShellStart, sealMark, takeSealMark, writeAiShellFiles } from '../common/terminal-ai-shell'
import { parseTerminalToolInput } from '@mycel/shared/terminal-tools'
import { BROWSER_UPLOAD_PATH, TERMINAL_FILES_OUT_MAX_BYTES, TERMINAL_FILES_PATH, TerminalFileReceived, type TerminalOutcome } from '@mycel/shared/api/browser'
import type { AppBrowserResult as BrowserResult } from '@mycel/shared/api/browser-app'
import { asTerminalData, checkCommand } from '../common/terminal-guard'
import { TermScreen } from './term-screen'
import { cdTargets, decide, folderName, gitSeal, gitSealedBase, insideFolder, OFFER_MAX, RULES_MAX, shellKind, validPattern, type NoAlways, type TermRule } from '../common/terminal-rules'
import { FolderSync, type SyncAnswer, type SyncAsk, type SyncHttp, type SyncReport } from './sync/engine'
import { readOneLink } from './sync/read'
import { runningShells } from './sync/running'
import { SyncStore } from './sync/state'
import { dropOldFallback, type TrashFn } from './sync/write'
import { folderEmpty, GitHubFolders, type GitHubFolderState, type GitHubInfo } from './sync/github'
import { cloneLine, commitOnly, movesCodeStrict, pullsThenRuns } from '../common/github-mode'
import { autoFloor, exactOnly, remotesOf, throughGitDir, verdictRuns, writeProtected, writeRefused, type TermAutoMode } from '../common/terminal-auto'
import { safeWrite } from './sync/write'
import { TerminalWriteInput, TERMINAL_WRITE_MAX_BYTES } from '@mycel/shared/terminal-tools'
import type { TerminalAutoVerdict, TerminalFolderFacts } from '@mycel/shared/api/browser-app'
import { SyncGitHubRepos, SyncMode } from '@mycel/shared/api/sync-github'

export { readOneLink } from './sync/read'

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
  /** the raw output, for a dock that (re)loads */
  tail: TailText
  /** the screen as the person sees it: what the AI reads (main/term-screen.ts) */
  screen: TermScreen
  cols: number
  rows: number
  /** when the tab last printed (the AI's run waits for the prompt and for the output to settle) */
  outputAt?: number
  /** the AI's run went without a question: the rule (or 'read-only') that covered it (the tab's tag) */
  rule?: string
  /** the folder the tab started in (the folder sync holds received code while a tab of the folder runs something) */
  cwd: string
  /** after an AI run in a synced folder: send once the tab is back at its prompt (or ends) */
  sendWhenIdle?: { sync: FolderSync; chatId: string; turnId?: string }
  /** after an AI run in a GitHub-mode folder whose line only adds and commits: once the tab is back at its prompt */
  whenIdle?: () => void
  idleCheck?: ReturnType<typeof setTimeout>
  /** an AI tab of zsh or bash: the marker its seal script prints last (terminal-ai-shell.ts), whether it was seen, the
   * end of the output before (a marker split over two reads), and the seal script's file (deleted at the end) */
  sealToken?: string
  sealed?: boolean
  sealTail?: string
  sealFile?: string
}

/** a question on the pane's bar: the AI asks to run one line */
interface Ask {
  id: string
  callId: string
  key: string
  person: string
  command: string
  /** the folder, shortened (~/work/Site) */
  folder: string
  /** its last name ("Site"), for the plain sentence under Always allow */
  name: string
  /** the rules Always allow would add (none: no Always button) */
  offer: string[]
  /** why there is no Always button */
  why?: NoAlways | 'off' | 'pulled' | 'github'
  /** run a line, or copy files into the folder (in) or out of it to the team (out), or a folder sync question; GitHub
   * mode (main/sync/github.ts), opened from the pane's quiet "use a GitHub repository instead" line: sync-github (pick
   * the repository; connect GitHub first; let the app see a repository) */
  kind: 'run' | 'in' | 'out' | 'sync-first' | 'sync-both' | 'sync-deletes' | 'sync-github'
  /** sync-github: what the bar shows (the person's repositories to pick from, Connect GitHub, none seen yet, a step that
   * failed with Try again, or an admin's "Switch back to normal sync" confirm) */
  github?: 'pick' | 'connect' | 'empty' | 'error' | 'reset'
  /** sync-github error: the team server's own sentence (absent: the app's "couldn't reach the team server") */
  said?: string
  /** sync-github pick: Trina's sync keeps the project now, and the bar says it stops for everyone */
  replace?: boolean
  /** sync-github pick: "owner/name" of each repository, and the one the person picked */
  repos?: string[]
  picked?: string
  /** the received-code line is about new commits in a GitHub-mode folder */
  pulledGit?: boolean
  /** a sync question's numbers and names */
  sync?: { count?: number; bytes?: number; folder: string; name?: string }
  /** received code since the person's last run (the line on every Run question while the flag is set) */
  pulled?: string[]
  /** with `pulled`: what this run would have been without the received code. allow: it ran with no click (so it is
   * asked once now); offer: it was asked with an Always allow (so the bar says Always can't be used this time); ask:
   * it was asked with no Always anyway (the bar only says what came in) */
  pulledWas?: 'allow' | 'offer' | 'ask'
  /** the call is for a shared chat: its name (the bar says so) */
  shared?: string
  /** when it became the question on the bar (a press before ASK_SETTLE_MS after it is not taken) */
  shownAt?: number
  always?: boolean
  answer: (a: Answer) => void
}

interface Saved {
  /** 3 adds `rules`; a file of version 2 is read as 3 with none */
  v: 3
  /** `<team>/<project id>` → the folder linked to that project on this computer */
  projects: Record<string, string>
  /** the pane: open or closed, where, its height under the page, its width on the right, its own window's place */
  open?: boolean
  place?: TermPlace
  height?: number
  width?: number
  bounds?: { x: number; y: number; width: number; height: number }
  /** the AI's runs the person allowed for good ("Always allow", docs/decisions/20261201-terminal-always-allow.md), per
   * `<team>/<user id>`: only the pane's own bar adds one; nothing a call or a page sends can */
  rules?: Record<string, TermRule[]>
  /** this computer's own mode for the AI's commands (Auto mode, docs/decisions/20261206-terminal-auto-mode.md), per
   * `<team>/<user id>`: '매번 묻기' (absent) or '자동'. Only the app's own views set it; a call or a page never can */
  modes?: Record<string, TermAutoMode>
}

/** the chat's project, as the team server says (null: none; undefined: not known yet). `chat`: a chat with no project,
 * which links a folder of its own (id `chat-<chat id>`, name its title; docs/decisions/20261205-folder-sync-solo.md) */
export type TermProject = { id: string; name: string; chat?: true } | null | undefined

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
  /** the system trash for the folder sync's received deletes (Electron shell.trashItem); absent: the app's own folder */
  trash?: TrashFn
  /** the words of the folder sync's copies, in the app's language */
  syncWords?: () => { teamCopy: string; yourCopy: string; beforeLinking: (name: string) => string }
  /** test seam: the folder sync's stable-file wait (default 2 s) */
  syncStableMs?: number
  /** open a page of the team shown (Settings › Connectors › GitHub: GitHub mode's Connect GitHub) */
  openPage?: (path: string) => void
  /** open an https address in the person's browser (GitHub's page that lets the app see more repositories) */
  openExternal?: (url: string) => void
}

/** a tab's place: the team, the person signed in to it when the tab was opened, and the chat */
const chatKey = (team: string, person: string, chat: string) => `${team}/${person}/${chat}`
const personKey = (team: string, person: string) => `${team}/${person}`
/** before the team page said who is signed in */
const NOBODY = '?'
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
    this.syncStore = new SyncStore(join(o.userData, 'folder-sync'))
    this.github = new GitHubFolders(join(o.userData, 'folder-sync', 'github'), this.syncStore.flags)
    try { dropOldFallback(this.syncStore.fallbackTrash) } catch {}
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
      if (v && (v.v === 2 || v.v === 3) && v.projects && typeof v.projects === 'object') return { ...v, v: 3, rules: cleanRules(v.rules) } as Saved
    } catch {}
    return { v: 3, projects: {}, rules: {} }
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
    return chatKey(this.team, this.personOf(this.team), this.chat)
  }

  /** who is signed in to each team (the team window's own check, app-window.ts checkBrowserOwner) */
  private persons = new Map<string, string>()
  private personOf(team: string): string {
    return this.persons.get(team) ?? NOBODY
  }

  /**
   * The person signed in to a team, as the app itself checked it (never a value a call sends). Someone else, or a
   * sign-out: every tab of the one before in that team closes, theirs too, so the next person's AI cannot read them.
   * The first check after a start takes the tabs opened before it.
   */
  setPerson(team: string, userId: string | null) {
    const now = userId ?? NOBODY
    const before = this.persons.get(team)
    if (before === now) return
    if (userId) this.persons.set(team, userId)
    else this.persons.delete(team)
    // a sign-out or another person: the rules removed by the one before are not sent with a later result (the plan's
    // "a sign-out drops the queue")
    if (before !== undefined && before !== NOBODY) this.removed.delete(personKey(team, before))
    for (const tab of [...this.tabs.values()]) {
      const [t, p, ...rest] = tab.key.split('/')
      if (t !== team || p === now) continue
      if (p === NOBODY && before === undefined && userId) {
        // opened before the first check of this start: the person's own
        this.active.delete(tab.key)
        tab.key = chatKey(team, now, rest.join('/'))
        continue
      }
      this.tabs.delete(tab.id)
      if (this.active.get(tab.key) === tab.id) this.active.delete(tab.key)
      this.end(tab)
    }
    for (const a of [...this.asks]) if (a.key.split('/')[0] === team && a.person !== now) a.answer('cancelled')
    this.tell()
  }

  // ------------------------------------------------------------ the person's rules ("Always allow")

  /** The rules of one person on this computer (Settings through the bridge, the pane's Allowed commands). */
  rules(team: string, userId: string): TermRule[] {
    return [...(this.saved.rules?.[personKey(team, userId)] ?? [])]
  }

  /** This computer's own mode for the AI's commands, for one person (Auto mode): 'ask' unless the app's own view set
   * 'auto'. A team page, a call or the server can never turn it on (the bridge only reads it). */
  autoMode(team: string, userId: string): TermAutoMode {
    return this.saved.modes?.[personKey(team, userId)] === 'auto' ? 'auto' : 'ask'
  }

  /** Set this computer's mode for one person: only from the app's own views (the mode sheet and the first-run card, in
   * the run card after the pane's removal), never from a page or a call. */
  setAutoMode(team: string, userId: string, mode: TermAutoMode) {
    this.saved.modes ??= {}
    if (mode === 'auto') this.saved.modes[personKey(team, userId)] = 'auto'
    else delete this.saved.modes[personKey(team, userId)]
    this.write()
    this.tell()
  }

  /**
   * Auto mode's turn-start report (TERMINAL_TURN_CALL): this computer's own mode for the person, and the chat folder's
   * facts for the review (its name, the remotes in its .git/config read as text, never a git run; visibility unknown).
   * Read-only; another person, or a chat not shown here: 'ask'.
   */
  autoTurn(team: string, me: string, call: { callId: string; chatId: string; user?: string }): BrowserResult {
    const answer = (mode: TermAutoMode, folder?: TerminalFolderFacts): BrowserResult => ({ callId: call.callId, ok: true, content: [], turn: { mode, ...(folder ? { folder } : {}) } })
    if (!this.available || call.user === undefined || call.user !== me) return answer('ask')
    const mode = this.autoMode(team, me)
    if (mode !== 'auto' || team !== this.team || call.chatId !== this.chat) return answer(mode)
    const f = this.folder()
    if (!f.chosen) return answer(mode)
    const folder = realFolder(f.path)
    let remotes: string[] = []
    try {
      const cfg = join(folder, '.git', 'config')
      // the folder's own .git folder only (a .git file pointing elsewhere, or a link, is not read)
      if (lstatSync(join(folder, '.git')).isDirectory() && lstatSync(cfg).isFile()) remotes = remotesOf(readOneLink(cfg, 256 * 1024).toString('utf8'))
    } catch { remotes = [] }
    return answer(mode, { name: folderName(folder, realFolder(homedir())).slice(0, 200) || 'folder', remotes, visibility: 'unknown' })
  }

  /**
   * Auto mode's rule check (TERMINAL_CHECK_CALL, Rule A): does an EXACT rule of the person, or the read-only set, cover
   * this line in the chat's folder, with no received code and no pull-then-run in the way? Yes: Claude Code's hook skips
   * the review (the run comes back and is checked again here). Read-only: it never types anything. Only in this
   * computer's own 자동; any doubt is no (the review decides).
   */
  autoCheck(team: string, me: string, call: { callId: string; chatId: string; user?: string; args: unknown; alwaysOff?: boolean }): BrowserResult {
    const answer = (allow: boolean, by?: 'rule' | 'read-only'): BrowserResult => ({ callId: call.callId, ok: true, content: [], check: { allow, ...(by ? { by } : {}) } })
    if (!this.available || call.user === undefined || call.user !== me || this.autoMode(team, me) !== 'auto') return answer(false)
    const a = call.args as { command?: unknown } | null
    const command = typeof a?.command === 'string' && a.command.length <= 4000 ? a.command : ''
    if (!command) return answer(false)
    const shellIs = process.platform === 'win32' && !this.o.testShell ? 'powershell' : 'posix'
    if (!checkCommand(command, { shell: shellIs }).ok) return answer(false)
    const key = chatKey(team, me, call.chatId)
    const folder = realFolder(key === this.key ? this.folder().path : homedir())
    const home = realFolder(homedir())
    const cds = cdTargets(command, folder, home)
    if (this.flagsFor([folder, ...(cds ?? [])], cds === null)) return answer(false)
    if (pullsThenRuns(command) || movesCodeStrict(command)) return answer(false)
    const shell = shellKind(this.shellArgv('ai')[0] ?? '')
    const decision = decide({ command, folder, home, platform: process.platform, shell, rules: call.alwaysOff ? [] : exactOnly(this.rules(team, me)) })
    if (decision.kind !== 'allow') return answer(false)
    if (decision.rules.length) return answer(true, 'rule')
    return this.aiShellSealed() ? answer(true, 'read-only') : answer(false)
  }

  /**
   * Auto mode's file write (TERMINAL_WRITE_CALL): one text file in the chat's folder, with the folder sync's safe writes
   * (every parent a real folder on the same drive, checked by device and inode, a temp file, then a rename; never through
   * a link). Written with no click only on an "allowed" verdict in this computer's own 자동; refused outside the folder,
   * through a link, in .git or node_modules, or with no folder. In 매번 묻기 it is not offered yet (it asks in the run card
   * after the pane's removal). A write the app made itself goes to the team as a local edit: never received code.
   */
  aiWrite(team: string, me: string, call: AiCall): BrowserResult {
    const result = (text: string, ok: boolean, outcome: TerminalOutcome, by?: 'verdict'): BrowserResult => ({ callId: call.callId, ok, content: [{ type: 'text', text }], ...(ok ? {} : { error: text }), terminal: { outcome, ...(by ? { by } : {}) } })
    if (call.user === undefined || call.user !== me) return result('Not written: this request does not say whom it is for, or this computer is signed in as another person.', false, 'refused')
    if (!this.available) return result('There is no terminal in this desktop app (a store build).', false, 'error')
    const input = TerminalWriteInput.safeParse(call.args ?? {})
    if (!input.success) return result(`Invalid input for terminal_write: ${input.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`, false, 'error')
    const key = chatKey(team, me, call.chatId)
    const f = key === this.key ? this.folder() : { path: homedir(), chosen: false }
    const home = realFolder(homedir())
    const folder = f.chosen ? realFolder(f.path) : home
    const rel = input.data.path.replace(/\\/g, '/')
    const why = writeRefused(rel, folder, home)
    if (why) return result(`Not written: ${why}.`, false, 'guard')
    const bytes = Buffer.from(input.data.content, 'utf8')
    if (bytes.length > TERMINAL_WRITE_MAX_BYTES) return result('Not written: the text is larger than 1 MB.', false, 'guard')
    if (this.autoMode(team, me) !== 'auto' || call.auto?.verdict !== 'allowed') return result('Not written: on this computer files are written this way only while Auto mode is on. Use terminal_run, or ask the user.', false, 'refused')
    // the folder's own .git by any name the file system maps to it (.GIT, GIT~1): by device and inode of each parent
    if (throughGitDir(folder, rel)) return result('Not written: files inside .git are not written.', false, 'guard')
    // a protected file or folder (Claude Code's Edit protected list: hooks, CI, editor and package-manager settings, …):
    // never on a verdict; it waits for the person's click in the run card, which comes after the pane's removal
    if (writeProtected(rel)) return result(`Not written: ${rel} is a protected file (it can run code on this computer or another one), so the user has to approve it. Ask the user to make this change, or write another file.`, false, 'refused')
    try {
      safeWrite(folder, rel, bytes)
    } catch (e) {
      return result((e as Error)?.name === 'UnsafePath' ? `Not written: ${rel} is through a link, not a regular file, or on another drive.` : `Not written: ${String((e as Error)?.message ?? e).slice(0, 200)}`, false, (e as Error)?.name === 'UnsafePath' ? 'guard' : 'error')
    }
    this.tell()
    return result(`Wrote ${bytes.length} bytes to ${rel} in ${shortFolder(folder, homedir())} (Auto mode: the review allowed it).`, true, 'ran', 'verdict')
  }

  /** Remove a rule (the pane's list or Settings through the bridge; removing only narrows). It goes into the team's
   * audit log with that person's next terminal result. */
  removeRule(team: string, userId: string, id: string): boolean {
    const k = personKey(team, userId)
    const list = this.saved.rules?.[k] ?? []
    const gone = list.find((r) => r.id === id)
    if (!gone) return false
    this.saved.rules![k] = list.filter((r) => r.id !== id)
    this.write()
    const q = this.removed.get(k) ?? []
    q.push({ pattern: gone.pattern, folder: gone.folder })
    this.removed.set(k, q.slice(-50))
    this.tell()
    return true
  }

  /** rules removed since that person's last result, sent once with the next one (for the audit log) */
  private removed = new Map<string, { pattern: string; folder: string }[]>()

  private addRules(team: string, userId: string, patterns: string[], folder: string): TermRule[] {
    const k = personKey(team, userId)
    this.saved.rules ??= {}
    const list = this.saved.rules[k] ?? []
    const added: TermRule[] = []
    for (const pattern of patterns) {
      if (!validPattern(pattern) || list.some((r) => r.pattern === pattern && r.folder === folder)) continue
      const r: TermRule = { id: randomBytes(9).toString('base64url'), pattern, folder, at: new Date().toISOString() }
      list.push(r)
      added.push(r)
    }
    this.saved.rules[k] = list.slice(-RULES_MAX)
    this.write()
    return added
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

  /** Link a folder to the shown chat's project on this computer (null: unlink, back to the home folder). A folder that
   * is another project's linked folder, inside it or holds it is refused (two syncs would write the same files): the
   * other folder is returned, nothing changes and the pane's sync line says so (with Choose folder). */
  setProjectFolder(path: string | null): { overlap: string } | null {
    const p = this.project
    if (!p) return null
    const key = projectKey(this.team, p.id)
    if (path) {
      const overlap = this.overlapOf(this.team, p.id, path)
      if (overlap) { this.pickRefused = key; this.tell(); return { overlap } }
    }
    this.pickRefused = null
    if (path) this.saved.projects[projectKey(this.team, p.id)] = path
    else delete this.saved.projects[projectKey(this.team, p.id)]
    this.write()
    this.tell()
    return null
  }

  /** the project whose last folder pick was refused as overlapping (the pane's sync line says so until the next pick) */
  private pickRefused: string | null = null

  /** Another project's linked folder on this computer (any team) that is `folder`, is inside it or holds it, by real
   * paths; null: none. */
  private overlapOf(team: string, projectId: string, folder: string): string | null {
    const real = realFolder(folder)
    const mine = projectKey(team, projectId)
    for (const [k, f] of Object.entries(this.saved.projects)) {
      if (k !== mine && typeof f === 'string' && foldersMeet(realFolder(f), real)) return f
    }
    return null
  }

  // ------------------------------------------------------------ the folder sync (docs/decisions/20261202-folder-sync.md)

  private syncStore: SyncStore
  private syncs = new Map<string, FolderSync>()
  private syncReports = new Map<string, SyncReport>()
  /** GitHub-mode folders (docs/decisions/20261205-folder-sync-github.md) */
  private github: GitHubFolders
  /** folders (real paths) whose last server answer let this person switch the project to GitHub (the pane's quiet
   * line), and folders of a project nobody linked yet that a reader cannot link (the pane says an editor links first) */
  private canGitHub = new Set<string>()
  private editorFirst = new Set<string>()
  /** the pane's GitHub step is on the bar now (one at a time) */
  private choosingGitHub = false

  /** The folder sync of the shown chat's linked folder for this person, or why there is none: no project, no folder
   * chosen (never the home fallback), or a folder that is refused (the home folder, a drive root, app data, or a folder
   * that holds one of those). */
  private syncFor(team: string, me: string, http: SyncHttp | undefined): FolderSync | 'refused' | null {
    const p = this.project
    const f = this.folder()
    if (!p || !f.chosen || !http) return null
    const real = realFolder(f.path)
    if (syncRefusedFolder(real, { home: homedir(), userData: this.o.userData })) return 'refused'
    // linked before the check at the link (or another project linked it since): never two syncs on one folder
    if (this.overlapOf(team, p.id, real)) return 'refused'
    const key = `${team}/${me}/${p.id}`
    const id = `${key}\n${real}`
    let s = this.syncs.get(id)
    if (!s) {
      const words = this.o.syncWords?.() ?? { teamCopy: 'Team version', yourCopy: 'Your version', beforeLinking: (n: string) => `${n} (before linking)` }
      s = new FolderSync({
        key, root: real, store: this.syncStore, http, words,
        trash: this.o.trash ?? (async () => false),
        running: () => this.runningIn(real),
        tmpDir: join(this.o.userData, 'folder-sync', 'tmp'),
        ...(this.o.syncStableMs !== undefined ? { stableMs: this.o.syncStableMs } : {}),
      })
      this.syncs.set(id, s)
    }
    return s
  }

  /** AI runs between their received-code check and their line being typed (review of #1028 M4): their start folder
   * and `cd` targets (all: a target that cannot be told). A receive into a folder inside or above one of them holds
   * its code and deletes until the line is typed (then the tab itself runs there). */
  private pendingRuns = new Set<{ dirs: string[]; all: boolean }>()

  private pendingIn(root: string): boolean {
    for (const p of this.pendingRuns) if (p.all || p.dirs.some((d) => foldersMeet(d, root))) return true
    return false
  }

  /** Does any terminal tab that started in this folder, under it or in a folder that holds it run a process now, or does
   * an AI run wait to be typed there? Fail closed. */
  private async runningIn(root: string): Promise<boolean> {
    if (this.pendingIn(root)) return true
    const tabs = [...this.tabs.values()].filter((t) => t.exited === null && t.proc && foldersMeet(realFolder(t.cwd), root))
    let busy = false
    if (tabs.some((t) => !t.pid)) busy = true
    else if (tabs.length) busy = (await runningShells(tabs.map((t) => t.pid!))).size > 0
    // looked at again after the process table: a run registered meanwhile counts too
    return busy || this.pendingIn(root)
  }

  /** The received-code flags (by real path) a run reaches: a synced folder inside or above its start folder or one of
   * its `cd` targets, from any chat (review of #1028 H3). Null: none. */
  private flagsFor(dirs: readonly string[], all: boolean): { roots: string[]; files: string[] } | null {
    const hits = this.syncStore.flags.all().filter(([root]) => all || dirs.some((d) => foldersMeet(d, root)))
    if (!hits.length) return null
    return { roots: hits.map(([r]) => r), files: [...new Set(hits.flatMap(([, f]) => f.files))] }
  }

  /** One sync of the shown chat's folder; the pane's line follows its report. */
  private async syncRun(s: FolderSync, o: Parameters<FolderSync['sync']>[0]): Promise<SyncReport> {
    const r = await s.sync(o)
    this.syncReports.set(s.root, r)
    this.tell()
    return r
  }

  /** The sync's questions on the pane's bar (only a run's sync asks; the turn-start sync never does). */
  private syncAsker(call: { callId: string; shared?: { chat: string } }, key: string, me: string, folder: string): (a: SyncAsk) => Promise<SyncAnswer> {
    return async (a) => {
      const sync = a.kind === 'sync-first' ? { count: a.count, bytes: a.bytes, folder: a.folder } : a.kind === 'sync-both' ? { folder: a.folder, name: a.name } : { count: a.count, folder: a.folder }
      const said = await this.ask({ id: `a${++this.seq}`, callId: call.callId, key, person: me, kind: a.kind, command: `${a.kind}:${a.folder}:${'count' in a ? a.count : ''}`, folder: shortFolder(folder, homedir()), name: folderName(folder, realFolder(homedir())), offer: [], sync, ...(call.shared ? { shared: call.shared.chat } : {}), answer: () => {} })
      return said === 'ran' ? 'yes' : said === 'alt' && a.kind === 'sync-both' ? 'team' : said === 'declined' ? 'no' : 'none'
    }
  }

  /** The pane's GitHub line for the shown chat's folder (absent: not a GitHub-mode folder here). The repository is
   * named only for the person who set GitHub mode and for admins (the server sends it to no one else); others are told
   * whom to ask. The clone line shows while the folder is empty and the name is known. */
  private githubView(): TermGitHubView | undefined {
    const p = this.project
    const f = this.folder()
    if (!p || !f.chosen) return undefined
    const real = realFolder(f.path)
    const g = this.github.read(`${this.team}/${this.personOf(this.team)}/${p.id}`, real)
    if (!g) return undefined
    const [owner = '', name = ''] = (g.repo ?? '').split('/')
    return { repo: g.repo, linker: g.linker, clone: g.repo && folderEmpty(real) ? cloneLine(owner, name) : null, ...(g.gone ? { gone: true as const } : {}), ...(g.signedOut ? { signedOut: true as const } : {}), ...(g.mine ? { mine: true as const } : {}), ...(g.canReset ? { canReset: true as const } : {}) }
  }

  /** The server's answer as this computer keeps it (an older server's answer names the repository for everyone). */
  private static info(m: SyncMode): GitHubInfo | null {
    if (m.mode !== 'github') return null
    const repo = m.repo ? `${m.repo.owner}/${m.repo.name}` : null
    const id = m.setAt ?? repo
    return id ? { id, repo, mine: m.mine, linker: m.linker ?? null, ...(m.gone ? { gone: true as const } : {}), ...(m.signedOut ? { signedOut: true as const } : {}), ...(m.canReset ? { canReset: true as const } : {}) } : null
  }

  /** The team server's own sentence of a refusal (absent: no answer, or a body without one: the app says its own). */
  private static said(res: { status: number; body: any }): string | undefined {
    const m = res.status ? res.body?.error?.message : undefined
    return typeof m === 'string' && m.trim() ? m.trim().slice(0, 300) : undefined
  }

  /**
   * "Switch back to normal sync" on the GitHub line, for the owner and admins only (SyncMode.canReset): confirmed on the
   * bar first, then the admin reset (DELETE /api/admin/sync/github/:projectId; the server checks the role again). The
   * folder is Trina's sync again at the next run (howSynced forgets the GitHub state). A failure says so, with Try again.
   */
  async resetGitHub(team: string, me: string, http: SyncHttp | undefined): Promise<void> {
    const project = this.project
    const s = this.syncFor(team, me, http)
    if (!project || !s || s === 'refused' || !http || this.choosingGitHub || team !== this.team) return
    const pkey = `${team}/${me}/${project.id}`
    if (!this.github.read(pkey, s.root)?.canReset) return
    this.choosingGitHub = true
    try {
      const base = { callId: `pane-${++this.seq}`, key: this.key, person: me, folder: shortFolder(s.root, homedir()), name: folderName(s.root, realFolder(homedir())), offer: [] as string[], sync: { folder: project.name }, answer: () => {} }
      if (await this.ask({ ...base, id: `a${++this.seq}`, kind: 'sync-github', github: 'reset', command: `sync-github:reset:${project.id}` }) !== 'ran') return
      for (;;) {
        const r = await http.json('DELETE', `/api/admin/sync/github/${encodeURIComponent(project.id)}`).catch(() => ({ status: 0, body: null }))
        // 404: nothing to reset any more (another admin did it): the same end
        if (r.status === 204 || r.status === 200 || r.status === 404) { this.github.forget(pkey, s.root); return }
        const said = TerminalHost.said(r)
        if (await this.ask({ ...base, id: `a${++this.seq}`, kind: 'sync-github', github: 'error', ...(said ? { said } : {}), command: `sync-github:error:${project.id}` }) !== 'ran') return
      }
    } finally {
      this.choosingGitHub = false
      this.tell()
    }
  }

  /** The project's mode on the team server (null: an older server, or it could not be reached now). */
  private async syncModeOf(http: SyncHttp, chatId: string): Promise<SyncMode | null> {
    try {
      const r = await http.json('GET', `/api/sync/mode?chatId=${encodeURIComponent(chatId)}`)
      const m = r.status === 200 ? SyncMode.safeParse(r.body) : null
      return m?.success ? m.data : null
    } catch { return null }
  }

  /**
   * How the project keeps the shown chat's folder, asked of the team server at every run and turn start (GitHub mode,
   * docs/decisions/20261205-folder-sync-github.md). Nobody is asked: Trina's sync is the default. GitHub (set by an
   * editor from the pane's quiet line, useGitHub): Trina's sync never touches the folder and its commit is looked at. A
   * reader of a project nobody linked yet waits for an editor (no link; the pane says so). A server that does not answer:
   * a folder this computer knows as GitHub stays GitHub, else Trina's sync goes on as before.
   */
  private async howSynced(team: string, me: string, chatId: string, s: FolderSync, http: SyncHttp): Promise<{ kind: 'trina' | 'skip' } | { kind: 'github'; state: GitHubFolderState }> {
    const project = this.project
    if (!project) return { kind: 'trina' }
    const pkey = `${team}/${me}/${project.id}`
    const known = this.github.read(pkey, s.root)
    const mode = await this.syncModeOf(http, chatId)
    // no answer (refused, an older server, not reachable now): no quiet "use GitHub" link from an earlier answer either
    if (!mode) {
      this.canGitHub.delete(s.root)
      return known ? { kind: 'github', state: this.github.observe(pkey, s.root, known) } : { kind: 'trina' }
    }
    this.editorFirst.delete(s.root)
    if (mode.canChoose) this.canGitHub.add(s.root)
    else this.canGitHub.delete(s.root)
    const info = TerminalHost.info(mode)
    if (info) return { kind: 'github', state: this.github.observe(pkey, s.root, info) }
    // not GitHub (any more: an admin reset it): Trina's sync keeps the folder
    if (known) this.github.forget(pkey, s.root)
    if (mode.mode === 'none' && !mode.canChoose) { this.editorFirst.add(s.root); return { kind: 'skip' } }
    return { kind: 'trina' }
  }

  /**
   * The pane's quiet line "Developers can use a GitHub repository instead": the repository step on the bar for the shown
   * chat's folder. The person's own GitHub repositories (the server never uses a team connection), Connect GitHub, or
   * GitHub's page to let the app see one. When Trina's sync keeps the project now, the bar says it stops for everyone
   * and the request carries replaceTrina. Then the folder is a GitHub-mode folder on this computer at once.
   */
  async useGitHub(team: string, me: string, http: SyncHttp | undefined): Promise<void> {
    const project = this.project
    const chatId = this.chat
    const s = this.syncFor(team, me, http)
    if (!project || !chatId || !s || s === 'refused' || !http || this.choosingGitHub || team !== this.team) return
    this.choosingGitHub = true
    try {
      const mode = await this.syncModeOf(http, chatId)
      if (!mode?.canChoose) return
      const home = realFolder(homedir())
      const base = { callId: `pane-${++this.seq}`, key: this.key, person: me, folder: shortFolder(s.root, homedir()), name: folderName(s.root, home), offer: [] as string[], sync: { folder: project.name }, answer: () => {} }
      // a step that failed says so on the bar, in the server's words when it sent some, with Try again (never a bar
      // that closes or a button that does nothing)
      const failed = async (res: { status: number; body: any }) => {
        const said = TerminalHost.said(res)
        return await this.ask({ ...base, id: `a${++this.seq}`, kind: 'sync-github', github: 'error', ...(said ? { said } : {}), command: `sync-github:error:${project.id}` }) === 'ran'
      }
      for (;;) {
        const r = await http.json('GET', `/api/sync/github/repos?chatId=${encodeURIComponent(chatId)}`).catch(() => ({ status: 0, body: null }))
        const parsed = r.status === 200 ? SyncGitHubRepos.safeParse(r.body) : null
        const list = parsed?.success ? parsed.data : null
        if (!list) { if (await failed(r)) continue; return }
        if (list.state === 'not_connected' || !list.repos.length) {
          const empty = list.state === 'ok'
          const a = await this.ask({ ...base, id: `a${++this.seq}`, kind: 'sync-github', github: empty ? 'empty' : 'connect', command: `sync-github:${empty ? 'empty' : 'connect'}:${project.id}` })
          if (a !== 'ran') return
          if (empty) this.o.openExternal?.(list.state === 'ok' && list.installUrl ? list.installUrl : 'https://github.com/settings/installations')
          else this.o.openPage?.('/settings/connectors/github')
          return
        }
        const replace = mode.mode === 'trina'
        const pick: Ask = { ...base, id: `a${++this.seq}`, kind: 'sync-github', github: 'pick', repos: list.repos.map((x) => `${x.owner}/${x.name}`), ...(replace ? { replace } : {}), command: `sync-github:pick:${project.id}` }
        if (await this.ask(pick) !== 'ran' || !pick.picked) return
        const [owner, name] = pick.picked.split('/')
        const set = await http.json('POST', '/api/sync/github', { chatId, owner, repo: name, ...(replace ? { replaceTrina: true } : {}) }).catch(() => ({ status: 0, body: null }))
        const m = set.status === 200 ? SyncMode.safeParse(set.body) : null
        const info = m?.success ? TerminalHost.info(m.data) : null
        // refused (GitHub sign-in lapsed, another repository set meanwhile, GitHub not answering): said; Try again
        // starts from the list
        if (!info) { if (await failed(set)) continue; return }
        this.canGitHub.delete(s.root)
        this.github.observe(`${team}/${me}/${project.id}`, s.root, info)
        return
      }
    } finally {
      this.choosingGitHub = false
      this.tell()
    }
  }

  /** The pane's folder sync line for the shown chat (absent: no synced folder). */
  private syncView(): TermSyncView | undefined {
    const p = this.project
    const f = this.folder()
    if (!p) return undefined
    const base0 = { folder: '', at: null, unsent: 0, held: 0, media: 0, problems: [], badNames: [], caseClash: [], readOnly: false, leftOut: [], trashed: 0, combine: 0, notDeleted: 0, localOnly: 0, onlineOnly: [], limitedHere: [] }
    // the folder just chosen overlaps another project's: nothing was linked
    if (this.pickRefused === projectKey(this.team, p.id)) return { ...base0, state: 'off', off: 'overlap' }
    // the folder chosen for this project is gone (moved, deleted, a drive unplugged): said, with Choose folder
    if (!f.chosen) return this.saved.projects[projectKey(this.team, p.id)] ? { ...base0, state: 'off', off: 'missing' } : undefined
    const real = realFolder(f.path)
    const base = base0
    // a cloud app's folder (iCloud Drive, ~/Library/CloudStorage: Dropbox, OneDrive, Google Drive on a Mac) has its own words
    if (syncRefusedFolder(real, { home: homedir(), userData: this.o.userData })) return { ...base, state: 'off', off: cloudFolder(real, homedir()) ? 'cloud' : 'refused' }
    if (this.overlapOf(this.team, p.id, real)) return { ...base, state: 'off', off: 'overlap' }
    const s = [...this.syncs.values()].find((x) => x.root === real)
    if (!s) return undefined
    const r = this.syncReports.get(real)
    const view: TermSyncView = { ...base, state: !r ? (s.linked ? 'synced' : 'waiting') : r.outcome === 'combine' ? 'synced' : r.outcome, folder: s.teamFolder, at: s.lastSync, unsent: r?.unsent ?? 0, held: s.heldCount, media: s.media.length, problems: (r?.problems ?? []).slice(0, 5), badNames: (r?.badNames ?? []).slice(0, 5), caseClash: (r?.caseClash ?? []).slice(0, 5), readOnly: !s.canSend, leftOut: s.leftOut.slice(0, 5), trashed: r?.trashed ?? 0, combine: r?.combine.length ?? s.combineWaiting.length, notDeleted: r?.notDeleted ?? 0, localOnly: r?.localOnly ?? 0, onlineOnly: (r?.onlineOnly ?? []).slice(0, 5), limitedHere: (r?.limitedHere ?? []).slice(0, 5), ...(r?.full ? { full: r.full } : {}) }
    if (r?.outcome === 'off' && r.off) view.off = r.off
    if (r?.outcome === 'off' && r.message) view.message = r.message
    if (r?.outcome === 'off' && r.off === 'not_linked') view.state = 'waiting'
    // GitHub mode: the quiet line for an editor; a reader of a project nobody linked yet waits for an editor
    if (this.canGitHub.has(real)) view.canGitHub = true
    if (this.editorFirst.has(real) && !s.linked) view.editorFirst = true
    return view
  }

  /** The pane's Get button: fetch the videos, pictures and large files that are only on the team. */
  async syncGetMedia(team: string, me: string, http: SyncHttp | undefined): Promise<number> {
    const s = this.syncFor(team, me, http)
    if (!s || s === 'refused' || !s.linked) return 0
    const n = await s.getMedia()
    this.tell()
    return n
  }

  /** The turn-start sync (BrowserCall FOLDER_SYNC_CALL): before the AI starts, for the chat the window shows. No
   * question is put on the bar (a first link or a large delete waits for the run's own sync). */
  async turnSync(team: string, me: string, call: { callId: string; chatId: string; turnId: string; user?: string }, http: SyncHttp | undefined): Promise<BrowserResult> {
    const done = (ok: boolean, text: string): BrowserResult => ({ callId: call.callId, ok, content: [{ type: 'text', text }], ...(ok ? {} : { error: text }) })
    if (call.user !== undefined && call.user !== me) return done(false, 'another person')
    if (!this.available || call.chatId !== this.chat || team !== this.team) return done(false, 'not shown')
    const s = this.syncFor(team, me, http)
    if (!s || s === 'refused') { this.tell(); return done(false, 'not linked') }
    // a GitHub-mode folder is never kept by Trina's sync (and a reader of a project nobody linked waits for an editor)
    const how = http ? await this.howSynced(team, me, call.chatId, s, http) : { kind: 'trina' as const }
    this.tell()
    if (how.kind === 'github') return done(false, 'github')
    if (how.kind === 'skip') return done(false, 'not linked')
    const r = await this.syncRun(s, { chatId: call.chatId, turnId: call.turnId, retryMs: 8000 })
    return r.outcome === 'synced' ? done(true, `synced: got ${r.received}, sent ${r.sent}`) : done(false, `not synced (${r.outcome}${r.off ? `: ${r.off}` : ''})`)
  }

  /** After an AI run in a synced folder: send now, and again when the tab is back at its prompt. Not on terminal_read
   * or terminal_stop: the next sync moment sends what changed since. */
  private sendAfterRun(tab: Tab, sync: FolderSync, chatId: string, turnId?: string) {
    tab.sendWhenIdle = { sync, chatId, ...(turnId ? { turnId } : {}) }
    void this.syncRun(sync, { chatId, ...(turnId ? { turnId } : {}), sendOnly: true, retryMs: 60_000 }).catch(() => {})
  }

  /** The tab printed: a moment later, is it back at its prompt (nothing runs in it)? Then send once. */
  private idleSoon(tab: Tab) {
    if (!tab.sendWhenIdle && !tab.whenIdle) return
    clearTimeout(tab.idleCheck)
    tab.idleCheck = setTimeout(() => {
      const w = tab.sendWhenIdle
      const g = tab.whenIdle
      if (!w && !g) return
      const idle = tab.exited !== null || !tab.pid ? Promise.resolve(tab.exited !== null) : runningShells([tab.pid]).then((b) => b.size === 0)
      void idle.then((yes) => {
        if (yes && g && tab.whenIdle === g) { tab.whenIdle = undefined; try { g() } catch { /* the next look sees it */ } }
        if (!w || !yes || tab.sendWhenIdle !== w) return
        tab.sendWhenIdle = undefined
        void this.syncRun(w.sync, { chatId: w.chatId, ...(w.turnId ? { turnId: w.turnId } : {}), sendOnly: true, retryMs: 60_000 }).catch(() => {})
      })
    }, 1500)
  }

  state(): TermState {
    const key = this.key
    // the question on the bar: when it was first shown (an answer that comes sooner is not taken: answer())
    const tabs: TermTabView[] = [...this.tabs.values()].filter((t) => t.key === key).map((t) => ({ id: t.id, title: t.title, by: t.by, typed: t.typed, exited: t.exited, ...(t.rule ? { rule: t.rule } : {}) }))
    const a = this.asks[0]
    if (a && a.shownAt === undefined) a.shownAt = Date.now()
    const person = this.personOf(this.team)
    const active = this.active.get(key)
    const f = this.folder()
    return {
      open: this.open,
      place: this.place,
      available: this.available,
      chat: this.chat,
      folder: shortFolder(f.path, homedir()),
      project: this.project?.name ?? null,
      ...(this.project?.chat ? { chatFolder: true } : {}),
      chosen: f.chosen,
      tabs,
      active: active && this.tabs.has(active) ? active : (tabs.at(-1)?.id ?? null),
      known: [...this.tabs.keys()],
      ask: a ? { id: a.id, kind: a.kind, command: a.command, folder: a.folder, name: a.name, otherChat: a.key !== key, offer: a.offer, ...(a.why ? { why: a.why } : {}), ...(a.shared ? { shared: a.shared } : {}), ...(a.sync ? { sync: a.sync } : {}), ...(a.pulled ? { pulled: a.pulled, ...(a.pulledWas ? { pulledWas: a.pulledWas } : {}) } : {}), ...(a.github ? { github: a.github } : {}), ...(a.said ? { said: a.said } : {}), ...(a.repos ? { repos: a.repos } : {}), ...(a.replace ? { replace: true } : {}), ...(a.pulledGit ? { pulledGit: true } : {}) } : null,
      rules: person === NOBODY ? [] : this.rules(this.team, person).map((r) => ({ id: r.id, pattern: r.pattern, folder: shortFolder(r.folder, homedir()), name: folderName(r.folder, realFolder(homedir())) })),
      // a GitHub-mode folder has no Trina sync line (main/sync/github.ts)
      ...(() => { const g = this.githubView(); if (g) return { github: g }; const v = this.syncView(); return v ? { sync: v } : {} })(),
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
  newTab(by: TermOwner, cols = 80, rows = 24, key = this.key, at?: string, o: { noClick?: boolean } = {}): string | null {
    if (!this.available || !this.o.helper) return null
    const id = `t${++this.seq}`
    const cwd = at ?? (key === this.key ? this.folder().path : homedir())
    let argv = this.shellArgv(by)
    let startIn = cwd
    const base = shellEnv(process.env, { platform: process.platform, program: this.o.program, version: this.o.version })
    let env = by === 'ai' ? aiTabEnv(base, { noClick: o.noClick === true }) : base
    // the AI's tab: the person's startup files, never their prompt or its hooks (common/terminal-ai-shell.ts)
    let seal: { token: string; file: string } | undefined
    if (by === 'ai' && !this.o.testShell && process.platform !== 'win32' && aiShellKind(argv[0] ?? '')) {
      const started = this.aiShell(argv[0] ?? '', env, cwd, id, o.noClick === true)
      // never the person's plain shell, with its prompt, in the project folder instead (fourth review of #1035)
      if (!started) return null
      argv = started.argv; env = started.env; startIn = started.cwd
      seal = { token: started.token, file: started.seal }
    }
    const tab: Tab = { id, key, title: shellName(argv[0]), argv0: argv[0], by, typed: false, exited: null, proc: null, pid: null, decoder: new StringDecoder('utf8'), tail: new TailText(), screen: new TermScreen(cols, rows), cols, rows, cwd, ...(seal ? { sealToken: seal.token, sealFile: seal.file, sealed: false, sealTail: '' } : {}) }
    this.tabs.set(id, tab)
    // a tab the AI opens is not put in front of the person's own tab
    if (by === 'person' || !this.active.has(key)) this.active.set(key, id)
    try {
      const proc = spawn(this.o.helper, ['-cols', String(cols), '-rows', String(rows), '-cwd', startIn, '--', ...argv], {
        cwd: startIn,
        env,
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
        if (tab.sealFile) for (const f of [tab.sealFile, `${tab.sealFile}.t`]) try { unlinkSync(f) } catch { /* gone already */ }
        if (tab.exited === null) {
          tab.exited = -1
          if (this.tabs.has(tab.id)) this.tell()
        }
        this.idleSoon(tab)
      })
    } catch (e) {
      this.output(tab, `\r\n[${(e as Error).message}]\r\n`)
    }
    debug('terminal tab', id, by)
    this.tell()
    return id
  }

  /** the shell a new tab starts (the rules read the POSIX family and Windows PowerShell); the AI's tabs on Windows
   * start it with -NoProfile */
  private aiShellDir: string | null = null

  /** zsh or bash for an AI tab with a plain prompt and the tab's seal script (null: this shell cannot be) */
  private aiShell(argv0: string, env: Record<string, string>, folder: string, id: string, noClick: boolean): { argv: string[]; env: Record<string, string>; cwd: string; token: string; seal: string } | null {
    const kind = aiShellKind(argv0)
    if (!kind) return null
    try {
      // our folder, made again when it went missing (a temp-folder cleaner), its files written fresh each time
      if (!this.aiShellDir || !existsSync(this.aiShellDir)) this.aiShellDir = realpathSync(mkdtempSync(join(tmpdir(), 'mycel-ai-shell-')))
      writeAiShellFiles(this.aiShellDir)
      const git = noClick ? Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('GIT_'))) : null
      const token = randomBytes(16).toString('hex')
      const seal = join(this.aiShellDir, `seal-${process.pid}-${id}-${randomBytes(4).toString('hex')}.sh`)
      writeFileSync(seal, aiSealScript(kind, folder, git, token, env.GIT_CEILING_DIRECTORIES, this.aiShellDir), { mode: 0o600, flag: 'wx' })
      const started = aiShellStart(argv0, env, this.aiShellDir, seal)
      return started ? { ...started, token, seal } : null
    } catch {
      return null
    }
  }

  /** Can an AI tab of this shell run a line with no click (a plain prompt, no hook of the person's startup files)? */
  aiShellSealed(): boolean {
    if (this.o.testShell) return true
    if (process.platform === 'win32') return true
    return aiShellKind(this.shellArgv('ai')[0] ?? '') !== null
  }

  shellArgv(by: TermOwner = 'person'): string[] {
    return this.o.testShell ? [this.o.testShell] : shellCommand(process.platform, process.env, safeAccountShell(), { ai: by === 'ai' })
  }

  private frame(tab: Tab, type: string, data: Uint8Array) {
    if (type === 'o') this.output(tab, tab.decoder.write(Buffer.from(data)))
    else if (type === 'p') tab.pid = Number(Buffer.from(data).toString()) || null
    else if (type === 'x') {
      tab.exited = Number(Buffer.from(data).toString())
      if (!Number.isFinite(tab.exited)) tab.exited = -1
      this.tell()
      this.idleSoon(tab)
    } else if (type === 'e') this.output(tab, `\r\n[${Buffer.from(data).toString()}]\r\n`)
  }

  private output(tab: Tab, s: string) {
    if (!s) return
    if (tab.sealToken && !tab.sealed) {
      // the end of the output that could be the start of the marker is held back until the next read, so a marker
      // split over two reads is found and never reaches the tail or the screen
      const got = takeSealMark(tab.sealTail ?? '', s, sealMark(tab.sealToken))
      tab.sealTail = got.held
      s = got.out
      if (got.sealed) {
        tab.sealed = true
        if (tab.sealFile) for (const f of [tab.sealFile, `${tab.sealFile}.t`]) try { unlinkSync(f) } catch { /* gone already */ }
      }
      if (!s) return
    }
    tab.tail.push(s)
    tab.screen.write(s)
    tab.outputAt = Date.now()
    this.o.send('term:data', { id: tab.id, data: s })
    this.idleSoon(tab)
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
    tab.screen.resize(cols, rows)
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
    tab.screen.dispose()
    const p = tab.proc
    if (!p) return
    try {
      p.stdin.write(encodeFrame('c'))
      p.stdin.end()
    } catch {}
  }

  // ------------------------------------------------------------ the AI's tools (docs/decisions/20261130-desktop-terminal-ai.md)

  private asks: Ask[] = []
  private done = new Map<string, Promise<BrowserResult>>()

  /** A terminal tool call from the open team's page (main.ts bridge:browser-run), for the person the app itself checked
   * is signed in to that team (`me`). Each call runs once per team and person. */
  aiCall(team: string, me: string, call: AiCall, io?: TeamIo, http?: SyncHttp): Promise<BrowserResult> {
    const once = `${team}/${me}/${call.callId}`
    const had = this.done.get(once)
    if (had) return had
    const p = this.aiRun(team, me, call, io, http).catch((e): BrowserResult => ({ callId: call.callId, ok: false, content: [], error: String((e as Error)?.message ?? e).slice(0, 500), terminal: { outcome: 'error' } }))
    this.done.set(once, p)
    if (this.done.size > 200) this.done.delete(this.done.keys().next().value!)
    return p
  }

  /** The call was stopped (the answer was stopped): its question goes away as a no. */
  cancel(callId: string) {
    for (const a of [...this.asks]) if (a.callId === callId) a.answer('cancelled')
  }

  /**
   * The person's answer on the pane's own bar (main.ts fromTerm only). Taken only for the question on the bar, with the
   * exact line the bar showed (`shown`), once it has been shown for a moment: a double-click on Run cannot answer the next
   * queued line that took the first one's place under the pointer (client review D1), and a press within a second of the
   * question showing is not taken. `always`: the rules the bar showed under "Always allow", exactly; they are kept only
   * when they are the ones this question offers.
   */
  answer(id: string, yes: boolean, shown: unknown, always?: unknown) {
    const a = this.asks[0]
    if (!askAnswerable(a, id, shown, Date.now()) || !a!.shownAt || Date.now() - a!.shownAt < ASK_SETTLE_MS) {
      debug('terminal answer not taken', id)
      return
    }
    // GitHub mode's repository list says yes only with the repository picked (pickRepo)
    if (yes && a!.kind === 'sync-github' && a!.github === 'pick') return
    if (always !== undefined) {
      if (!yes || !Array.isArray(always) || !a!.offer.length || always.length !== a!.offer.length || always.some((x, i) => x !== a!.offer[i])) return
      a!.always = true
    }
    a!.answer(yes ? 'ran' : 'declined')
  }

  /** "Use the team's files" on the sync-both question (its own button; Not now is the bar's No). Taken as answer() is. */
  answerAlt(id: string, shown: unknown) {
    const a = this.asks[0]
    if (!a || a.kind !== 'sync-both' || !askAnswerable(a, id, shown, Date.now()) || !a.shownAt || Date.now() - a.shownAt < ASK_SETTLE_MS) return
    a.answer('alt')
  }

  /** GitHub mode's repository list: the person picked one (`full`: "owner/name", one of the list the bar showed) and
   * pressed Use this repository. Taken as answer() takes a press. */
  pickRepo(id: string, shown: unknown, full: unknown) {
    const a = this.asks[0]
    if (!a || a.kind !== 'sync-github' || a.github !== 'pick' || typeof full !== 'string' || !a.repos?.includes(full)) return
    if (!askAnswerable(a, id, shown, Date.now()) || !a.shownAt || Date.now() - a.shownAt < ASK_SETTLE_MS) return
    a.picked = full
    a.answer('ran')
  }

  /** Put a question on the pane's bar and wait for the person's answer (or no answer in ASK_WAIT_MS). */
  private ask(ask: Ask): Promise<Answer> {
    return new Promise<Answer>((resolve) => {
      const timer = setTimeout(() => ask.answer('timeout'), ASK_WAIT_MS)
      ask.answer = (y: Answer) => {
        clearTimeout(timer)
        const i = this.asks.indexOf(ask)
        if (i < 0) return
        this.asks.splice(i, 1)
        this.tell()
        resolve(y)
      }
      this.asks.push(ask)
      // the question is on the pane's bar: the pane opens (without a tab of the person's) and comes to the front
      this.o.asking?.()
      if (!this.open) this.setOpen(true, { noTab: true })
      else this.tell()
    })
  }

  private async aiRun(team: string, me: string, call: AiCall, io?: TeamIo, http?: SyncHttp): Promise<BrowserResult> {
    const k = personKey(team, me)
    // what happened goes back with the text, for the team's audit log (never the tab's output); rules removed since this
    // person's last result go once with it
    const result = (text: string, ok: boolean, outcome: TerminalOutcome, extra: { tab?: string; tabBy?: TermOwner; rule?: string; added?: TermRule[]; sync?: SyncReport | null; by?: 'rule' | 'read-only' | 'verdict' | 'person' } = {}): BrowserResult => {
      const removed = this.removed.get(k)
      this.removed.delete(k)
      return {
        callId: call.callId, ok, content: [{ type: 'text', text }], ...(ok ? {} : { error: text }),
        terminal: {
          outcome, ...(extra.tab ? { tab: extra.tab } : {}), ...(extra.tabBy ? { tabBy: extra.tabBy } : {}), ...(extra.rule ? { rule: extra.rule.slice(0, 1000) } : {}), ...(extra.by ? { by: extra.by } : {}),
          ...(extra.added?.length ? { added: extra.added.map((r) => ({ pattern: r.pattern, folder: shortFolder(r.folder, homedir()) })) } : {}),
          ...(removed?.length ? { removed: removed.map((r) => ({ pattern: r.pattern, folder: shortFolder(r.folder, homedir()) })) } : {}),
          ...(extra.sync ? { sync: { got: extra.sync.received, sent: extra.sync.sent, ...(extra.sync.outcome === 'offline' ? { offline: true as const } : {}), ...(extra.sync.combine.length ? { combine: extra.sync.combine.slice(0, 20) } : {}) } } : {}),
        },
      }
    }
    // the call is for the person signed in to this team on this computer, never another one (checked first)
    if (call.user !== undefined && call.user !== me) return result('Not done: this computer is signed in as another person.', false, 'refused')
    if (!this.available) return result('There is no terminal in this desktop app (a store build).', false, 'error')
    if (this.personOf(team) !== me) this.setPerson(team, me)
    const parsed = parseTerminalToolInput(call.tool, call.args)
    if (!parsed.ok) return result(parsed.error, false, 'error')
    const key = chatKey(team, me, call.chatId)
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
      return result(`${list()}\n${asTerminalData(view(tab), await tab.screen.lines(c.input.lines ?? 200))}`, true, 'read', { tab: tab.id, tabBy: tab.by })
    }
    if (c.tool === 'terminal_stop') {
      const tab = tabs.find((t) => t.id === c.input.tab)
      if (!tab) return result(`No tab ${c.input.tab} in this chat. ${list()}`, false, 'error', { tab: c.input.tab })
      if (tab.by !== 'ai') return result('Not done: this is the user\'s own tab. Only tabs you opened with terminal_run can be stopped; ask the user to stop it.', false, 'refused', { tab: tab.id, tabBy: tab.by })
      if (tab.typed) return result('Not done: the user typed in this tab, so it is theirs now. Ask the user to stop it.', false, 'refused', { tab: tab.id, tabBy: tab.by })
      if ((c.input.action ?? 'interrupt') === 'close') {
        this.close(tab.id)
        return result(`Tab ${tab.id} closed; its processes ended.`, true, 'closed', { tab: tab.id, tabBy: tab.by })
      }
      tab.proc?.stdin.write(encodeFrame('d', Buffer.from('\u0003')))
      await settle(tab, 600, 2000)
      return result(`Ctrl-C sent to tab ${tab.id}.\n${asTerminalData(view(tab), await tab.screen.lines(20))}`, true, 'interrupted', { tab: tab.id, tabBy: tab.by })
    }
    if (c.tool === 'terminal_files') {
      // copies between the team and the chat's folder: asked every time on the pane's bar, never covered by a rule
      // (docs/decisions/20261201-terminal-shared-heavy-jobs.md)
      if (!io) return result('This desktop app window cannot reach the team server for files.', false, 'error')
      // a call that does not name its person cannot be checked: no files (security review of #918)
      if (call.user === undefined) return result('Not copied: this request does not say whom it is for (the team server is older than this app).', false, 'refused')
      const folder = realFolder(key === this.key ? this.folder().path : homedir())
      const home = realFolder(homedir())
      // never the home folder (a chat with no folder linked): `out` could send the person's keychains, cookies or keys,
      // `in` would drop files there (security review of #919; the read-only set stays out of it for the same reason)
      if (folder === home) return result('Not copied: this chat has no folder on the computer, only the home folder. Ask the user to link a folder first (the folder button of the terminal pane, in a chat of a project), then copy into or out of that folder.', false, 'guard')
      if (underAppData(folder)) return result('Not copied: the folder linked to this chat is inside the apps\' own data on this computer (keychains, cookies, settings). Ask the user to link a project folder instead.', false, 'guard')
      const shared = call.shared?.chat
      const base = { id: `a${++this.seq}`, callId: call.callId, key, person: me, folder: shortFolder(folder, homedir()), name: folderName(folder, home), offer: [] as string[], ...(shared ? { shared } : {}), answer: () => {} }
      if ('in' in c.input) {
        const list = c.input.in
        const names = list.map((f) => safeFileName(f.name))
        const bad = names.findIndex((n) => !n)
        if (bad >= 0) return result(`Not copied: "${list[bad]!.name}" is not a name a file may have here (a hidden file, node_modules or .git). Nothing was copied.`, false, 'guard')
        const said = await this.ask({ ...base, kind: 'in', command: names.join('\n') } as Ask)
        if (said !== 'ran') return result(said === 'timeout' ? 'The user did not answer within 3 minutes, so nothing was copied.' : said === 'cancelled' ? 'The answer was stopped, so nothing was copied.' : 'The user did not allow copying these files, so nothing was copied.', false, said === 'timeout' ? 'timeout' : said === 'cancelled' ? 'cancelled' : 'declined')
        const done: string[] = []
        for (let i = 0; i < list.length; i++) {
          const f = list[i]!
          let bytes: Uint8Array
          try {
            const res = await io.get(`${BROWSER_UPLOAD_PATH}/${encodeURIComponent(f.ticket)}`)
            if (!res.ok) throw new Error(String(res.status))
            bytes = new Uint8Array(await res.arrayBuffer())
          } catch {
            return result(`"${f.name}" could not be fetched from the team server${done.length ? ` (copied before it: ${done.join(', ')})` : ''}. Call terminal_files again.`, false, 'error')
          }
          if (bytes.length !== f.size || createHash('sha256').update(bytes).digest('hex') !== f.sha256) return result(`"${f.name}" did not arrive as the server sent it; it was not copied.`, false, 'error')
          const wrote = writeNew(folder, names[i]!, bytes)
          if (!wrote) return result(`"${f.name}" could not be written in ${shortFolder(folder, homedir())}${done.length ? ` (copied before it: ${done.join(', ')})` : ''}.`, false, 'error')
          done.push(wrote)
        }
        return result(`Copied ${done.length} file${done.length === 1 ? '' : 's'} into ${shortFolder(folder, homedir())}: ${done.join(', ')}. Use these names in terminal_run.`, true, 'copied')
      }
      const list = c.input.out
      const files: { path: string; abs: string; size: number }[] = []
      for (const f of list) {
        const abs = outFile(folder, f.path)
        if (!abs) return result(`Not copied: "${f.path}" is not a file inside ${shortFolder(folder, homedir())} (outside it, through a symlink, a hidden file, node_modules or .git, or not there). Nothing was copied.`, false, 'guard')
        const st = lstatSync(abs)
        // a hard link to a file elsewhere (two or more links): refused before the question too
        if (st.nlink !== 1) return result(`Not copied: "${f.path}" is a hard link to a file that may live outside the folder. Nothing was copied.`, false, 'guard')
        const size = st.size
        if (size > TERMINAL_FILES_OUT_MAX_BYTES) return result(`Not copied: "${f.path}" is larger than ${Math.round(TERMINAL_FILES_OUT_MAX_BYTES / 1e6)} MB. Nothing was copied.`, false, 'guard')
        files.push({ path: f.path, abs, size })
      }
      const said = await this.ask({ ...base, kind: 'out', command: files.map((f) => f.path).join('\n') } as Ask)
      if (said !== 'ran') return result(said === 'timeout' ? 'The user did not answer within 3 minutes, so nothing was copied.' : said === 'cancelled' ? 'The answer was stopped, so nothing was copied.' : 'The user did not allow sending these files, so nothing was copied.', false, said === 'timeout' ? 'timeout' : said === 'cancelled' ? 'cancelled' : 'declined')
      const sent: string[] = []
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!
        // read again now, the same checks (the file may have changed while the question waited)
        const abs = outFile(folder, f.path)
        let bytes: Buffer
        try {
          if (!abs) throw new Error('gone')
          bytes = readOneLink(abs, TERMINAL_FILES_OUT_MAX_BYTES)
          const res = await io.put(`${TERMINAL_FILES_PATH}/${encodeURIComponent(list[i]!.ticket)}`, bytes, call.window)
          if (!res.ok) throw new Error(String(res.status))
          const got = TerminalFileReceived.safeParse(await res.json())
          if (!got.success || got.data.size !== bytes.length || got.data.sha256 !== createHash('sha256').update(bytes).digest('hex')) throw new Error('changed')
        } catch {
          return result(`"${f.path}" could not be sent to the team server${sent.length ? ` (sent before it: ${sent.join(', ')})` : ''}.`, sent.length > 0, sent.length ? 'copied' : 'error')
        }
        sent.push(f.path)
      }
      return result(`Sent ${sent.length} file${sent.length === 1 ? '' : 's'}: ${sent.join(', ')}.`, true, 'copied')
    }
    // terminal_run: one line, checked; then the person's rules, else their yes on the pane's own bar
    const command = c.input.command
    const guard = checkCommand(command, { shell: process.platform === 'win32' && !this.o.testShell ? 'powershell' : 'posix' })
    if (!guard.ok) return result(`Not run: ${guard.reason}. Send one plain command line.`, false, 'guard')
    // the folder, resolved once: what the rules are matched against, what the bar shows and where the tab starts
    const folder = realFolder(key === this.key ? this.folder().path : homedir())
    const home = realFolder(homedir())
    const shell = shellKind(this.shellArgv('ai')[0] ?? '')
    // the folder sync, before the Run question and the rule match: send, then receive (the app's own action, never a
    // run: no rule, no Always). Text conflicts: nothing is typed; the AI combines first.
    const linked = key === this.key && call.user !== undefined ? this.syncFor(team, me, http) : null
    let sync = linked && linked !== 'refused' ? linked : null
    // GitHub mode (docs/decisions/20261205-folder-sync-github.md): how the project keeps the folder, asked at every run
    // (an editor may have switched it, an admin may have reset it); a GitHub-mode folder is never touched by Trina's sync
    let github: GitHubFolderState | null = null
    const githubKey = this.project ? `${team}/${me}/${this.project.id}` : ''
    if (sync && http) {
      const how = await this.howSynced(team, me, call.chatId, sync, http)
      if (how.kind === 'github') github = how.state
      if (how.kind !== 'trina') sync = null
      this.tell()
    }
    const repoWords = github?.repo ? `the GitHub repository ${github.repo}` : 'a GitHub repository'
    if (github && folderEmpty(folder)) {
      return result(github.repo
        ? `Not run: nothing was typed. This folder uses ${repoWords} and is still empty. The user copies the clone line shown in the terminal pane and runs it in their own tab (GitHub's sign-in stays theirs); then call terminal_run again.`
        : `Not run: nothing was typed. This folder uses a GitHub repository and is still empty. The user asks ${github.linker ?? 'an editor of this project'} for the repository, clones it into this folder in their own tab, then call terminal_run again.`, false, 'guard')
    }
    let synced: SyncReport | null = null
    if (sync) {
      synced = await this.syncRun(sync, { chatId: call.chatId, ...(call.turnId ? { turnId: call.turnId } : {}), ask: this.syncAsker(call, key, me, folder), retryMs: 60_000 })
      if (synced.outcome === 'combine') {
        const list = synced.combine.slice(0, 20).join(', ')
        return result(`Not run: nothing was typed. The team changed these files too, so the two versions must be combined first: ${list}. Read each one at chat:sync/ (the file with both versions marked), write the combined file into the team folder with your edit tool, then call terminal_run again; the next sync brings the combined files to the computer.`, false, 'guard', { sync: synced })
      }
    }
    // received code since the person's last run (decision 12, C1): asked, never Always, the line on the question. Every
    // synced folder this run reaches counts, whichever chat synced it (H3); from this check until the line is typed a
    // receive into those folders holds its code (M4)
    const cds = cdTargets(command, folder, home)
    const pending = { dirs: [folder, ...(cds ?? [])], all: cds === null }
    this.pendingRuns.add(pending)
    try {
      return await this.runChecked(team, me, call, key, command, folder, home, shell, sync, synced, pending, github ? { state: github, key: githubKey, words: repoWords } : null, result)
    } finally {
      this.pendingRuns.delete(pending)
    }
  }

  /** terminal_run after the sync: the received-code check, the rules or the person's click, the line typed. */
  private async runChecked(team: string, me: string, call: AiCall, key: string, command: string, folder: string, home: string, shell: ReturnType<typeof shellKind>, sync: FolderSync | null, synced: SyncReport | null, pending: { dirs: string[]; all: boolean }, gh: { state: GitHubFolderState; key: string; words: string } | null, result: (text: string, ok: boolean, outcome: TerminalOutcome, extra?: { tab?: string; tabBy?: TermOwner; rule?: string; added?: TermRule[]; sync?: SyncReport | null; by?: 'rule' | 'read-only' | 'verdict' | 'person' }) => BrowserResult): Promise<BrowserResult> {
    const github = gh?.state ?? null
    const githubKey = gh?.key ?? ''
    // a GitHub-mode folder's received commits are a flag in the same store, by its real path (main/sync/github.ts)
    const flagged = this.flagsFor(pending.dirs, pending.all)
    const pulled = flagged?.files ?? null
    // the question says "new commits" when the GitHub-mode folder of this chat is one of the flagged folders
    const pulledGit = !!github && !!flagged?.roots.includes(github.root)
    // GitHub mode: a line that brings commits or their files in is received code once it ran, whatever HEAD says (H1)
    // (and in a folder Trina's sync keeps: a git repository there brings commits in the same ways; Auto mode plan,
    // Decisions 3: fetch then merge, pull, rebase, switch or checkout of a fetched ref, stash pop/apply, am, submodule)
    // (b2: any git subcommand not known to leave the commits alone counts: aliases, `-c alias.…`, jj, a ref written out)
    const moves = (!!github || !!sync) && movesCodeStrict(command)
    // GitHub mode and synced folders: a line that brings in commits and then runs something never runs on a rule and
    // gets no Always
    const gitLine = (!!github || !!sync) && pullsThenRuns(command)
    // the team's Always switch off: no rule of the person's holds (Claude Code's read-only set still does)
    // a call that does not say whom it is for (a server before this version): the person check cannot be made, so
    // nothing runs without a click, no rule and no read-only set, and no Always is offered (security review of #918)
    const unchecked = call.user === undefined
    // Auto mode (common/terminal-auto.ts): in this computer's own 자동 only exact rules count (every ` *` rule goes to the
    // review); a verdict runs with no click only below the floors
    const mode = unchecked ? 'ask' : this.autoMode(team, me)
    const allRules = call.alwaysOff || unchecked ? [] : this.rules(team, me)
    const rules = mode === 'auto' ? exactOnly(allRules) : allRules
    let decision: ReturnType<typeof decide> = unchecked ? { kind: 'ask', offer: [], why: 'person' } : decide({ command, folder, home, platform: process.platform, shell, rules })
    const floor = mode === 'auto' && call.auto ? autoFloor(command, folder, home, shell) : null
    const onVerdict = verdictRuns({ mode, verdict: call.auto?.verdict === 'allowed', floor, pulled: !!pulled, gitLine, unchecked })
    // a shell whose prompt cannot be kept plain (not zsh or bash): its prompt could run the folder's git, so nothing
    // runs there with no click (third review of #1035)
    if (decision.kind === 'allow' && !decision.rules.length && !this.aiShellSealed()) decision = { kind: 'ask', offer: [], why: 'platform' }
    let rule: string | undefined
    let added: TermRule[] | undefined
    /** Auto mode's verdict let it run with no click */
    let byVerdict = false
    /** the person's click on the bar: Run, or Always allow (with the rules it kept) */
    let approved: { always: string[] } | undefined
    let tab!: Tab
    // (twice at most: a no-click run whose tab cannot prove its seal is asked, then started again)
    for (;;) {
      if (decision.kind === 'allow' && !pulled && !gitLine) {
        rule = decision.rules.map((r) => r.pattern).join(' | ') || 'read-only'
      } else if (onVerdict && !byVerdict) {
        // step 4: the review let it through, this computer is in 자동, no floor: no click (a clicked or Always-allowed
        // run's hooks stay on, as in Claude Code: it is not a read-only no-click run)
        rule = undefined
        byVerdict = true
      } else {
        rule = undefined
        // while received code waits for a click: no Always on any question (a rule made now would let the next pulled
        // change run with no click)
        const offer = call.alwaysOff || pulled || gitLine || decision.kind === 'allow' ? [] : decision.offer.slice(0, OFFER_MAX)
        const why: NoAlways | 'off' | 'pulled' | 'github' | undefined = pulled ? 'pulled' : gitLine ? 'github' : call.alwaysOff && !unchecked ? 'off' : decision.kind === 'ask' ? decision.why : undefined
        // the words under a received-code question: an Always allow is said to be missing only where one is offered
        const pulledWas = !pulled ? undefined : gitLine ? 'ask' : decision.kind === 'allow' ? 'allow' : !call.alwaysOff && decision.offer.length ? 'offer' : 'ask'
        const ask: Ask = { id: `a${++this.seq}`, callId: call.callId, key, person: me, kind: 'run', command, folder: shortFolder(folder, homedir()), name: folderName(folder, home), offer, ...(why ? { why } : {}), ...(call.shared?.chat ? { shared: call.shared.chat } : {}), ...(pulled ? { pulled, pulledWas } : {}), ...(pulledGit ? { pulledGit: true } : {}), answer: () => {} }
        const said = await this.ask(ask)
        if (said === 'timeout') return result('The user did not answer within 3 minutes, so nothing was typed. Ask the user whether to run it.', false, 'timeout', { sync: synced })
        if (said === 'cancelled') return result('The answer was stopped, so nothing was typed.', false, 'cancelled', { sync: synced })
        if (said !== 'ran') return result('The user did not approve this command, so nothing was typed. Do not try it again in another form; ask the user what they want.', false, 'declined', { sync: synced })
        if (ask.always) added = this.addRules(team, me, offer, folder)
        // a click on a run that a rule or the read-only set would have let through with no flag, started in the flagged
        // folder: the person saw the line that the team's code changed, so that folder's flag clears (never while code
        // is held there: flags.ts). A click on a run that is asked anyway clears nothing (H2).
        if (flagged && decision.kind === 'allow') for (const r of flagged.roots) if (insideOrSame(folder, r)) this.syncStore.flags.clear(r)
        approved = { always: ask.always ? offer : [] }
      }
      // a run the read-only set let through with no click: the repository's hooks and signature programs stay off (a
      // clicked or Always-allowed run keeps the person's hooks, as in Claude Code; re-audit 2026-12-03 P2-2)
      const noClick = decision.kind === 'allow' && decision.rules.length === 0
      const id = this.newTab('ai', 80, 24, key, folder, { noClick })
      const started = id ? this.tabs.get(id) : undefined
      if (!started?.proc) return result('The terminal tab could not start.', false, 'error', { rule, added, sync: synced })
      tab = started
      if (rule) tab.rule = rule
      this.tell()
      // the shell first prints its prompt (its startup files ran); history expansion goes off (common/terminal.ts
      // historyOffLine), then the line goes in, exactly as approved
      await settle(tab, 300, 4000)
      // a no-click line only into a tab whose seal script provably ran last (it prints the tab's marker): an `exec` in
      // a startup file, a ZDOTDIR of /etc/zshenv or `setopt no_rcs` skip it, and the person's prompt would then run the
      // folder's git (fourth review of #1035). Without it the tab ends and the person is asked.
      if (noClick && tab.sealToken) {
        const until = Date.now() + 5000
        while (!tab.sealed && tab.exited === null && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
        if (!tab.sealed) {
          this.output(tab, '\r\n[This shell did not start in the plain mode a run without a question needs, so nothing was typed here.]\r\n')
          this.end(tab)
          decision = { kind: 'ask', offer: [], why: 'platform' }
          continue
        }
      }
      break
    }
    // a sealed tab turned history expansion off in its seal script (common/terminal-ai-shell.ts), so no setup line shows
    // in the tab; typed only where the seal did not run (another shell, a startup file that skipped it)
    const off = (process.platform === 'win32' && !this.o.testShell) || tab.sealed ? null : historyOffLine(tab.argv0)
    if (off) {
      tab.proc?.stdin.write(encodeFrame('d', Buffer.from(off + '\r', 'utf8')))
      await settle(tab, 200, 2000)
    }
    // GitHub mode: a line that only adds and commits makes the folder's own commit, taken as seen once the tab is idle;
    // a line that brings commits or their files in sets the flag when it starts and again once the tab is idle
    if (github && commitOnly(command)) {
      const root = github.root
      this.github.ownRunStart(githubKey, root)
      tab.whenIdle = () => this.github.ownRunDone(githubKey, root)
    } else if (github && moves) {
      const root = github.root
      this.github.flagNow(githubKey, root)
      tab.whenIdle = () => this.github.flagNow(githubKey, root)
    } else if (sync && moves) {
      // a synced folder: the line brought (or may bring) commits in: received code, asked once at the next run
      const root = sync.root
      this.syncStore.flags.set(root, ['*'])
      tab.whenIdle = () => this.syncStore.flags.set(root, ['*'])
    }
    const mark = tab.tail.text().length
    tab.proc?.stdin.write(encodeFrame('d', Buffer.from(command + '\r', 'utf8')))
    await settle(tab, 800, 5000)
    // "started" only when the shell read the line (it shows it back); else say what is known (client review D2)
    let all = tab.tail.text()
    // the bytes since the line was typed, or the screen as it looks now (a line editor may redraw the line in pieces;
    // the tab is new, so its screen holds only this run)
    const echoed = async () => echoedLine(all.length >= mark ? all.slice(mark) : all, command) || echoedLine(await tab.screen.lines(tab.rows), command)
    let seen = await echoed()
    // a shell that starts slowly (Windows PowerShell's first start after the app opens takes 10 s and more): the line
    // waits in the terminal until the shell reads it, so wait for it to show, then for its first output
    if (!seen) {
      const until = Date.now() + ECHO_WAIT_MS
      while (!seen && tab.exited === null && tab.proc && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 250))
        all = tab.tail.text()
        seen = await echoed()
      }
      if (seen) await settle(tab, 800, 5000)
    }
    const where = `new tab ${tab.id} (in ${shortFolder(folder, homedir())})`
    // how it came to run, said plainly (a clicked run read as "no question" to the AI: Windows run of 2026-12-03)
    const by = rule
      ? (rule === 'read-only' ? ' It ran without a question: it only reads in this folder.' : ` It ran without a question: the user allowed it for good (${rule}).`)
      : byVerdict ? ' It ran without a question: Auto mode is on on the user\'s computer and the review allowed it.'
      : approved?.always.length ? ` The user approved it and allowed it for good (${approved.always.join(' | ')}).`
      : approved ? ' The user approved it (this time only).' : ''
    const lead = seen
      ? `Started in ${where}.${by} It keeps running: read it later with terminal_read, stop it with terminal_stop.`
      : `Typed into ${where}, but the shell did not show the line back, so it may not have run.${by} Check with terminal_read before telling the user it ran.`
    // the run returned: send what it changed, and again when the tab is back at its prompt (a render that ran for minutes)
    if (sync) this.sendAfterRun(tab, sync, call.chatId, call.turnId)
    const syncLine = github ? `\nThis folder uses ${gh!.words}; Trina does not sync it. Use git in the terminal as usual (pull, push, checkout): each line is checked against the user's rules.` : !synced ? '' : synced.outcome === 'offline' ? '\nNot synced: the team server could not be reached; changes are sent at the next run.' : synced.outcome === 'synced' ? `\nThe chat's folder is in step with the team (got ${synced.received} changes, sent ${synced.sent}).${synced.held ? ` ${synced.held} team changes wait until the process in the folder stops.` : ''}` : ''
    return result(`${lead}${syncLine}\n${asTerminalData({ id: tab.id, title: tab.title, by: tab.by, running: tab.exited === null }, await tab.screen.lines(60))}`, true, 'ran', { tab: tab.id, tabBy: 'ai', rule, added, sync: synced, by: rule ? (rule === 'read-only' ? 'read-only' : 'rule') : byVerdict ? 'verdict' : 'person' })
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
/** 'alt': the sync-both question's own second choice, "Use the team's files" (answerAlt) */
type Answer = 'ran' | 'declined' | 'alt' | 'timeout' | 'cancelled'

/** a terminal tool call as the app gets it (BrowserCall): the person it is for, the team's Always switch, a shared
 * chat's name */
type AiCall = { callId: string; chatId: string; turnId?: string; tool: string; args: unknown; user?: string; alwaysOff?: boolean; shared?: { chat: string }; window?: string; auto?: TerminalAutoVerdict }

/** the team server through the team page's own session (main.ts): terminal_files' tickets */
export interface TeamIo {
  get(path: string): Promise<Response>
  /** `window`: the team page's own window id (BrowserCall.window), sent as x-mycel-window: the server takes a ticket only
   * from the window the call went to */
  put(path: string, body: Uint8Array, window?: string): Promise<Response>
}

/** A file name the AI may write into the folder: its last part only, never hidden (a dot first), never node_modules or
 * .git, no control or invisible characters; null when there is none. */
export function safeFileName(name: string): string | null {
  const last = name.split(/[\\/]/).filter(Boolean).pop() ?? ''
  const clean = last.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '').trim()
  if (!clean || clean.startsWith('.') || clean.toLowerCase() === 'node_modules' || clean.length > 200 || /[<>:"|?*]/.test(clean)) return null
  return clean
}

/** Write a new file in the folder, never over one that is there: a taken name gets " (2)", " (3)"... Returns the name
 * written, or null. `wx` creates the file only when nothing (no file, no symlink) has that name. */
export function writeNew(folder: string, name: string, bytes: Uint8Array): string | null {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`
    try {
      writeFileSync(join(folder, candidate), bytes, { flag: 'wx', mode: 0o644 })
      return candidate
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return null
    }
  }
  return null
}

/** The person's real app-data folders (keychains, cookies, settings): nothing goes out of or into them, whatever
 * folder is linked (security reviews of #919: by the resolved real path, never by a folder's name, so a project's
 * `src/library` is fine). */
export function appDataRoots(home: string = homedir(), env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const roots = platform === 'win32'
    ? [env.APPDATA, env.LOCALAPPDATA, join(home, 'AppData')]
    : platform === 'darwin'
      ? [join(home, 'Library'), join(home, '.config'), join(home, '.local', 'share')]
      : [env.XDG_CONFIG_HOME || join(home, '.config'), env.XDG_DATA_HOME || join(home, '.local', 'share'), join(home, '.mozilla'), join(home, '.pki')]
  return [...new Set(roots.filter((r): r is string => !!r).map(realFolder))]
}

/** Is this real path one of the app-data folders, or inside one? */
export function underAppData(real: string, roots: readonly string[] = appDataRoots()): boolean {
  return roots.some((r) => real === r || real.startsWith(r.endsWith(sep) ? r : r + sep))
}

/** A folder the folder sync never keeps in step (plan "Never the home fallback"): a drive root or `/`, the home
 * folder, the apps' data (keychains, cookies, settings), the app's own user data, or any folder that holds one of those
 * (by real paths). */
export function syncRefusedFolder(real: string, o: { home: string; userData: string; roots?: readonly string[] }): boolean {
  if (parsePath(real).root === real) return true
  const roots = o.roots ?? appDataRoots(o.home)
  const userData = realFolder(o.userData)
  /** `a` is `b` or inside it */
  const under = (a: string, b: string) => a === b || a.startsWith(b.endsWith(sep) ? b : b + sep)
  // one of them, or a folder that holds one of them (the home folder's own subfolders are fine)
  if ([realFolder(o.home), userData, ...roots].some((x) => under(x, real))) return true
  // inside the apps' data or the app's own user data
  return underAppData(real, roots) || under(real, userData)
}

/** Is this real path a cloud app's folder on a Mac (iCloud Drive in ~/Library/Mobile Documents, the File Provider
 * folders in ~/Library/CloudStorage: Dropbox, OneDrive, Google Drive, Box) or a folder named Dropbox / iCloud Drive? */
export function cloudFolder(real: string, home: string = homedir()): boolean {
  const h = realFolder(home)
  const inside = (b: string) => insideOrSame(real, b)
  if (inside(join(h, 'Library', 'Mobile Documents')) || inside(join(h, 'Library', 'CloudStorage'))) return true
  return real.split(sep).some((x) => /^(dropbox|icloud drive)$/i.test(x))
}

/** A file of the folder that may go out: a relative path inside it with no symlink on the way, no hidden part, no
 * node_modules or .git, a plain file. Its absolute path, or null. */
export function outFile(folder: string, rel: string, roots: readonly string[] = appDataRoots()): string | null {
  if (!rel || isAbsolute(rel) || rel.startsWith('~')) return null
  const parts = rel.split(/[\\/]/).filter((x) => x && x !== '.')
  if (!parts.length || parts.some((x) => x === '..' || x.startsWith('.') || x.toLowerCase() === 'node_modules')) return null
  const abs = join(folder, ...parts)
  if (!insideFolder(abs, folder)) return null
  if (underAppData(realFolder(abs), roots)) return null
  try {
    const st = lstatSync(abs)
    return st.isFile() ? abs : null
  } catch {
    return null
  }
}

/** a press on the bar this soon after its question changed is not taken (a click meant for the question before) */
export const ASK_SETTLE_MS = 1000

/** a folder's real path (symlinks resolved), or the path as it is when it cannot be resolved */
function realFolder(p: string): string {
  try { return realpathSync(p) } catch { return p }
}

/** the rules as read from terminal.json: only well-formed ones */
function cleanRules(v: unknown): Record<string, TermRule[]> {
  const out: Record<string, TermRule[]> = {}
  if (!v || typeof v !== 'object') return out
  for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    out[k] = list.filter((r): r is TermRule => !!r && typeof r === 'object' && typeof r.id === 'string' && validPattern(r.pattern) && typeof r.folder === 'string' && (r.folder.startsWith('/') || /^[A-Za-z]:\\/.test(r.folder)) && typeof r.at === 'string').slice(-RULES_MAX)
  }
  return out
}

/** The environment of the AI's own tabs, on top of the shell's: git reads never run a program the repository names
 * (its fsmonitor, its pager) and nothing waits in a pager. A run that needed no click (the read-only
 * set) is sealed further (gitSeal): no hook (`git status` runs post-index-change), no signature check (gpg.program), no
 * walk into a submodule, no fetch and no credential helper, and none of the person's GIT_* variables or global and
 * system config (only the repository's own config, which the check allowlisted). Command-line-level
 * git config (GIT_CONFIG_COUNT) wins over the repository's own. */
export function aiTabEnv(env: Record<string, string>, o: { noClick?: boolean; platform?: NodeJS.Platform } = {}): Record<string, string> {
  const platform = o.platform ?? process.platform
  // a no-click run: none of the person's GIT_* variables, no system or global config, an absolute PATH (gitSealedBase)
  const base = o.noClick ? gitSealedBase(env, platform) : env
  // CDPATH empty: a `cd sub` always goes to the folder's own `sub` (Auto mode's floors follow it there; b2 review)
  const out: Record<string, string> = { ...base, GIT_PAGER: 'cat', PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', CDPATH: '' }
  const at = Number.parseInt(base.GIT_CONFIG_COUNT ?? '0', 10)
  let n = Number.isFinite(at) && at > 0 ? at : 0
  // (no `diff.external=` here: an empty one breaks every git diff, "cannot run"; with no click an external diff can come
  // from nowhere now, the check allowlists the repository's config and no global config applies; after a click the
  // person's own diff tool is theirs; third review of #1035)
  const set: (readonly [string, string])[] = [['core.fsmonitor', 'false'], ['core.pager', 'cat']]
  // (re-audit 12-03b P2-A: and no walk into a submodule, no transport; terminal-rules.ts gitSeal)
  if (o.noClick) set.push(...gitSeal(platform))
  for (const [key, value] of set) {
    out[`GIT_CONFIG_KEY_${n}`] = key
    out[`GIT_CONFIG_VALUE_${n}`] = value
    n++
  }
  out.GIT_CONFIG_COUNT = String(n)
  return out
}

/** how much longer a run waits for a slow shell to show the typed line (the server waits 4 minutes for the call) */
export const ECHO_WAIT_MS = 20_000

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
  return a === b || (!!a && !!b && a.id === b.id && a.name === b.name && !!a.chat === !!b.chat)
}

/** `a` is `b` or inside it (real paths; case folded on macOS and Windows, whose disks fold names by default) */
function insideOrSame(a: string, b: string): boolean {
  const fold = process.platform === 'win32' || process.platform === 'darwin'
  const x = fold ? a.toLowerCase() : a
  const y = fold ? b.toLowerCase() : b
  return x === y || x.startsWith(y.endsWith(sep) ? y : y + sep)
}

/** one folder is the other, inside it, or holds it */
export function foldersMeet(a: string, b: string): boolean {
  return insideOrSame(a, b) || insideOrSame(b, a)
}
