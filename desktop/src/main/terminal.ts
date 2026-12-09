// The AI's runs on the person's computer (docs/decisions/20261130-desktop-terminal-ai.md): one mycel-term helper per
// run (desktop/native/term), grouped by AI chat. There is no terminal pane (docs/decisions/20261206-terminal-pane-removed.md):
// the person sees each run as a step in the chat, answers its question on the app's own run card (ui/terminal.ts; main.ts
// fromTerm, never the team page) and finds the chat's folder and the programs still running in the folder panel.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { homedir, tmpdir, userInfo } from 'node:os'
import { isAbsolute, join, parse as parsePath, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { type RiskLine, type RunRisk, askAnswerable, echoedLine, FrameReader, historyOffLine, longRunning, promptBefore, runOutputText, runStepText, runWords, TailText, encodeFrame, shellCommand, shellEnv, shortFolder, waitingForInput, type FolderChip, type FolderPanelView, type GitSummary, type RunningView, type RunQuestion, type TermOwner, type TermGitHubView, type TermState, type TermSyncView } from '../common/terminal'
import { shellDescription } from '@mycel/shared/shell-words'
import { maskSecrets } from '@mycel/shared/secrets'
import { suggestFolders } from './folder-suggest'
import { STRINGS } from '../common/i18n'
import { runCheck } from '../common/run-risk'
import { debug } from './debug'
import { aiSealScript, aiShellKind, aiShellStart, sealMark, takeSealMark, writeAiShellFiles } from '../common/terminal-ai-shell'
import { parseTerminalToolInput } from '@mycel/shared/terminal-tools'
import { BROWSER_UPLOAD_PATH, TERMINAL_FILES_OUT_MAX_BYTES, TERMINAL_FILES_PATH, TerminalFileReceived, type TerminalOutcome } from '@mycel/shared/api/browser'
import type { AppBrowserResult as BrowserResult } from '@mycel/shared/api/browser-app'
import { asTerminalData, checkCommand } from '../common/terminal-guard'
import { TermScreen } from './term-screen'
import { cdTargets, decide, folderName, gitSeal, gitSealedBase, homeOrAbove, insideFolder, OFFER_MAX, RULES_MAX, shellKind, validPattern, type NoAlways, type TermRule } from '../common/terminal-rules'
import { FolderSync, type SyncAnswer, type SyncAsk, type SyncHttp, type SyncReport } from './sync/engine'
import { readOneLink } from './sync/read'
import { runningShells } from './sync/running'
import { SyncStore } from './sync/state'
import { dropOldFallback, type TrashFn } from './sync/write'
import { folderEmpty, GitHubFolders, type GitHubFolderState, type GitHubInfo } from './sync/github'
import { cloneLine, commitOnly, movesCodeStrict, pullsThenRuns } from '../common/github-mode'
import { autoFloor, exactOnly, throughGitDir, verdictRuns, writeProtected, writeRefused, type TermAutoMode } from '../common/terminal-auto'
import { safeWrite } from './sync/write'
import { TerminalWriteInput, TERMINAL_WRITE_MAX_BYTES } from '@mycel/shared/terminal-tools'
import type { TerminalAutoVerdict, TerminalFolderFacts } from '@mycel/shared/api/browser-app'
import { TERMINAL_VERDICT_PATH, TerminalVerdictRecord } from '@mycel/shared/api/terminal-auto'
import { SyncGitHubRepos, SyncMode } from '@mycel/shared/api/sync-github'
import { claudeDataDir, listClaudeSessions } from '../common/claude-sessions'
import { gitSummary } from './git-summary'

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
  /** the raw output, for the step's output (runOutput) */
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
  /** the run's line, its call, and where its output starts in `tail` (the step's Details: runOutput) */
  command?: string
  callId?: string
  mark?: number
  /** the prompt the tab showed when the run's line was typed (plain text): the step's output ends before it again */
  prompt?: string
  /** a program still runs in it (the folder panel's Running list), as last looked at */
  busy?: boolean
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

/** a question on the run card (common/terminal.ts RunQuestion, plus what only the main process keeps) */
interface Ask extends Omit<RunQuestion, 'otherChat' | 'otherChatTitle' | 'otherChatId'> {
  callId: string
  key: string
  person: string
  /** the chat it is for, and its title when it is not the shown one */
  chatId?: string
  chatTitle?: string
  /** GitHub mode's pick, and the folder question's answer (a path) */
  picked?: string
  /** folder: newName is the plain default ("New folder 1"): a taken one counts up ("New folder 2"), not " (2)" */
  newNumbered?: boolean
  /** when the card was placed on the screen with this question (app-window.ts markShown; again when it moves): a press
   * sooner than ASK_SETTLE_MS after it is not taken */
  shownAt?: number
  /** when the card first showed this question since it came up, was hidden or the window was shown again: moves after
   * that do not change it. Escape (Don't run, dismiss) counts ASK_SETTLE_MS after this, not after the last move */
  seenAt?: number
  /** called each time the card shows it (markShown): the one-time question starts its short wait the first time */
  onSeen?: () => void
  always?: boolean
  answer: (a: Answer) => void
}

interface Saved {
  /** 3 adds `rules`; a file of version 2 is read as 3 with none */
  v: 3
  /** `<team>/<project id>` → the folder linked to that project on this computer */
  projects: Record<string, string>
  /** the AI's runs the person allowed for good ("Always allow", docs/decisions/20261201-terminal-always-allow.md), per
   * `<team>/<user id>`: only the run card adds one; nothing a call or a page sends can */
  rules?: Record<string, TermRule[]>
  /** this computer's own mode for the AI's commands (Auto mode, docs/decisions/20261206-terminal-auto-mode.md), per
   * `<team>/<user id>`: '매번 묻기' (absent) or '자동'. Only the app's own views set it; a call or a page never can */
  /** (an earlier build's key, never read: a build without the verdict check must not find 자동) */
  modes?: Record<string, TermAutoMode>
  /** this computer's own mode for the AI's commands, with the version of the checks that guard it (AUTO_MODES_VERSION):
   * a build that does not know this key, or another version, reads 매번 묻기 (security review of #1179, item 10) */
  autoModes?: { v: number; modes: Record<string, TermAutoMode> }
  /** the one-time Auto mode question was shown to this person on this computer (`<team>/<user id>`) */
  autoAsked?: Record<string, true>
}

/** the chat's project, as the team server says (null: none; undefined: not known yet). `chat`: a chat with no project,
 * which links a folder of its own (id `chat-<chat id>`, name its title; docs/decisions/20261205-folder-sync-solo.md) */
/** `chat`: a chat with no project (its own folder; `name` is the chat's title); `named`: the person named that chat
 * themselves (not the opening words of the prompt, nor the AI's), so "New folder" may use it */
export type TermProject = { id: string; name: string; chat?: true; named?: true } | null | undefined

export interface TerminalHostOptions {
  userData: string
  /** the helper program, or null where the terminal is off (store builds, no helper built) */
  helper: string | null
  /** the program name and version for TERM_PROGRAM */
  program: string
  version: string
  /** the run card's page: its state */
  send(channel: string, payload: unknown): void
  /** the page's folder chip changed (main.ts sends it to the team page) */
  chip?: (chip: FolderChip) => void
  /** the project and title of a chat that is not the one shown (the team server through the page's session) */
  projectOf?: (chatId: string) => Promise<{ project: TermProject; title: string | null; named?: boolean }>
  /** the system's folder picker (title, the folder it opens in); null: cancelled */
  pickFolder?: (title: string, at: string) => Promise<string | null>
  /** a test shell (unpackaged builds only) */
  testShell?: string | null
  /** an AI run waits for the person's answer on the run card: show it and bring the window forward */
  asking?: () => void
  /** the system trash for the folder sync's received deletes (Electron shell.trashItem); absent: the app's own folder */
  trash?: TrashFn
  /** the words of the folder sync's copies, in the app's language */
  syncWords?: () => { teamCopy: string; yourCopy: string; beforeLinking: (name: string) => string; newFolder?: string }
  /** test seam: the folder sync's stable-file wait (default 2 s) */
  syncStableMs?: number
  /** open a page of the team shown (Settings › Connectors › GitHub: GitHub mode's Connect GitHub) */
  openPage?: (path: string) => void
  /** open an https address in the person's browser (GitHub's page that lets the app see more repositories) */
  openExternal?: (url: string) => void
  /** the team server's clock minus this computer's (a call's deadline is in server time); absent: 0 */
  clockOffset?: () => number
  /** a folder is no longer linked to a project (unlinked, or another linked in its place): its Local Claude Code
   * checkpoints go (main/dev-checkpoints.ts) */
  unlinked?: (folder: string) => void
  /** test seam: how long a request's questions wait for an answer (default ASK_WAIT_MS) */
  askWaitMs?: number
  /** Auto mode's facts for the team shown, from the app's own request to the team server (main.ts autoFactsOf, cached):
   * the team value, why the AI's connection cannot use Auto, and whether the person chose a mode (Me.user.autoModeSet).
   * null: not known (another team, no answer). Never from the page. */
  autoFacts?: (team: string) => Promise<AutoFacts | null>
  /** save the mode the app's own card chose as the person's value (PUT /api/ai-allowances/auto-mode), so the team
   * server's Auto turn and the page's pill follow it */
  autoSave?: (team: string, mode: TermAutoMode) => Promise<void>
  /** this computer's plain name for the folder panel (main/device-info.ts; never the hostname) */
  computerName?: () => string
  /** test seam: how long the one-time question waits before the run card comes (default AUTO_FIRST_WAIT_MS) */
  autoFirstWaitMs?: number
}

/** Auto mode's facts the app reads itself (TerminalHostOptions.autoFacts) */
export interface AutoFacts {
  team: 'allowed' | 'default' | null
  off: 'team' | 'engine' | 'gateway' | 'office-login' | 'connection' | null
  /** the person chose a mode already (any computer, the web's pill or Settings) */
  set: boolean
}

/** a tab's place: the team, the person signed in to it when the tab was opened, and the chat */
const chatKey = (team: string, person: string, chat: string) => `${team}/${person}/${chat}`
const personKey = (team: string, person: string) => `${team}/${person}`
/** before the team page said who is signed in */
const NOBODY = '?'
const projectKey = (team: string, project: string) => `${team}/${project}`

export class TerminalHost {
  private tabs = new Map<string, Tab>()
  private seq = 0
  private team = ''
  private chat = ''
  private project: TermProject = null
  /** the latest run, per chat (terminal_read with no tab reads it) */
  private active = new Map<string, string>()
  /** the folder panel is open, and whether for every chat (the app menu) */
  panelOpen: false | 'chat' | 'all' = false
  private saved: Saved
  private file: string
  private ended = false

  constructor(private o: TerminalHostOptions) {
    this.file = join(o.userData, 'terminal.json')
    this.syncStore = new SyncStore(join(o.userData, 'folder-sync'))
    this.github = new GitHubFolders(join(o.userData, 'folder-sync', 'github'), this.syncStore.flags)
    try { dropOldFallback(this.syncStore.fallbackTrash) } catch {}
    this.saved = this.read()
  }

  get available(): boolean {
    return !!this.o.helper && !this.ended
  }

  private read(): Saved {
    try {
      const v = JSON.parse(readFileSync(this.file, 'utf8'))
      // (an older version's pane settings, open, place, height, width and bounds, are dropped)
      if (v && (v.v === 2 || v.v === 3) && v.projects && typeof v.projects === 'object') return { v: 3, projects: v.projects, rules: cleanRules(v.rules) }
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

  /** The rules of one person on this computer (Settings through the bridge, Settings › Allowed). */
  rules(team: string, userId: string): TermRule[] {
    return [...(this.saved.rules?.[personKey(team, userId)] ?? [])]
  }

  /** This computer's own mode for the AI's commands, for one person (Auto mode): 'ask' unless the app's own view set
   * 'auto'. A team page, a call or the server can never turn it on (the bridge only reads it). */
  autoMode(team: string, userId: string): TermAutoMode {
    const m = this.saved.autoModes
    return m?.v === AUTO_MODES_VERSION && m.modes?.[personKey(team, userId)] === 'auto' ? 'auto' : 'ask'
  }

  /** Set this computer's mode for one person: only from the app's own views (the mode sheet and the first-run card, in
   * the run card after the pane's removal), never from a page or a call. */
  setAutoMode(team: string, userId: string, mode: TermAutoMode) {
    if (this.saved.autoModes?.v !== AUTO_MODES_VERSION) this.saved.autoModes = { v: AUTO_MODES_VERSION, modes: {} }
    delete this.saved.modes
    if (mode === 'auto') this.saved.autoModes.modes[personKey(team, userId)] = 'auto'
    else delete this.saved.autoModes.modes[personKey(team, userId)]
    this.write()
    this.tell()
  }

  /**
   * Gate 1 of PR c: a verdict on a call is a claim the team page relayed. The main process asks the team server itself
   * (the app's own session, GET /api/terminal/verdicts/:callId, single use) and believes it only when the server's record
   * is for this tool and names this exact line.
   */
  private async verdictConfirmed(call: Pick<AiCall, 'callId' | 'chatId' | 'turnId'>, tool: 'terminal_run' | 'terminal_write', line: string, io?: TeamIo, content?: string): Promise<boolean> {
    if (!io || !call.turnId) return false
    try {
      const res = await io.get(`${TERMINAL_VERDICT_PATH}/${encodeURIComponent(call.callId)}`)
      if (!res.ok) return false
      const v = TerminalVerdictRecord.safeParse(await res.json())
      if (!v.success || v.data.by !== 'classifier' || v.data.tool !== tool || v.data.line !== line) return false
      // the chat and the answer it was given in (never another chat's, never a later answer's)
      if (v.data.chatId !== call.chatId || v.data.turnId !== call.turnId) return false
      // a write: the very text the review saw
      if (tool === 'terminal_write' && v.data.sha256 !== createHash('sha256').update(content ?? '', 'utf8').digest('hex')) return false
      return true
    } catch { return false }
  }

  /** lines the person approved on the app's own card for a run that follows (a permission prompt's yes, the block
   * card's 실행): per chat, single use, for ASK_WAIT_MS */
  private approvedLines = new Map<string, { turnId: string; until: number }>()
  private approveLine(key: string, turnId: string | undefined, line: string) { if (turnId) this.approvedLines.set(`${key}\u0000${line}`, { turnId, until: Date.now() + ASK_WAIT_MS }) }
  private takeApproved(key: string, turnId: string | undefined, line: string): boolean {
    const k = `${key}\u0000${line}`
    const a = this.approvedLines.get(k)
    this.approvedLines.delete(k)
    return !!a && !!turnId && a.turnId === turnId && a.until >= Date.now()
  }
  /** a call of another answer in this chat: the answers before it are over, and so are their approvals */
  private endOtherTurns(key: string, turnId: string | undefined) {
    for (const [k, a] of this.approvedLines) if (k.startsWith(`${key}\u0000`) && a.turnId !== turnId) this.approvedLines.delete(k)
  }

  /** what the card says of a line the app did not decide on itself (a prompt, a block): the real outside check and the
   * received-code warning, as the run card's (security review of #1179, item 7) */
  private cardFacts(team: string, me: string, command: string, folder: string, home: string): { risk: RunRisk; risks: RiskLine[]; checked: boolean; pulled?: string[] } {
    const shell = shellKind(this.shellArgv('ai')[0] ?? '')
    const d = decide({ command, folder, home, platform: process.platform, shell, rules: this.rules(team, me) })
    const outside = d.kind === 'ask' && d.why === 'outside'
    const cds = cdTargets(command, folder, home)
    const pulled = this.flagsFor([folder, ...(cds ?? [])], cds === null)?.files
    const { risks, checked } = runCheck(command, { home, folderIsHome: folder === home, outside, shell, folder, platform: process.platform, rules: this.rules(team, me) })
    return { risk: risks[0]?.kind ?? null, risks, checked, ...(pulled ? { pulled } : {}) }
  }

  /**
   * Claude Code's permission prompt in an Auto turn (TERMINAL_PROMPT_CALL): the run card asks about the exact line and
   * runs nothing; a yes is kept here for that line in that chat, so the run that follows goes with no second question.
   */
  async aiPrompt(team: string, me: string, call: AiCall): Promise<BrowserResult> {
    this.arrived(call)
    const answer = (allow: boolean): BrowserResult => ({ callId: call.callId, ok: true, content: [], prompt: { allow } })
    const command = typeof (call.args as { command?: unknown } | null)?.command === 'string' ? (call.args as { command: string }).command : ''
    if (!this.available || call.user === undefined || call.user !== me || !command || command.length > 4000) return answer(false)
    if (!checkCommand(command, { shell: process.platform === 'win32' && !this.o.testShell ? 'powershell' : 'posix' }).ok) return answer(false)
    const key = chatKey(team, me, call.chatId)
    const f = key === this.key ? this.folder() : { path: null, chosen: false, missing: false }
    const home = realFolder(homedir())
    const folder = f.chosen && f.path ? realFolder(f.path) : home
    this.endOtherTurns(key, call.turnId)
    const facts = this.cardFacts(team, me, command, folder, home)
    // the run's own description (Claude Code's prompt carries the tool input): the headline, as on any run card
    const note = cardDescription((call.args as { description?: unknown } | null)?.description)
    const said = await this.ask({ id: `a${++this.seq}`, callId: call.callId, key, person: me, kind: 'run', command, folder: shortFolder(folder, homedir()), name: folderName(folder, home), home: folder === home, offer: [],
      words: runWords(command, { home, folderIsHome: folder === home }), ...(note ? { note } : {}), risk: facts.risk, risks: facts.risks, checked: facts.checked, ...(facts.pulled ? { pulled: facts.pulled, pulledWas: 'ask' as const } : {}), chatId: call.chatId, answer: () => {} })
    if (said !== 'ran') return answer(false)
    this.approveLine(key, call.turnId, command)
    return answer(true)
  }

  /**
   * A run Auto mode's review refused (TERMINAL_BLOCKED_CALL): the app's own block card says so, with the reason and the
   * line, 닫기 and 실행. 실행 runs that exact line once as the person's own click (the usual run, from the run's folder;
   * the floors and received code do not stop a click). The turn does not wait for it.
   */
  async aiBlocked(team: string, me: string, call: AiCall, io?: TeamIo, http?: SyncHttp): Promise<BrowserResult> {
    this.arrived(call)
    const a = (call.args ?? {}) as { command?: unknown; reason?: unknown }
    const command = typeof a.command === 'string' ? a.command : ''
    const reason = typeof a.reason === 'string' ? a.reason.slice(0, 120) : ''
    const done = (outcome: TerminalOutcome, text: string): BrowserResult => ({ callId: call.callId, ok: outcome === 'ran', content: [{ type: 'text', text }], terminal: { outcome } })
    if (!this.available || call.user === undefined || call.user !== me || !command || command.length > 4000) return done('refused', 'Not shown.')
    if (!checkCommand(command, { shell: process.platform === 'win32' && !this.o.testShell ? 'powershell' : 'posix' }).ok) return done('guard', 'Not shown.')
    const key = chatKey(team, me, call.chatId)
    const f = key === this.key ? this.folder() : { path: null, chosen: false, missing: false }
    const home = realFolder(homedir())
    const folder = f.chosen && f.path ? realFolder(f.path) : home
    this.endOtherTurns(key, call.turnId)
    const facts = this.cardFacts(team, me, command, folder, home)
    const said = await this.ask({ id: `a${++this.seq}`, callId: call.callId, key, person: me, kind: 'blocked', command, blockReason: reason, folder: shortFolder(folder, homedir()), name: folderName(folder, home), home: folder === home, offer: [],
      risk: facts.risk, risks: facts.risks, checked: facts.checked, ...(facts.pulled ? { pulled: facts.pulled, pulledWas: 'ask' as const } : {}), chatId: call.chatId, answer: () => {} })
    if (said !== 'ran') return done(said === 'timeout' ? 'timeout' : said === 'cancelled' ? 'cancelled' : 'declined', 'The user closed the card.')
    this.approveLine(key, call.turnId, command)
    // the run itself, as any run of this chat (a new call id of the app's own: the server never names it)
    return this.aiRun(team, me, { callId: `${call.callId}-run`, chatId: call.chatId, ...(call.turnId ? { turnId: call.turnId } : {}), tool: 'terminal_run', args: { command }, user: me, ...(call.shared ? { shared: call.shared } : {}) }, io, http)
  }

  /**
   * The Auto mode sheet (the composer's pill on the desktop, or the one-time question): 매번 묻기 / 자동, on the app's own
   * card, never the page's. `first`: the one-time question (null when it was already shown to this person here); `team`:
   * the team value, for its words; `off`: why the AI's connection cannot use Auto (the sheet says so and offers no 자동).
   * Returns the mode chosen (null: no answer), which the page then saves as the person's own value.
   * The one-time question (plan review of 20261207-0238, item 7): shown at most once per app start, never over a card
   * already on screen, and for a short while only (AUTO_FIRST_WAIT_MS: a run card waiting behind it then comes); only an
   * answer marks it asked (closing it is 그대로 두기), a time-out or a stop leaves it to be asked again. `front`: the run
   * card's link opens the sheet in front of the card, which comes back when the sheet is answered.
   * The one-time question is asked only here, from aiRun, just before the first run card (launch day 12-07: the page's
   * pill asked it each time its composer mounted, on the empty page and in chats with no command). `run`: the run it
   * comes before. It carries that run's call id, so it waits no longer than the run may (arrived) and a stopped call
   * takes it away (`run.cancelled` then says so). Its own short wait starts when it is first on screen (markShown): it
   * waits hidden, like the run card, while no chat is on screen (app-window placeCard).
   */
  async openAutoMode(team: string, me: string, o: { first?: boolean; run?: { callId: string; chatId: string; cancelled?: boolean }; front?: boolean; team?: 'allowed' | 'default'; off?: 'team' | 'engine' | 'gateway' | 'office-login' | 'connection' } = {}): Promise<TermAutoMode | null> {
    if (!this.available) return null
    // one sheet at a time: a page that opens it again and again queues nothing (security review of #1179, item 8)
    if (this.asks.some((a) => a.kind === 'auto-mode')) return null
    const k = personKey(team, me)
    if (o.first && (this.saved.autoAsked?.[k] || this.firstThisStart.has(k) || this.asks.length > 0)) return null
    if (o.first) this.firstThisStart.add(k)
    const now = this.autoMode(team, me)
    const said = await this.ask({ id: `a${++this.seq}`, callId: o.run?.callId ?? `auto-${this.seq}`, key: this.key, person: me, kind: 'auto-mode', command: '', folder: '', name: '', home: false, offer: [], risk: null,
      ...(o.run ? { chatId: o.run.chatId } : {}),
      autoNow: now, ...(o.first ? { autoFirst: o.team ?? 'allowed' } : {}), ...(o.off ? { autoOff: o.off } : {}), answer: () => {} },
    { ...(o.front ? { front: true } : {}), ...(o.first ? { waitMs: this.o.autoFirstWaitMs ?? AUTO_FIRST_WAIT_MS, waitFromSeen: true } : {}) })
    if (said === 'cancelled' && o.run) o.run.cancelled = true
    if (said === 'timeout' || said === 'cancelled') return null
    if (o.first) { this.saved.autoAsked ??= {}; this.saved.autoAsked[k] = true; this.write() }
    const mode: TermAutoMode = said === 'ran' && !o.off ? 'auto' : 'ask'
    this.setAutoMode(team, me, mode)
    return mode
  }
  /** the one-time question was put up in this app start, per `<team>/<person>` (at most once per start) */
  private firstThisStart = new Set<string>()

  /** Auto mode's facts for a team, from the app's own request (never the page); null: not known */
  private async autoFactsFor(team: string): Promise<AutoFacts | null> {
    if (!this.o.autoFacts) return null
    try { return await this.o.autoFacts(team) } catch { return null }
  }

  /**
   * The run card's "자동 모드로 바꾸기" (매번 묻기): the mode sheet in front of the card, the card back after it with its
   * buttons locked again (a new moment: app-window marks the head question shown again). The run itself is still asked:
   * it came without a verdict. Taken only for the head question, a run that offered the link, with the line it showed.
   */
  async autoFromCard(id: string, shown: unknown): Promise<void> {
    const a = this.asks[0]
    if (!a || a.kind !== 'run' || !a.autoLink || a.autoSwitched || !this.settledHead(id, shown)) return
    const team = a.key.split('/')[0]!
    const facts = await this.autoFactsFor(team)
    if (!facts?.team || facts.off || this.asks[0] !== a) return
    const mode = await this.openAutoMode(team, a.person, { front: true, team: facts.team })
    if (mode === null) return
    if (mode === 'auto' && this.asks.includes(a)) { a.autoSwitched = true; delete a.autoLink; this.tell() }
    await this.o.autoSave?.(team, mode).catch(() => {})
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
    if (!f.chosen || !f.path) return answer(mode)
    const folder = realFolder(f.path)
    // the folder's name only: the server does not use remotes from this report (it comes through the page)
    return answer(mode, { name: folderName(folder, realFolder(homedir())).slice(0, 200) || 'folder', remotes: [], visibility: 'unknown' })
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
    // (a chat with no folder: the home folder, where nothing is covered without a click)
    const folder = realFolder((key === this.key ? this.folder().path : null) ?? homedir())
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
  async aiWrite(team: string, me: string, call: AiCall, io?: TeamIo): Promise<BrowserResult> {
    this.arrived(call)
    const result = (text: string, ok: boolean, outcome: TerminalOutcome, by?: 'verdict'): BrowserResult => ({ callId: call.callId, ok, content: [{ type: 'text', text }], ...(ok ? {} : { error: text }), terminal: { outcome, ...(by ? { by } : {}) } })
    if (call.user === undefined || call.user !== me) return result('Not written: this request does not say whom it is for, or this computer is signed in as another person.', false, 'refused')
    if (!this.available) return result('There is no terminal in this desktop app (a store build).', false, 'error')
    const input = TerminalWriteInput.safeParse(call.args ?? {})
    if (!input.success) return result(`Invalid input for terminal_write: ${input.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`, false, 'error')
    const key = chatKey(team, me, call.chatId)
    const f = key === this.key ? this.folder() : { path: null, chosen: false }
    const home = realFolder(homedir())
    const folder = f.chosen && f.path ? realFolder(f.path) : home
    const rel = input.data.path.replace(/\\/g, '/')
    const why = writeRefused(rel, folder, home)
    if (why) return result(`Not written: ${why}.`, false, 'guard')
    const bytes = Buffer.from(input.data.content, 'utf8')
    if (bytes.length > TERMINAL_WRITE_MAX_BYTES) return result('Not written: the text is larger than 1 MB.', false, 'guard')
    // the folder's own .git by any name the file system maps to it (.GIT, GIT~1): by device and inode of each parent
    if (throughGitDir(folder, rel)) return result('Not written: files inside .git are not written.', false, 'guard')
    // with no click only on a verdict the server confirms to this app (gate 1), in this computer's own 자동, and never for a
    // protected file or folder (Claude Code's Edit protected list: hooks, CI, editor and package-manager settings, …);
    // otherwise the run card asks, with the path and the start of the text
    const onVerdict = this.autoMode(team, me) === 'auto' && !call.shared && call.auto?.verdict === 'allowed' && !writeProtected(rel) && await this.verdictConfirmed(call, 'terminal_write', input.data.path, io, input.data.content)
    let by: 'verdict' | undefined = onVerdict ? 'verdict' : undefined
    if (!onVerdict) {
      const said = await this.ask({ id: `a${++this.seq}`, callId: call.callId, key, person: me, kind: 'write', command: rel, preview: input.data.content.slice(0, 2000), protectedPath: writeProtected(rel),
        folder: shortFolder(folder, homedir()), name: folderName(folder, home), home: false, offer: [], risk: writeProtected(rel) ? 'changes' : null, chatId: call.chatId, answer: () => {} })
      if (said !== 'ran') return result(said === 'timeout' ? 'The user did not answer within 3 minutes, so nothing was written.' : said === 'cancelled' ? 'The answer was stopped, so nothing was written.' : 'The user did not approve this change, so nothing was written. Ask the user what they want.', false, said === 'timeout' ? 'timeout' : said === 'cancelled' ? 'cancelled' : 'declined')
      by = undefined
    }
    try {
      safeWrite(folder, rel, bytes)
    } catch (e) {
      return result((e as Error)?.name === 'UnsafePath' ? `Not written: ${rel} is through a link, not a regular file, or on another drive.` : `Not written: ${String((e as Error)?.message ?? e).slice(0, 200)}`, false, (e as Error)?.name === 'UnsafePath' ? 'guard' : 'error')
    }
    this.tell()
    return result(`Wrote ${bytes.length} bytes to ${rel} in ${shortFolder(folder, homedir())}${by ? ' (Auto mode: the review allowed it).' : ' (the user approved it).'}`, true, 'ran', by)
  }

  /** Remove a rule (Settings through the bridge; removing only narrows). It goes into the team's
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
    this.tell()
    // the open panel now shows another chat's folder, Unlink and Stop: its moment starts again, so a press meant for the
    // panel before cannot land on the new one (review of #1269)
    if (this.panelOpen) this.markPanelShown()
  }

  /** The folder linked to the shown chat's project on this computer: `chosen` when it is there; `missing` when one was
   * linked and is gone (moved, deleted, a drive unplugged). Never the home folder in its place (plan review B4). */
  folder(): { path: string | null; chosen: boolean; missing: boolean } {
    return this.linkOf(this.team, this.project)
  }

  /** The real path of the folder linked to the shown chat (symlinks resolved), only when the terminal is on, a chat is
   * shown and its folder is there; null otherwise (the same conditions as the chip's folder name). */
  linkedFolder(): string | null {
    if (!this.available || !this.chat) return null
    const f = this.folder()
    return f.chosen && f.path ? realFolder(f.path) : null
  }

  /** Local Claude Code (main/dev-agent.ts): the real path of the folder linked to a chat on this computer (the shown
   * chat's project, else the chat's project as the team server says), or why there is none. Never asks and never the
   * home folder in its place; refused like terminal_files' folder: the home folder or above, a drive root, the apps'
   * data or this app's own data. */
  async chatFolder(team: string, chatId: string): Promise<{ folder: string } | { no: 'no_folder' | 'refused_folder' }> {
    if (!this.available || !team || !/^[A-Za-z0-9_-]{1,100}$/.test(chatId)) return { no: 'no_folder' }
    let project: TermProject = team === this.team && chatId === this.chat ? this.project : undefined
    if (project === undefined) project = (await this.o.projectOf?.(chatId).catch(() => null))?.project ?? null
    const link = this.linkOf(team, project)
    if (!link.chosen || !link.path) return { no: 'no_folder' }
    const real = realFolder(link.path)
    const home = realFolder(homedir())
    if (homeOrAboveOf(real, home) || underAppData(real) || syncRefusedFolder(real, { home, userData: this.o.userData })) return { no: 'refused_folder' }
    return { folder: real }
  }

  /**
   * Local Claude Code's folder, asking for one first (Local Claude Code QA 12-08: a chat started from Home has none): the
   * chat's linked folder (chatFolder); with none, or one that is gone, the folder question on the card, as a run asks it
   * (recent folders, Choose folder, New folder; the answer is linked to the chat's project or the chat's own folder),
   * then chatFolder again, so the same refusals hold (a folder picked for this run only, as the home folder, is never
   * run in). No answer, Stop (the call's id: cancel) or a folder that could not be linked: `no_folder`.
   */
  async chatFolderAsk(team: string, me: string, call: { callId: string; chatId: string; turnId?: string }): Promise<{ folder: string } | { no: 'no_folder' | 'refused_folder' }> {
    const now = await this.chatFolder(team, call.chatId)
    if (!('no' in now) || now.no !== 'no_folder' || !this.available || !me || team !== this.team) return now
    const where = await this.runFolder(team, me, { callId: call.callId, chatId: call.chatId, ...(call.turnId ? { turnId: call.turnId } : {}), tool: 'devagent_run', args: {}, user: me }, chatKey(team, me, call.chatId)).catch(() => null)
    if (!where || 'no' in where) return { no: 'no_folder' }
    return this.chatFolder(team, call.chatId)
  }

  private linkOf(team: string, p: TermProject): { path: string | null; chosen: boolean; missing: boolean } {
    const f = p ? this.saved.projects[projectKey(team, p.id)] : undefined
    if (!f) return { path: null, chosen: false, missing: false }
    try {
      if (statSync(f).isDirectory()) return { path: f, chosen: true, missing: false }
    } catch {}
    return { path: f, chosen: false, missing: true }
  }

  /** the shown chat's project (the folder panel links a folder to it) */
  get shownProject(): TermProject {
    return this.project
  }

  /** Link a folder to the shown chat's project on this computer (null: unlink; the next run asks for a folder again). A
   * folder that is another project's linked folder, inside it or holds it is refused (two syncs would write the same
   * files): the other folder is returned, nothing changes and the folder panel says so (with Choose folder). */
  setProjectFolder(path: string | null): { overlap: string } | null {
    const p = this.project
    if (!p) return null
    const key = projectKey(this.team, p.id)
    if (path) {
      const overlap = this.overlapOf(this.team, p.id, path)
      if (overlap) { this.pickRefused = key; this.tell(); return { overlap } }
    }
    this.pickRefused = null
    const was = this.saved.projects[projectKey(this.team, p.id)]
    if (was && was !== path) this.o.unlinked?.(was)
    if (path) this.saved.projects[projectKey(this.team, p.id)] = path
    else delete this.saved.projects[projectKey(this.team, p.id)]
    // a link question of the folder before waits no more, nor an answer given to it (a sync of that folder still
    // waiting must not take it)
    this.linkAsks.clear()
    this.linkAnswers.clear()
    this.write()
    this.tell()
    return null
  }

  // ------------------------------------------------------------ the folder question (plan "Decisions" 3, review B3/B7)

  /** The folders the folder question offers: folders linked before on this computer (the latest first), then folders
   * named like the project or the chat that the app finds itself in the usual places (folder-suggest.ts); never the
   * home folder, a folder above it, the app's data or a cloud app's folder. At most 4. */
  private async folderChoices(names: (string | null | undefined)[]): Promise<{ id: string; name: string; path: string }[]> {
    const home = realFolder(homedir())
    const ok = (p: string) => !syncRefusedFolder(p, { home, userData: this.o.userData }) && !cloudFolder(p, home)
    const seen = new Set<string>()
    const out: string[] = []
    for (const f of Object.values(this.saved.projects).reverse()) {
      if (typeof f !== 'string' || out.length >= 3) continue
      let real = ''
      try { if (!statSync(f).isDirectory()) continue; real = realFolder(f) } catch { continue }
      if (seen.has(real) || !ok(real)) continue
      seen.add(real)
      out.push(real)
    }
    for (const real of await suggestFolders(names.filter((n): n is string => !!n), home, { skip: (p) => !ok(p) })) {
      if (out.length >= 4) break
      if (seen.has(real) || !ok(real)) continue
      seen.add(real)
      out.push(real)
    }
    return out.map((path, i) => ({ id: `c${i}`, name: folderName(path, home), path: shortFolder(path, homedir()) }))
  }

  /** the real paths behind the choices of the folder question on the card (by question id) */
  private choicePaths = new Map<string, string[]>()

  /**
   * Where a call's run starts: the asking chat's own linked folder (the shown chat's, or another chat's through the
   * team server: review B3). With none, or one that is gone (B4), the person is asked which folder first, on the card;
   * the answer is linked to the chat's project (or the chat's own folder), except the home folder or a folder above it
   * (only through the system picker, for this run only, never kept: B7) and a chat with nothing to link to (this run
   * only). Never the home folder by itself.
   */
  private async runFolder(team: string, me: string, call: AiCall, key: string): Promise<{ folder: string } | { no: Answer }> {
    const shown = key === this.key
    let project: TermProject = shown ? this.project : undefined
    let title: string | null = null
    let named = false
    let asked = false
    if (!shown || project === undefined) {
      const r = await this.o.projectOf?.(call.chatId).catch(() => null)
      project = r?.project ?? null
      title = r?.title ?? null
      named = r?.named === true
      asked = true
    }
    if (!shown && title) this.titles.set(call.callId, title)
    const link = this.linkOf(team, project)
    if (link.chosen) return { folder: realFolder(link.path!) }
    // the names the question uses (the folders it finds, "New folder"), as the team server says now: the shown chat's
    // project was read when the chat opened, and the AI names a new chat during its first answer (the owner, 12-09:
    // "New folder" made "새 작업 폴더 1" in a chat the AI had titled). Linking still goes to `project`.
    let naming = project
    if (!asked && project) {
      const r = await this.o.projectOf?.(call.chatId).catch(() => null)
      if (r && r.project && project && r.project.id === project.id) { naming = r.project; title = r.title ?? null; named = r.named === true }
    }
    const home = realFolder(homedir())
    const id = `a${++this.seq}`
    const names = [naming?.name, title]
    const realOf = (p: string) => (p.startsWith('~') ? join(homedir(), p.slice(1)) : p)
    // a folder linked to another project cannot be this one's too (two syncs would write the same files): never offered
    // (final QA 12-07: picking one ran once and was never kept, so the question came back every turn)
    const all = (await this.folderChoices(names)).filter((c) => !project || !this.overlapOf(team, project.id, realOf(c.path)))
    // the real paths stay here; the card gets the shortened ones
    const reals = all.map((c) => realOf(c.path))
    // "New folder": the project's name, or the chat's title the person gave it, cleaned and short; else a plain numbered
    // name, never the prompt's opening words (re-check of #1184, item 8)
    const titled = newFolderName(newFolderSource(naming, title, named))
    const newName = titled || `${safeFolderName(this.o.syncWords?.().newFolder ?? '') || 'New folder'} 1`
    // a picked folder that overlaps another project's linked folder is not linked: the card says so and asks again
    for (let round = 0; ; round++) {
      const qid = round ? `a${++this.seq}` : id
      this.choicePaths.set(qid, reals)
      const ask: Ask = {
        id: qid, callId: call.callId, key, person: me, kind: 'folder', command: `folder:${key}`, folder: '', name: naming?.name ?? title ?? '', newName, ...(titled ? {} : { newNumbered: true }), home: false, offer: [], risk: null, choices: all,
        ...(link.missing && link.path ? { missing: folderName(link.path, home) } : {}), ...(project ? {} : { once: true }), ...(round ? { overlap: true } : {}), chatId: call.chatId, ...(title ? { chatTitle: title } : {}),
        ...(call.shared?.chat ? { shared: call.shared.chat } : {}), answer: () => {},
      }
      let said: Answer
      try { said = await this.ask(ask) } finally { this.choicePaths.delete(qid) }
      if (said !== 'ran' || !ask.picked) return { no: said }
      const picked = realFolder(ask.picked)
      // the home folder or above, the app's own data, or nothing to link to: this run only
      if (!project || homeOrAboveOf(picked, home) || underAppData(picked)) return { folder: picked }
      const overlap = this.overlapOf(team, project.id, picked)
      if (overlap && round < 4) continue
      if (!overlap) {
        this.saved.projects[projectKey(team, project.id)] = picked
        if (shown) this.pickRefused = null
        this.write()
        this.tell()
      }
      return { folder: picked }
    }
  }

  /** The person picked one of the folder question's choices (its id), on the card only. Taken as answer() takes a press. */
  answerFolder(id: string, shown: unknown, choice: unknown) {
    const a = this.asks[0]
    if (!a || a.kind !== 'folder' || typeof choice !== 'string' || !this.settledHead(id, shown)) return
    const i = a.choices?.findIndex((c) => c.id === choice) ?? -1
    const real = i >= 0 ? this.choicePaths.get(a.id)?.[i] : undefined
    if (!real) return
    a.picked = real
    a.answer('ran')
  }

  /** "Choose another folder" on the folder question: the system's picker; the folder it gives answers the question. */
  async pickForFolder(id: string, shown: unknown, title: string) {
    const a = this.asks[0]
    if (!a || a.kind !== 'folder' || !this.settledHead(id, shown) || !this.o.pickFolder) return
    const path = pickedFolder(await this.o.pickFolder(title, homedir()))
    if (!path || this.asks[0] !== a) return
    a.picked = path
    a.answer('ran')
  }

  /** "New folder" on the folder question: ~/Trina/<the project's or chat's name> (" (2)" when that is taken by a folder
   * that holds files), made and linked. */
  newForFolder(id: string, shown: unknown) {
    const a = this.asks[0]
    if (!a || a.kind !== 'folder' || !this.settledHead(id, shown)) return
    // the name the card showed (runFolder: the title cleaned and short, or "New folder 1"; final QA 12-07 F2)
    const base = a.newName || 'Trina'
    const root = join(homedir(), 'Trina')
    let path = join(root, base)
    for (let n = 2; n < 100; n++) {
      let taken = false
      try { taken = readdirSync(path).length > 0 } catch { taken = false }
      if (!taken) break
      path = join(root, a.newNumbered ? base.replace(/ 1$/, ` ${n}`) : `${base} (${n})`)
    }
    try { mkdirSync(path, { recursive: true }) } catch { return }
    a.picked = path
    a.answer('ran')
  }

  /** the head question, its id and line as the card showed them, shown long enough (ASK_SETTLE_MS) */
  private settledHead(id: string, shown: unknown): boolean {
    const a = this.asks[0]
    return !!a && askAnswerable(a, id, shown, Date.now()) && !!a.shownAt && Date.now() - a.shownAt >= ASK_SETTLE_MS
  }

  /** the titles of other chats whose calls asked (the card's "Asked in the chat '…'"), and the AI's notes on its runs
   * (its description: the card's muted second line), by call */
  private titles = new Map<string, string>()
  private notes = new Map<string, string>()


  /** the project whose last folder pick was refused as overlapping (the folder panel's sync line says so until the next pick) */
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
  /** folders (real paths) whose last server answer let this person switch the project to GitHub (the folder panel's quiet
   * line), and folders of a project nobody linked yet that a reader cannot link (the folder panel says an editor links first) */
  private canGitHub = new Set<string>()
  private editorFirst = new Set<string>()
  /** GitHub mode's step is on the card now (one at a time) */
  private choosingGitHub = false

  /** The folder sync of the shown chat's linked folder for this person, or why there is none: no project, no folder
   * chosen (never the home fallback), or a folder that is refused (the home folder, a drive root, app data, or a folder
   * that holds one of those). */
  private syncFor(team: string, me: string, http: SyncHttp | undefined): FolderSync | 'refused' | null {
    const p = this.project
    const f = this.folder()
    if (!p || !f.chosen || !f.path || !http) return null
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

  /** One sync of the shown chat's folder; the folder panel's line follows its report. */
  private async syncRun(s: FolderSync, o: Parameters<FolderSync['sync']>[0]): Promise<SyncReport> {
    const r = await s.sync(o)
    this.syncReports.set(s.root, r)
    this.tell()
    return r
  }

  /** The sync's questions (only a run's sync asks; the turn-start sync never does). The first link's questions (send
   * the folder's files; both sides hold files) wait in the folder panel with a dot on the chip, and the folder's sync
   * waits until they are answered, so the run goes on (plan review); a large delete is asked on the card. */
  private syncAsker(call: { callId: string; shared?: { chat: string } }, key: string, me: string, folder: string): (a: SyncAsk) => Promise<SyncAnswer> {
    return async (a) => {
      if (a.kind === 'sync-first' || a.kind === 'sync-both') {
        const answer = this.linkAnswers.get(folder)
        if (answer && answer.kind === a.kind) { this.linkAnswers.delete(folder); this.linkAsks.delete(folder); this.tell(); return answer.choice }
        this.linkAsks.set(folder, a.kind === 'sync-first' ? { kind: a.kind, count: a.count, bytes: a.bytes, folder: a.folder, git: existsSync(join(folder, '.git')) } : { kind: a.kind, folder: a.folder, name: a.name, git: existsSync(join(folder, '.git')) })
        this.tell()
        return 'none'
      }
      const sync = { count: a.count, folder: a.folder }
      const said = await this.ask({ id: `a${++this.seq}`, callId: call.callId, key, person: me, kind: 'sync-deletes', command: `${a.kind}:${a.folder}:${a.count}`, folder: shortFolder(folder, homedir()), name: folderName(folder, realFolder(homedir())), home: false, risk: 'deletes', offer: [], sync, ...(call.shared ? { shared: call.shared.chat } : {}), answer: () => {} })
      return said === 'ran' ? 'yes' : said === 'declined' ? 'no' : 'none'
    }
  }

  /** the first link's questions waiting in the folder panel, and the person's answers there for the next sync, by the
   * folder's real path */
  private linkAsks = new Map<string, NonNullable<FolderPanelView['linkAsk']>>()
  private linkAnswers = new Map<string, { kind: 'sync-first' | 'sync-both'; choice: SyncAnswer }>()
  /** folders (real paths) whose question was answered in the panel and whose sync with that answer still runs: the
   * question says it is sending, with its buttons off. The sync can wait a long time before it gets to the answer (a
   * private chat's folder waits behind the person's running commands on the team server, server/src/devenv/track.ts
   * inProjectQueue): the owner, 12-09, saw nothing happen on Send. */
  private linkSending = new Map<string, 'yes' | 'team'>()

  /**
   * The folder panel's answer to the first link's question of the shown chat's folder: Send / Combine ('yes'), Use the
   * team's files ('team'), Not now ('no'), or GitHub mode ('github': the repository step, for a folder that is a git
   * repository). A yes or team answer syncs at once with it.
   */
  async answerLink(team: string, me: string, choice: unknown, http: SyncHttp | undefined): Promise<void> {
    // a press in the panel's first moment is not taken (review M1)
    if (!this.panelSettled()) return
    const s = this.syncFor(team, me, http)
    if (!s || s === 'refused' || team !== this.team) return
    const q = this.linkAsks.get(s.root)
    // answered already, its sync still runs: a second press starts nothing
    if (!q || this.linkSending.has(s.root)) return
    if (choice === 'github') { this.linkAsks.delete(s.root); this.tell(); return this.useGitHub(team, me, http) }
    if (choice === 'no') { this.linkAsks.delete(s.root); this.tell(); return }
    if (choice !== 'yes' && !(choice === 'team' && q.kind === 'sync-both')) return
    this.linkAnswers.set(s.root, { kind: q.kind, choice: choice === 'team' ? 'team' : 'yes' })
    // at once, before the team server answers: the question says it is sending
    this.linkSending.set(s.root, choice === 'team' ? 'team' : 'yes')
    this.tell()
    try {
      await this.syncRun(s, { chatId: this.chat, ask: this.syncAsker({ callId: `panel-${++this.seq}` }, this.key, me, s.root), retryMs: 60_000 }).catch(() => {})
    } finally {
      // the sync took the answer (the question is gone), or it stopped before it got there: then the question stays
      // with its buttons on again, and the sync line under it says why (offline, not this time)
      this.linkSending.delete(s.root)
      this.linkAnswers.delete(s.root)
      this.tell()
    }
  }

  /** The folder panel's GitHub line for the shown chat's folder (absent: not a GitHub-mode folder here). The repository is
   * named only for the person who set GitHub mode and for admins (the server sends it to no one else); others are told
   * whom to ask. The clone line shows while the folder is empty and the name is known. */
  private githubView(): TermGitHubView | undefined {
    const p = this.project
    const f = this.folder()
    if (!p || !f.chosen || !f.path) return undefined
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
      const base = { callId: `panel-${++this.seq}`, key: this.key, person: me, folder: shortFolder(s.root, homedir()), name: folderName(s.root, realFolder(homedir())), home: false, risk: null, offer: [] as string[], sync: { folder: project.name }, answer: () => {} }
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
   * editor from the folder panel's quiet line, useGitHub): Trina's sync never touches the folder and its commit is looked at. A
   * reader of a project nobody linked yet waits for an editor (no link; the folder panel says so). A server that does not answer:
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
   * The folder panel's quiet line "Developers can use a GitHub repository instead": the repository step on the card for the shown
   * chat's folder. The person's own GitHub repositories (the server never uses a team connection), Connect GitHub, or
   * GitHub's page to let the app see one. When Trina's sync keeps the project now, the card says it stops for everyone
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
      const base = { callId: `panel-${++this.seq}`, key: this.key, person: me, folder: shortFolder(s.root, homedir()), name: folderName(s.root, home), home: false, risk: null, offer: [] as string[], sync: { folder: project.name }, answer: () => {} }
      // a step that failed says so on the card, in the server's words when it sent some, with Try again (never a card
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

  /** The folder panel's sync line for the shown chat (absent: no synced folder). */
  private syncView(): TermSyncView | undefined {
    const p = this.project
    const f = this.folder()
    if (!p) return undefined
    const base0 = { folder: '', at: null, unsent: 0, held: 0, media: 0, problems: [], badNames: [], caseClash: [], readOnly: false, leftOut: [], trashed: 0, combine: 0, notDeleted: 0, localOnly: 0, onlineOnly: [], limitedHere: [] }
    // the folder just chosen overlaps another project's: nothing was linked
    if (this.pickRefused === projectKey(this.team, p.id)) return { ...base0, state: 'off', off: 'overlap' }
    // the folder chosen for this project is gone (moved, deleted, a drive unplugged): said, with Choose folder
    if (!f.chosen || !f.path) return f.missing ? { ...base0, state: 'off', off: 'missing' } : undefined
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

  /** The folder panel's Get button: fetch the videos, pictures and large files that are only on the team. */
  async syncGetMedia(team: string, me: string, http: SyncHttp | undefined): Promise<number> {
    const s = this.syncFor(team, me, http)
    if (!s || s === 'refused' || !s.linked) return 0
    const n = await s.getMedia()
    this.tell()
    return n
  }

  /** The turn-start sync (BrowserCall FOLDER_SYNC_CALL): before the AI starts, for the chat the window shows. No
   * question is put on the card (a first link or a large delete waits for the run's own sync). */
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
    if (!tab.sendWhenIdle && !tab.whenIdle && !tab.command) return
    clearTimeout(tab.idleCheck)
    tab.idleCheck = setTimeout(() => {
      const w = tab.sendWhenIdle
      const g = tab.whenIdle
      if (!w && !g && !tab.command) return
      const idle = tab.exited !== null || !tab.pid ? Promise.resolve(tab.exited !== null) : runningShells([tab.pid]).then((b) => b.size === 0)
      void idle.then((yes) => {
        // the folder panel's Running list and the page's chip follow (a run that waits for input shows there too)
        const busy = !yes && tab.exited === null
        if (tab.command && (busy !== !!tab.busy || busy)) { tab.busy = busy; if (this.tabs.has(tab.id)) this.tell() }
        if (yes && g && tab.whenIdle === g) { tab.whenIdle = undefined; try { g() } catch { /* the next look sees it */ } }
        if (!w || !yes || tab.sendWhenIdle !== w) return
        tab.sendWhenIdle = undefined
        void this.syncRun(w.sync, { chatId: w.chatId, ...(w.turnId ? { turnId: w.turnId } : {}), sendOnly: true, retryMs: 60_000 }).catch(() => {})
      })
    }, 1500)
  }

  state(): TermState {
    const a = this.asks[0]
    return { available: this.available, chat: this.chat, ask: a ? this.questionView(a) : null, queued: Math.max(0, this.asks.length - 1), panel: this.panelOpen ? this.panelView(this.panelOpen === 'all') : null }
  }

  /** what the card shows of a question (never the main process's own fields) */
  private questionView(a: Ask): RunQuestion {
    const { callId: _c, key, person: _p, chatId, chatTitle, picked: _k, newNumbered: _n, shownAt: _s, onSeen: _o, always: _a, answer: _f, ...q } = a
    const other = key !== this.key
    return { ...q, otherChat: other, ...(other && chatTitle ? { otherChatTitle: chatTitle } : {}), ...(other && chatId ? { otherChatId: chatId } : {}) }
  }

  /** the panel shows its first-link question now (the narrow window's panel stays open for it) */
  get panelAsking(): boolean {
    const f = this.folder()
    const root = f.chosen && f.path ? realFolder(f.path) : null
    return !!root && this.linkAsks.has(root)
  }

  /** The folder panel (the chip in the chat header, or the app menu's "Folder and running programs…"). */
  private panelView(all: boolean): FolderPanelView {
    const f = this.folder()
    const home = realFolder(homedir())
    const g = this.githubView()
    const v0 = g ? undefined : this.syncView()
    // a team server too old for the folder sync: nothing to say (the chip says nothing either)
    const v = v0?.off === 'old_server' ? undefined : v0
    const root = f.chosen && f.path ? realFolder(f.path) : null
    const linkAsk = root ? this.linkAsks.get(root) : undefined
    return {
      folder: f.path ? shortFolder(f.path, homedir()) : null,
      name: f.path ? folderName(f.path, home) : null,
      chosen: f.chosen,
      missing: f.missing,
      project: this.project?.name ?? null,
      ...(this.project?.chat ? { chatFolder: true } : {}),
      ...(linkAsk ? { linkAsk: root && this.linkSending.has(root) ? { ...linkAsk, sending: this.linkSending.get(root)! } : linkAsk } : {}),
      ...(g ? { github: g } : {}),
      ...(v ? { sync: v } : {}),
      running: this.running(all),
      ...(root && this.available ? this.claudeView(root) : {}),
      ...(root && !f.missing ? this.gitView(root) : {}),
      ...(this.o.computerName ? { computer: this.o.computerName() } : {}),
      all,
    }
  }

  /** the folder panel's Git section of the linked folder (main/git-summary.ts): read when the panel opens, the folder
   * changes or one of the chat's runs ends; shown once read (docs/decisions/20261208-folder-side-panel.md) */
  private gitRead: { folder: string; summary: GitSummary | null } | undefined
  private gitReading: string | null = null
  private gitAgain = false
  private gitView(root: string): { git?: GitSummary } {
    const had = this.gitRead?.folder === root ? this.gitRead.summary : undefined
    if ((had === undefined || this.gitAgain) && this.gitReading !== root) {
      this.gitReading = root
      this.gitAgain = false
      const home = realFolder(homedir())
      void gitSummary(root, { home, roots: appDataRoots(home) }).catch(() => null).then((summary) => {
        if (this.gitReading !== root) return
        this.gitReading = null
        const before = JSON.stringify(this.gitRead)
        this.gitRead = { folder: root, summary }
        if (this.panelOpen && JSON.stringify(this.gitRead) !== before) this.tell()
      })
    }
    return had ? { git: had } : {}
  }
  /** how many of the shown chat's runs ran at the last state: one fewer, a run ended (the Git section reads again) */
  private runsBefore = 0

  /** the folder panel's Claude Code sessions of the linked folder (read once each time the panel opens or the folder
   * changes; the panel shows them when read) */
  private claudeList: { folder: string; sessions: { id: string; title: string | null; updatedAt: string }[] } | undefined
  private claudeReading: string | null = null
  private claudeView(root: string): { claude?: NonNullable<FolderPanelView['claude']> } {
    if (this.claudeList?.folder === root) return { claude: this.claudeList.sessions }
    if (this.claudeReading !== root) {
      this.claudeReading = root
      void listClaudeSessions(root, { dataDir: claudeDataDir({ env: process.env, home: homedir() }), limit: 5 }).catch(() => []).then((list) => {
        if (this.claudeReading !== root) return
        this.claudeReading = null
        this.claudeList = { folder: root, sessions: list.map((x) => ({ id: x.id, title: x.title ?? x.firstPrompt, updatedAt: x.updatedAt })) }
        if (this.panelOpen) this.tell()
      })
    }
    return {}
  }

  /** a session the folder panel shows now (its click asks the page to open that session's review) */
  claudeShown(id: string): boolean {
    return !!this.panelOpen && this.panelSettled() && !!this.claudeList?.sessions.some((x) => x.id === id)
  }

  /**
   * Link a folder the app found itself (a Claude Code session's own folder; docs/decisions/20261208-claude-session-home.md)
   * to a chat's project on this computer (a chat with no project: its own folder), by the folder question's rules
   * (runFolder): never the home folder or above, nor the app data, nor a folder that overlaps another project's linked
   * folder; a project that already has another folder linked keeps it. The chat's project comes from the team server.
   */
  async linkChatFolder(team: string, chatId: string, folder: string): Promise<boolean> {
    if (!this.available || !team || !/^[A-Za-z0-9_-]{1,100}$/.test(chatId)) return false
    const r = await this.o.projectOf?.(chatId).catch(() => null)
    const project = r?.project
    if (!project) return false
    const picked = realFolder(folder)
    const home = realFolder(homedir())
    try { if (!statSync(picked).isDirectory()) return false } catch { return false }
    if (homeOrAboveOf(picked, home) || underAppData(picked) || this.overlapOf(team, project.id, picked)) return false
    const link = this.linkOf(team, project)
    if (link.chosen && link.path) return realFolder(link.path) === picked
    this.saved.projects[projectKey(team, project.id)] = picked
    if (team === this.team && chatId === this.chat) { if (this.project === undefined) this.project = project; this.pickRefused = null }
    this.write()
    this.tell()
    return true
  }

  /** The AI's programs that still run: the shown chat's (or every chat's of this person, from the app menu). */
  private running(all: boolean): RunningView[] {
    const key = this.key
    const person = `${this.team}/${this.personOf(this.team)}/`
    const home = realFolder(homedir())
    return [...this.tabs.values()].filter((t) => t.busy && t.exited === null && t.command && (all ? t.key.startsWith(person) : t.key === key)).map((t) => ({
      id: t.id,
      words: runWords(t.command!, { home, folderIsHome: realFolder(t.cwd) === home }),
      command: maskSecrets(t.command!),
      otherChat: t.key !== key,
      waiting: this.waiting(t),
    }))
  }

  /** a run waits for keyboard input nobody can give (review B5) */
  private waiting(t: Tab): boolean {
    if (t.exited !== null || !t.busy) return false
    const lines = t.tail.text().slice(-2000).split(/\r?\n/).slice(-4)
    return waitingForInput(lines.map((l) => runOutputText(l, { max: 400 })), Date.now() - (t.outputAt ?? 0))
  }

  /** The page's folder chip for the shown chat (the folder's name only, never its path). */
  chip(): FolderChip {
    // this computer's own Auto mode for the person signed in (the composer's pill shows it: final QA 12-07 N1)
    const auto = this.autoMode(this.team, this.personOf(this.team)) === 'auto'
    if (!this.available || !this.chat) return { name: null, dot: false, running: 0, canLink: false, auto }
    const f = this.folder()
    const home = realFolder(homedir())
    const root = f.chosen && f.path ? realFolder(f.path) : null
    const v = root ? this.syncView() : undefined
    const off = v?.state === 'off' && v.off && !['not_now', 'not_linked', 'old_server', 'github_mode'].includes(v.off)
    const running = this.running(false).length
    return {
      name: f.path ? folderName(f.path, home) : null,
      dot: f.missing || (!!root && this.linkAsks.has(root)) || !!off || this.running(false).some((r) => r.waiting),
      running,
      canLink: !!this.project,
      auto,
      ...(this.panelOpen ? { open: true } : {}),
    }
  }

  /** Open the folder panel (the chip: this chat; the app menu: every chat's running programs) or close it. */
  openPanel(mode: 'chat' | 'all' | false) {
    if (this.panelOpen === mode) return
    this.panelOpen = mode
    // the folder's Claude Code sessions are read again each time it opens
    this.claudeList = undefined
    this.claudeReading = null
    // and its git state
    this.gitAgain = true
    // not shown until the app window placed it (markPanelShown)
    this.panelShownAt = undefined
    this.tell()
  }

  /** when the app window last placed or moved the folder panel (review M1): its buttons count only a moment later,
   * as the card's, so a page that opens it under the pointer cannot have a press land on Send, Combine, Unlink or Stop */
  private panelShownAt: number | undefined
  markPanelShown() {
    if (!this.panelOpen) return
    this.panelShownAt = Date.now()
    this.o.send('term:moment', 'panel')
  }
  /** the panel is open and has been where it is for ASK_SETTLE_MS */
  panelSettled(): boolean {
    return !!this.panelOpen && this.panelShownAt !== undefined && Date.now() - this.panelShownAt >= ASK_SETTLE_MS
  }

  /** The folder panel's Unlink, taken only once the panel settled (review M1). */
  unlinkFromPanel(): boolean {
    if (!this.panelSettled()) return false
    this.setProjectFolder(null)
    return true
  }

  /** The folder panel's Stop, taken only once the panel settled (review M1); terminal_stop calls stopRun itself. */
  async stopFromPanel(id: string, o: { team: string; me: string }): Promise<'interrupted' | 'closed' | null> {
    if (!this.panelSettled()) return null
    return this.stopRun(id, o)
  }

  /** The card was placed on the screen with the head question (app-window.ts, after the view has its place and is
   * shown), or moved (resize, focus, visibility): a press counts only a moment after this (review B2). */
  markShown(id: string | null, o: { fresh?: boolean } = {}) {
    const a = this.asks[0]
    if (!a || (id !== null && a.id !== id)) return
    const now = Date.now()
    a.shownAt = id === null ? undefined : now
    // a move of a card the person has been looking at keeps when they first saw it (Escape counts from then); hidden,
    // or the window was shown or restored, or the card's page loaded again (o.fresh): seen again from now
    a.seenAt = id === null ? undefined : o.fresh || a.seenAt === undefined ? now : a.seenAt
    if (id !== null) a.onSeen?.()
    // the card locks its buttons again until a press would count, so a press on a button that looks ready is never
    // dropped without a sign
    if (id !== null) this.o.send('term:moment', id)
  }

  private lastChip = ''
  private tell() {
    const runs = this.available && this.chat ? this.running(false).length : 0
    if (runs < this.runsBefore) this.gitAgain = true
    this.runsBefore = runs
    this.o.send('term:state', this.state())
    const c = this.chip()
    const j = JSON.stringify(c)
    if (j !== this.lastChip) { this.lastChip = j; this.o.chip?.(c) }
  }

  /** The output of one run for its step's Details (review B8): only a run of this team and person, the text after its
   * line (our own setup lines never), secrets masked, plain text, at most 16,000 characters from the end; whether it
   * still runs or waits for input. Null: no such run here (an older one, another person's, another computer's). */
  runOutput(team: string, me: string, callId: string): { text: string; running: boolean; waiting: boolean } | null {
    const tab = [...this.tabs.values()].find((t) => t.callId === callId && t.key.startsWith(`${team}/${me}/`))
    if (!tab || tab.mark === undefined) return null
    // the run's own output: never the shell's next prompt or zsh's end-of-line mark (Mac QA of #1200)
    const running = !!tab.busy && tab.exited === null
    const text = runStepText(tab.tail.since(tab.mark), { max: 16_000, cols: tab.cols, ...(tab.prompt ? { prompt: tab.prompt } : {}), idle: !running && tab.exited === null })
    // the shell's echo of the typed line is the first line: it is the step's command already
    const lines = text.split('\n')
    const want = (tab.command ?? '').slice(0, 30)
    if (want && lines.length && lines[0]!.includes(want)) lines.shift()
    return { text: maskSecrets(lines.join('\n').replace(/^\n+/, '')), running, waiting: this.waiting(tab) }
  }

  /** Stop one of the person's running programs (the folder panel's Stop, terminal_stop): Ctrl-C, and when it still runs
   * 2 seconds later the tab ends with every process it started (the helper ends the process group; Windows: its job). */
  async stopRun(id: string, o: { team?: string; me?: string } = {}): Promise<'interrupted' | 'closed' | null> {
    const tab = this.tabs.get(id)
    if (!tab || tab.by !== 'ai') return null
    if (o.team && o.me && !tab.key.startsWith(`${o.team}/${o.me}/`)) return null
    tab.proc?.stdin.write(encodeFrame('d', Buffer.from('\u0003')))
    await settle(tab, 600, 2000)
    const still = tab.exited === null && !!tab.pid && (await runningShells([tab.pid])).size > 0
    if (still) { this.close(tab.id); return 'closed' }
    tab.busy = false
    this.tell()
    return 'interrupted'
  }

  /** A new tab for an AI run of a chat (`key`), started in `at` (runFolder: never the home folder by itself). The runs
   * of a chat that ended or sit idle beyond the last few are closed. */
  newTab(by: TermOwner, cols: number, rows: number, key: string, at: string, o: { noClick?: boolean } = {}): string | null {
    if (!this.available || !this.o.helper) return null
    const old = [...this.tabs.values()].filter((t) => t.key === key && !t.busy)
    for (const t of old.slice(0, Math.max(0, old.length - KEEP_IDLE_RUNS))) this.close(t.id)
    const id = `t${++this.seq}`
    const cwd = at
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
    this.active.set(key, id)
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
    this.arrived(call)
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
   * The person's answer on the run card (main.ts fromTerm only). Taken only for the question on the card, with the
   * exact line the card showed (`shown`), once it has been shown for a moment: a double-click on Run cannot answer the next
   * queued line that took the first one's place under the pointer (client review D1), and a press within a second of the
   * question showing is not taken. `always`: the rules the card showed under "Always allow", exactly; they are kept only
   * when they are the ones this question offers.
   */
  answer(id: string, yes: boolean, shown: unknown, always?: unknown) {
    const a = this.asks[0]
    if (!this.settledHead(id, shown)) {
      debug('terminal answer not taken', id)
      return
    }
    // the folder question is answered with a folder (answerFolder, pickForFolder, newForFolder)
    if (a!.kind === 'folder' && yes) return
    // GitHub mode's repository list says yes only with the repository picked (pickRepo)
    if (yes && a!.kind === 'sync-github' && a!.github === 'pick') return
    if (always !== undefined) {
      if (!yes || !Array.isArray(always) || !a!.offer.length || always.length !== a!.offer.length || always.some((x, i) => x !== a!.offer[i])) return
      a!.always = true
    }
    a!.answer(yes ? 'ran' : 'declined')
  }

  /**
   * Escape on the run card: Don't run (no, for every kind of question). A key does not land where the pointer is, so a
   * move of the card (it grew when a second question queued behind it, the window was resized) does not restart its
   * moment as it does for the buttons (review B2): it counts once this question, with this line, has been on the
   * screen for ASK_SETTLE_MS since it came up. An Escape meant for the question before still never dismisses a new one.
   */
  dismiss(id: string, shown: unknown) {
    const a = this.asks[0]
    const now = Date.now()
    if (!a || a.seenAt === undefined || !askAnswerable({ ...a, shownAt: a.seenAt }, id, shown, now) || now - a.seenAt < ASK_SETTLE_MS) {
      debug('terminal escape not taken', id)
      return
    }
    a.answer('declined')
  }

  /** GitHub mode's repository list: the person picked one (`full`: "owner/name", one of the list the card showed) and
   * pressed Use this repository. Taken as answer() takes a press. */
  pickRepo(id: string, shown: unknown, full: unknown) {
    const a = this.asks[0]
    if (!a || a.kind !== 'sync-github' || a.github !== 'pick' || typeof full !== 'string' || !a.repos?.includes(full)) return
    if (!this.settledHead(id, shown)) return
    a.picked = full
    a.answer('ran')
  }

  /**
   * When the request (`callId`) first reached this app: its questions end at ASK_WAIT_MS after that, and before the
   * call's own deadline on the team server (its `deadline`, in server time) by DEADLINE_MARGIN_MS, so the app's "no
   * answer" always reaches the server before the server gives up (re-check of #1184, item 10). Kept on the first
   * arrival: the call sent again after a reconnect, a second question of the same request (folder, sync, run) and the
   * card placed again, hidden or moved never move it. Returns the local time the request's questions end.
   */
  private arrived(call: { callId: string; deadline?: number }): number {
    const had = this.deadlines.get(call.callId)
    if (had !== undefined) return had
    const now = Date.now()
    let until = now + (this.o.askWaitMs ?? ASK_WAIT_MS)
    const server = typeof call.deadline === 'number' && Number.isFinite(call.deadline) ? call.deadline - (this.o.clockOffset?.() ?? 0) - DEADLINE_MARGIN_MS : NaN
    // a deadline that is already past or absurdly far (a clock far off) is not trusted; the app's own limit holds
    if (Number.isFinite(server) && server > now && server < until) until = server
    this.deadlines.set(call.callId, until)
    if (this.deadlines.size > 500) this.deadlines.delete(this.deadlines.keys().next().value!)
    return until
  }
  /** the local time each request's questions stop waiting (arrived) */
  private deadlines = new Map<string, number>()

  /** Put a question on the run card and wait for the person's answer, or "no answer" at the end of its request's wait
   * (arrived: from the request's first arrival, never from when the card shows or moves). `front`: before every other
   * question (the mode sheet over the run card that opened it); `waitMs`: a shorter wait of its own (the one-time
   * question). */
  private ask(ask: Ask, o: { front?: boolean; waitMs?: number; waitFromSeen?: boolean } = {}): Promise<Answer> {
    const fromSeen = o.waitFromSeen && o.waitMs !== undefined
    const until = Math.min(this.arrived(ask), o.waitMs !== undefined && !fromSeen ? Date.now() + o.waitMs : Infinity)
    return new Promise<Answer>((resolve) => {
      const timer = setTimeout(() => ask.answer('timeout'), Math.max(0, until - Date.now()))
      // `waitFromSeen`: the short wait starts when the question is first on screen (markShown), never while it waits
      // hidden (the one-time question while no chat is on screen)
      let short: ReturnType<typeof setTimeout> | undefined
      if (fromSeen) ask.onSeen = () => { short ??= setTimeout(() => ask.answer('timeout'), o.waitMs!) }
      ask.answer = (y: Answer) => {
        clearTimeout(timer)
        clearTimeout(short)
        const i = this.asks.indexOf(ask)
        if (i < 0) return
        this.asks.splice(i, 1)
        this.tell()
        resolve(y)
      }
      if (o.front) {
        // the question it covers is shown again afterwards, as a new moment (no press is taken until then)
        const covered = this.asks[0]
        if (covered) covered.shownAt = undefined
        this.asks.unshift(ask)
      } else this.asks.push(ask)
      // the card shows the question (app-window.ts) and the window asks for attention; each question has its own time
      this.tell()
      this.o.asking?.()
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
        ? 'Runs of this chat: ' + now.map((t) => `${t.id} (${t.command ? JSON.stringify(maskSecrets(t.command).slice(0, 120)) : t.title}, ${t.exited !== null ? 'ended' : this.waiting(t) ? 'waiting for keyboard input nobody can give: stop it with terminal_stop and run it with a non-interactive flag' : t.busy ? 'still running' : 'finished'})`).join('; ') + '.'
        : 'This chat has no run yet.'
    }
    const view = (t: Tab) => ({ id: t.id, title: t.title, by: t.by, running: t.exited === null })
    const c = parsed.call
    if (c.tool === 'terminal_read') {
      const tab = c.input.tab ? tabs.find((t) => t.id === c.input.tab) : (tabs.find((t) => t.id === this.active.get(key)) ?? tabs.at(-1))
      if (!tab) return c.input.tab ? result(`No run ${c.input.tab} in this chat. ${list()}`, false, 'error') : result(list(), true, 'read')
      // our own setup line (history off) never shows, to the AI either
      const off = historyOffLine(tab.argv0)
      const lines = (await tab.screen.lines(c.input.lines ?? 200)).split('\n').filter((l) => !off || !l.includes(off)).join('\n')
      return result(`${list()}\n${asTerminalData(view(tab), lines)}`, true, 'read', { tab: tab.id, tabBy: tab.by })
    }
    if (c.tool === 'terminal_stop') {
      const tab = tabs.find((t) => t.id === c.input.tab)
      if (!tab) return result(`No run ${c.input.tab} in this chat. ${list()}`, false, 'error', { tab: c.input.tab })
      if (tab.by !== 'ai') return result('Not done: this run was not started by you. Ask the user to stop it.', false, 'refused', { tab: tab.id, tabBy: tab.by })
      if ((c.input.action ?? 'interrupt') === 'close') {
        this.close(tab.id)
        return result(`Run ${tab.id} ended with the programs it started.`, true, 'closed', { tab: tab.id, tabBy: tab.by })
      }
      // Ctrl-C; still running 2 seconds later: it ends with every program it started (review B5)
      const how = await this.stopRun(tab.id)
      if (how === 'closed') return result(`Run ${tab.id} did not stop on Ctrl-C, so it was ended with the programs it started.`, true, 'closed', { tab: tab.id, tabBy: tab.by })
      return result(`Ctrl-C sent to run ${tab.id}; it stopped.\n${asTerminalData(view(tab), await tab.screen.lines(20))}`, true, 'interrupted', { tab: tab.id, tabBy: tab.by })
    }
    if (c.tool === 'terminal_files') {
      // copies between the team and the chat's folder: asked every time on the run card, never covered by a rule
      // (docs/decisions/20261201-terminal-shared-heavy-jobs.md)
      if (!io) return result('This desktop app window cannot reach the team server for files.', false, 'error')
      // a call that does not name its person cannot be checked: no files (security review of #918)
      if (call.user === undefined) return result('Not copied: this request does not say whom it is for (the team server is older than this app).', false, 'refused')
      const where = await this.runFolder(team, me, call, key)
      if ('no' in where) return result(where.no === 'timeout' ? 'The user did not choose a folder within 3 minutes, so nothing was copied.' : where.no === 'cancelled' ? 'The answer was stopped, so nothing was copied.' : 'The user did not choose a folder, so nothing was copied.', false, where.no === 'timeout' ? 'timeout' : where.no === 'cancelled' ? 'cancelled' : 'declined')
      const folder = where.folder
      const home = realFolder(homedir())
      // never the home folder or a folder above it: `out` could send the person's keychains, cookies or keys, `in` would
      // drop files there (security review of #919; the read-only set stays out of it for the same reason)
      if (homeOrAboveOf(folder, home)) return result('Not copied: files are copied only into or out of a project folder, never the home folder. Ask the user to choose a project folder for this chat.', false, 'guard')
      if (underAppData(folder)) return result('Not copied: the folder linked to this chat is inside the apps\' own data on this computer (keychains, cookies, settings). Ask the user to link a project folder instead.', false, 'guard')
      const shared = call.shared?.chat
      const title = this.titles.get(call.callId)
      const base = { id: `a${++this.seq}`, callId: call.callId, key, person: me, folder: shortFolder(folder, homedir()), name: folderName(folder, home), home: false, risk: null, offer: [] as string[], chatId: call.chatId, ...(title ? { chatTitle: title } : {}), ...(shared ? { shared } : {}), answer: () => {} }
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
    // terminal_run: one line, checked; then the person's rules, else their yes on the run card
    const command = c.input.command
    // Auto mode, gate 1 of PR c: a verdict counts only when the team server confirms it to this app itself
    this.endOtherTurns(key, call.turnId)
    // (never in a shared or project chat: Auto never runs there, so a verdict on such a call is not believed; review of #1200)
    if (call.auto && (call.shared || !(this.autoMode(team, me) === 'auto' && await this.verdictConfirmed(call, 'terminal_run', command, io)))) call = { ...call, auto: undefined }
    const guard = checkCommand(command, { shell: process.platform === 'win32' && !this.o.testShell ? 'powershell' : 'posix' })
    if (!guard.ok) return result(`Not run: ${guard.reason}. Send one plain command line.`, false, 'guard')
    // the folder, resolved once: what the rules are matched against, what the card shows and where the run starts (the
    // asking chat's own folder, or the person's answer to the folder question first; never the home folder by itself)
    const where = await this.runFolder(team, me, call, key)
    if ('no' in where) return result(where.no === 'timeout' ? 'The user did not choose a folder within 3 minutes, so nothing was typed. Ask the user which folder to work in.' : where.no === 'cancelled' ? 'The answer was stopped, so nothing was typed.' : 'The user did not choose a folder, so nothing was typed. Ask the user which folder to work in.', false, where.no === 'timeout' ? 'timeout' : where.no === 'cancelled' ? 'cancelled' : 'declined')
    const folder = where.folder
    if (c.input.description) this.notes.set(call.callId, c.input.description)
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
        ? `Not run: nothing was typed. This folder uses ${repoWords} and is still empty. The user copies the clone line from the folder panel (the chat's folder button) and runs it in their own terminal app (GitHub's sign-in stays theirs); then call terminal_run again.`
        : `Not run: nothing was typed. This folder uses a GitHub repository and is still empty. The user asks ${github.linker ?? 'an editor of this project'} for the repository, clones it into this folder with their own terminal app, then call terminal_run again.`, false, 'guard')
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
    // a walk through the whole home folder is never run with no click, nor kept as a rule (review B7)
    const homeIs = homeOrAboveOf(folder, home)
    const words = runWords(command, { home, folderIsHome: homeIs })
    // a walk through the whole home folder, or any run in the home folder (only ever a one-time pick): asked, and no
    // Always is offered for it (review B7, L6)
    if (words === 'homeWalk' || (homeIs && decision.kind === 'ask')) decision = { kind: 'ask', offer: [], why: 'outside' }
    let rule: string | undefined
    let added: TermRule[] | undefined
    /** Auto mode's verdict let it run with no click */
    let byVerdict = false
    /** the person's click on the card: Run, or Always allow (with the rules it kept) */
    let approved: { always: string[] } | undefined
    let tab!: Tab
    // (twice at most: a no-click run whose tab cannot prove its seal is asked, then started again)
    for (;;) {
      if (decision.kind === 'allow' && !pulled && !gitLine) {
        rule = decision.rules.map((r) => r.pattern).join(' | ') || 'read-only'
      } else if (!approved && !pulled && !gitLine && this.takeApproved(key, call.turnId, command)) {
        // the person approved this exact line on the app's own card a moment ago (a permission prompt's yes, the block
        // card's 실행): that click is the approval, no second question
        rule = undefined
        approved = { always: [] }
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
        const note = cardDescription(this.notes.get(call.callId))
        const title = this.titles.get(call.callId)
        // Auto mode where this person can use it (plan 20261207-0238-auto-outside-to-classifier), in 매번 묻기 only: the
        // one-time question before the first run card (a short wait of its own; never over a card on screen), then the
        // card's quiet "자동 모드로 바꾸기". Never on received code, a critical removal, the home folder or a shared chat
        // (Auto never runs there); the facts are the app's own request, never the page's.
        let autoLink = false
        let autoSwitched = false
        if (mode === 'ask' && !unchecked && !pulled && !gitLine && !homeIs && !call.shared && autoFloor(command, folder, home, shell) === null) {
          const facts = await this.autoFactsFor(team)
          if (facts?.team && !facts.off) {
            autoLink = true
            if (!facts.set) {
              const before = { callId: call.callId, chatId: call.chatId, cancelled: false }
              const chosen = await this.openAutoMode(team, me, { first: true, run: before, team: facts.team })
              if (before.cancelled) return result('The answer was stopped, so nothing was typed.', false, 'cancelled', { sync: synced })
              if (chosen !== null) await this.o.autoSave?.(team, chosen).catch(() => {})
              if (chosen === 'auto') { autoSwitched = true; autoLink = false }
            }
          }
        }
        // the app's own risk lines (common/run-risk.ts): the headline is the AI's description, so these never are
        const { risks, checked } = runCheck(command, { home, folderIsHome: homeIs, outside: why === 'outside', shell, folder, platform: process.platform, rules: allRules })
        const ask: Ask = {
          id: `a${++this.seq}`, callId: call.callId, key, person: me, kind: 'run', command, folder: shortFolder(folder, homedir()), name: folderName(folder, home), home: homeIs, offer,
          ...(autoLink ? { autoLink: true as const } : {}), ...(autoSwitched ? { autoSwitched: true as const } : {}),
          words, risk: risks[0]?.kind ?? null, risks, checked, ...(note ? { note } : {}), ...(longRunning(command) ? { longRunning: true } : {}),
          chatId: call.chatId, ...(title ? { chatTitle: title } : {}),
          ...(why ? { why } : {}), ...(call.shared?.chat ? { shared: call.shared.chat } : {}), ...(pulled ? { pulled, pulledWas } : {}), ...(pulledGit ? { pulledGit: true } : {}), answer: () => {},
        }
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
    // the run's line and where its output starts, for the step's Details and the folder panel (runOutput, running)
    tab.command = command
    tab.callId = call.callId
    tab.mark = tab.tail.end()
    tab.prompt = promptBefore(tab.tail.text())
    tab.busy = true
    this.notes.delete(call.callId)
    this.titles.delete(call.callId)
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
type AiCall = { callId: string; chatId: string; turnId?: string; tool: string; args: unknown; user?: string; alwaysOff?: boolean; shared?: { chat: string }; window?: string; auto?: TerminalAutoVerdict; /** the team server's deadline for the call (server time) */ deadline?: number }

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

/** a press on the card this soon after its question changed is not taken (a click meant for the question before) */
export const ASK_SETTLE_MS = 1000
/** idle runs of a chat kept for terminal_read; older ones are closed when a new one starts */
const KEEP_IDLE_RUNS = 5

/** The home folder itself or a folder above it (/Users, /): never a chat's folder, only one run's. */
const homeOrAboveOf = (real: string, home: string) => homeOrAbove(real, home)

/** A folder name for "New folder": the project's or chat's name with characters no system takes left out. */
/** The name "New folder" gives (final QA 12-07 F2): the project's or chat's title with no ellipsis (a shortened title
 * ends in one), nothing a file system refuses, cut to about 30 characters at a word; '' when nothing is left. */
export function newFolderName(title: string): string {
  let s = safeFolderName(title.replace(/…|\.{2,}/g, ' '))
  if (s.length > 30) {
    const cut = s.slice(0, 31)
    const space = cut.lastIndexOf(' ')
    s = space >= 12 ? cut.slice(0, space) : s.slice(0, 30)
  }
  return s.replace(/[\s.,;:!?'"()\-–—]+$/u, '').trim()
}

/** What "New folder" names the folder after: a project's name; in a chat with no project (or none known) the chat's
 * title only when the person named it (`named`: an auto title is the prompt's opening words); else '' (the plain
 * numbered name). */
export function newFolderSource(project: TermProject, title: string | null, named: boolean): string {
  if (project && !project.chat) return project.name
  if (project?.chat) return project.named ? project.name : ''
  return named ? (title ?? '') : ''
}

/** The folder the system picker gave, as it is linked. Linux's GTK chooser gives back what was typed in its location
 * bar with Open (re-check of #1184, item 7, tried in a Linux container): a file, or a folder that is not there yet. The
 * separators at its end are dropped, a file gives its own folder, a new name in a folder that is there is made (the
 * dialog offers to make folders), anything else is refused (null). */
export function pickedFolder(path: string | null | undefined): string | null {
  if (typeof path !== 'string' || !path.trim()) return null
  let p = path.trim()
  if (!isAbsolute(p)) return null
  const root = parsePath(p).root
  while (p.length > root.length && (p.endsWith('/') || p.endsWith(sep))) p = p.slice(0, -1)
  try {
    const st = statSync(p)
    if (st.isDirectory()) return p
    return st.isFile() ? parsePath(p).dir || null : null
  } catch {}
  try {
    if (!statSync(parsePath(p).dir).isDirectory()) return null
    mkdirSync(p)
    return p
  } catch {
    return null
  }
}

export function safeFolderName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '').slice(0, 80)
}

/** the app's own sentences on the run card, in every language: a description that repeats one is not shown (it could
 * pose as the app's warning or its "checked" calm) */
const CARD_OWN_WORDS = Object.values(STRINGS).flatMap((t) => Object.entries(t).filter(([k]) => k.startsWith('run.risk.') || k === 'run.unchecked' || k === 'run.byAi').map(([, v]) => String(v).replace(/\{[^}]*\}/g, '').trim().toLowerCase())).filter((v) => v.length >= 6)

/** The AI's description as the run card's headline (plan 20261207-0239): what shellDescription lets through (nothing
 * that reads like a command), with the same cleaning, but up to 100 characters instead of a step line's 60; at most two
 * combining marks in a row; no leading symbols or emoji and no "[Run]"-like button text (review of #1210, F8). None
 * (the card uses its own words): invisible text only, or one of the card's own sentences. */
export function cardDescription(v: unknown): string {
  if (!shellDescription(v) || typeof v !== 'string') return ''
  let s = maskSecrets(v.slice(0, 300))
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\$\{?TRINA_[A-Z_]+\}?(?:\/[^\s"'`]*)?/g, '')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .replace(/\[[^\]\n]{1,24}\]/g, ' ')
    .replace(/\s*·\s*/g, ' ').replace(/\s+/g, ' ').trim()
  s = s.replace(/^(?:[\p{So}\p{Sk}\p{Extended_Pictographic}‍️\s]|[\u{1F1E6}-\u{1F1FF}])+/u, '').trim()
  // invisible only (the Hangul fillers are letters that show nothing)
  if (!s.replace(/[\p{M}\p{Z}\p{C}\p{P}\p{S}\u3164\u115f\u1160\uffa0]/gu, '')) return ''
  const low = s.toLowerCase()
  if (CARD_OWN_WORDS.some((w) => low.includes(w))) return ''
  return s.length > 100 ? `${s.slice(0, 99)}…` : s
}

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
  // nobody can type into a run (review B5): git, npm, pip and apt answer their own questions or fail; CI is not set (it
  // changes how many tools behave and print, more than it helps). CDPATH empty: a `cd sub` always goes to the folder's
  // own `sub` (Auto mode's floors follow it there; b2 review)
  const out: Record<string, string> = { ...base, GIT_PAGER: 'cat', PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', npm_config_yes: 'true', PIP_NO_INPUT: '1', DEBIAN_FRONTEND: 'noninteractive', CDPATH: '' }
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
/** the one-time Auto question waits this long; then the run card behind it comes (plan review of 20261207-0238, item 7) */
const AUTO_FIRST_WAIT_MS = 30_000
/** a request's questions end this long before the call's deadline on the team server (the "no answer" must get there) */
const DEADLINE_MARGIN_MS = 20_000
/** the version of the checks that guard 자동 in terminal.json (the verdict check of PR c): another value reads 매번 묻기 */
const AUTO_MODES_VERSION = 1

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
  return a === b || (!!a && !!b && a.id === b.id && a.name === b.name && !!a.chat === !!b.chat && !!a.named === !!b.named)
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
