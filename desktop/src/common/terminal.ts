// The AI's runs on the person's computer (docs/decisions/20261130-desktop-terminal-ai.md; no terminal pane since
// docs/decisions/20261206-terminal-pane-removed.md): the pure parts, unit-tested in tests/unit/e-terminal.test.ts. The
// main process side is main/terminal.ts, the app's own run card and folder panel ui/terminal.ts, the pty helper
// desktop/native/term (mycel-term).
import { shellKind, type ShellKind } from '@mycel/shared/shell-words'

/** who opened a tab: only the AI does since the pane is gone ('person' stays for tabs of an older start) */
export type TermOwner = 'person' | 'ai'

/** The pane's folder sync line (main/terminal.ts syncView). Never git words. */
export interface TermSyncView {
  /** synced; offline (the team server could not be reached); off (see `off`); waiting (linked at the next run) */
  state: 'synced' | 'offline' | 'off' | 'waiting'
  off?: 'busy' | 'bad_path' | 'read_only' | 'old_server' | 'git_missing' | 'github_mode' | 'repo_gone' | 'left_out' | 'no_project' | 'guest' | 'no_access' | 'bad_subfolder' | 'repo_full' | 'storage_full' | 'too_many_roots' | 'nested_root' | 'too_many_files' | 'not_now' | 'not_linked' | 'refused' | 'missing' | 'cloud_check' | 'too_large' | 'other' | 'cloud' | 'overlap'
  /** the team server's own plain sentence for an off state (a person removed: "You're no longer a member of …") */
  message?: string
  /** off 'overlap': the other chat's or project's linked folder that is in the way ("~/Desktop/Trina"), and that chat's
   * id when it is a chat with no project (the panel's "Open the chat") */
  overlap?: string
  overlapChat?: string
  /** the team folder ("Projects/Promo") */
  folder: string
  /** when it last synced (epoch ms) */
  at: number | null
  /** local changes not sent yet */
  unsent: number
  /** team changes that wait until the process in the folder stops */
  held: number
  /** videos, pictures and large files only on the team (the pane's Get button) */
  media: number
  /** paths not written or not sent (at most 5 shown) */
  problems: string[]
  /** names some computer cannot use (Windows: < > : " | ? *, a trailing dot or space, CON, NUL, …) or the team refused:
   * not shared (at most 5 shown) */
  badNames: string[]
  /** files that differ from another file here only in capital letters (a case-sensitive disk): one is shared, these are
   * left out (at most 5 shown) */
  caseClash?: string[]
  /** read only on the team: changes here stay on this computer */
  readOnly: boolean
  /** subfolders with their own access, not synced */
  leftOut: string[]
  /** received deletes moved to the trash at the last sync */
  trashed: number
  /** files whose two versions wait to be combined by the AI (this computer's version is kept on the team meanwhile) */
  combine: number
  /** deletes the team did not take at the last sync (its file changed there): they come back */
  notDeleted: number
  /** files here the team no longer has after its history started again: kept here, not sent */
  localOnly: number
  /** online-only files of a cloud app (OneDrive, Dropbox on Windows): skipped, not downloaded (at most 5 shown) */
  onlineOnly: string[]
  /** subfolders that got their own access after this computer had their files: the copies here stay (at most 5) */
  limitedHere: string[]
  /** the team cannot record changes now (repo_full: the folder is over the cap; storage_full: the team's disk) */
  full?: 'repo_full' | 'storage_full'
  /** an editor may switch the project to a GitHub repository: the quiet line at the end (GitHub mode) */
  canGitHub?: boolean
  /** a reader, and nobody linked the project yet: an editor links its folder first */
  editorFirst?: boolean
}

/** The pane's GitHub line for a GitHub-mode folder (main/terminal.ts githubView; docs/decisions/20261205-folder-sync-github.md). */
export interface TermGitHubView {
  /** "owner/name", only for the person who set GitHub mode and for admins (others: null, they ask `linker`) */
  repo: string | null
  /** who set it, for others' "Ask {linker} for the repository" (null: an editor of the project) */
  linker?: string | null
  /** the line the person runs in an empty folder (null: the folder holds files) */
  clone: string | null
  /** the repository is no longer reachable (renamed, moved, deleted, access taken away): an admin switches back */
  gone?: true
  /** the linker's GitHub sign-in stopped working (the repository may be fine): they connect GitHub again */
  signedOut?: true
  /** the person set GitHub mode (for "your sign-in" words) */
  mine?: true
  /** the owner or an admin: the line offers "Switch back to normal sync" */
  canReset?: true
}

/** How risky a run is, by the app's own reading of the line (never the AI's words): the card's seal-coloured line.
 * null: nothing to warn about. Auto mode (docs/AGENTS/plan, PR #1159) reads the same value. */
/** what a line can do, by the app's own reading (common/run-risk.ts): `network` sends something from this computer,
 * `remote` runs on (or fetches from) another computer, `downloaded` runs a program straight from the internet */
export type RunRisk = 'home' | 'downloaded' | 'sudo' | 'deletes' | 'outside' | 'network' | 'remote' | 'installs' | 'changes' | null

/** the run card shows at most this many risk lines, and at most this many values after one (then "+N") */
export const RISK_LINES_MAX = 3
export const RISK_WHAT_MAX = 3

/** one risk line of the run card: its category and what the app read for it (files, a host), cleaned for showing */
export interface RiskLine {
  kind: Exclude<RunRisk, null>
  what?: string[]
}

/** A question on the run card (docs/AGENTS/plan/20261206-0939-terminal-pane-run-ui.md "Plan review"): built by the main
 * process for every question, answered run / always / deny. Auto mode reuses it. */
export interface RunQuestion {
  id: string
  /** run a line; copy files into the folder (in: `command` lists the names) or out to the
   * team (out: the paths); a large delete of the folder sync (sync-deletes); GitHub mode's steps (sync-github) */
  kind: 'run' | 'in' | 'out' | 'sync-deletes' | 'sync-github' | 'write' | 'blocked' | 'auto-mode'
  /** blocked (Auto mode: a run the review refused): the review's category ("[Destructive or Unwanted Actions]") */
  blockReason?: string
  /** write (terminal_write): the start of the new text, under Details; the path is a protected one (hooks, CI, settings) */
  preview?: string
  protectedPath?: boolean
  /** auto-mode (the mode sheet): this computer's mode now; `autoFirst`: the one-time question, with the team value;
   * `autoOff`: why the AI's connection cannot use Auto (no 자동 button then) */
  autoNow?: 'ask' | 'auto'
  autoFirst?: 'allowed' | 'default'
  autoOff?: 'team' | 'engine' | 'gateway' | 'office-login' | 'connection'
  /** run, in 매번 묻기: the quiet "자동 모드로 바꾸기" link that opens the mode sheet in front of the card (only where the AI's
   * connection can use Auto, by the app's own facts; never on a received-code or critical-removal question) */
  autoLink?: true
  /** run: the person switched to 자동 from this card (or the one-time question just before it): "이번 명령은 확인이
   * 필요해요. 다음 명령부터 자동이에요." */
  autoSwitched?: true
  /** run: the app's own words for the line (SHELL_KIND_WORDS key, or a walk through the whole home folder) */
  words?: ShellKind | 'homeWalk'
  /** set by the app only: the most serious of `risks` (null: none) */
  risk: RunRisk
  /** set by the app only (common/run-risk.ts runRisks): one seal-coloured line each, most serious first; the card shows
   * the first RISK_LINES_MAX. Absent: an older main process, `risk` alone */
  risks?: RiskLine[]
  /** set by the app only: false when the app could not check every part of the line as a harmless kind (the card says
   * so and opens Details; security review of #1210). Absent: an older main process */
  checked?: boolean
  /** the AI's own short description of the run (shellDescription): the card's headline, as Claude Code's prompt shows
   * the Bash tool's `description`; none: the app's kind words (`words`) */
  note?: string
  /** the line exactly as it will be typed (the card shows it cut in the middle, whole under Details) */
  command: string
  /** the folder, shortened (~/work/Site), its last name (Site), and whether it is the home folder itself */
  folder: string
  name: string
  home: boolean
  /** a run whose line starts with `cd`: the folder it works in after them, for "In the … folder" (lineFolder; desktop
   * walk 12-10: `cd ~/x/envdir && cat .env` said "In your home folder"). `folder`, `name` and `home` stay the start
   * folder (what an Always rule holds for) */
  where?: { name: string; home: boolean } | { unknown: true }
  /** the question is for a chat that is not the one shown: its title, for "Asked in the chat '…'" with a link */
  otherChat: boolean
  otherChatTitle?: string
  /** that chat's id (the card's link opens it) */
  otherChatId?: string
  /** the rules "Always allow" adds, exactly as the card shows them (none: no Always button) */
  offer: string[]
  /** why there is no Always button (the card says it only where the person can act on it) */
  why?: 'platform' | 'form' | 'never' | 'outside' | 'too many' | 'unshowable' | 'off' | 'person' | 'pulled' | 'github'
  /** the line keeps running after the answer (a dev server, a log tail, a trailing &): the card says so */
  longRunning?: boolean
  /** the call is for this shared chat (its name) */
  shared?: string
  /** a sync question's numbers and names */
  sync?: { count?: number; bytes?: number; folder: string; name?: string }
  /** received team code since the person's last run (decision 12 of the folder sync) and what the run would have been */
  pulled?: string[]
  pulledWas?: 'allow' | 'offer' | 'ask'
  pulledGit?: boolean
  /** sync-github */
  github?: 'pick' | 'connect' | 'empty' | 'error' | 'reset'
  said?: string
  replace?: boolean
  repos?: string[]
}

/** A program the AI started that still runs (the folder panel's "Running" list, with Stop) */
export interface RunningView {
  id: string
  /** the app's words for it and the line */
  words: ShellKind | 'homeWalk'
  command: string
  /** the chat it belongs to is not the one shown (the app menu's panel lists every chat's) */
  otherChat: boolean
  /** it waits for keyboard input nobody can give (waitingForInput) */
  waiting: boolean
}

/** The folder panel (the chip in the chat header, or the app menu's "Folder and running programs…") */
export interface FolderPanelView {
  /** the chat's folder: shortened, its last name; chosen: a folder is linked; missing: the linked folder is gone */
  folder: string | null
  name: string | null
  chosen: boolean
  missing: boolean
  /** the chat's project name (or the chat's title for a chat with a folder of its own); null: nothing to link to */
  project: string | null
  chatFolder?: boolean
  /** the folder sync's first-link questions wait here, not on the card (sync stays paused until answered); `git`: the
   * folder is a git repository with a GitHub remote, so GitHub mode is offered first; `sending`: the answer given in the
   * panel (Send / Combine, or Use the team's files) while its sync runs (the buttons are off until it took the answer or
   * stopped) */
  linkAsk?: { kind: 'sync-first' | 'sync-both'; count?: number; bytes?: number; folder: string; name?: string; git: boolean; sending?: 'yes' | 'team' }
  sync?: TermSyncView
  github?: TermGitHubView
  running: RunningView[]
  /** opened from the app menu: every chat's programs */
  all: boolean
}

/** What the page's folder chip shows (bridge terminalChat.onChip): the folder's name only, never its path */
export interface FolderChip {
  /** null: no chip (nothing linked, nothing to link, nothing running) */
  name: string | null
  /** something needs the person: the folder is gone, sync is off with a reason, a first-link question waits */
  dot: boolean
  running: number
  /** the chat can link a folder (no chip for that alone: docs/decisions/20261212-folder-chip-when-needed.md) */
  canLink: boolean
  /** the chat's folder is a GitHub-mode folder here (true: the page shows the chip for it; absent: not GitHub) */
  github?: boolean
  /** this computer's Auto mode for the person signed in is 자동 (the composer's pill shows it) */
  auto: boolean
}

/** what the run card and the folder panel draw */
export interface TermState {
  /** the AI can run commands here (a helper program, not a store build) */
  available: boolean
  /** the chat the page shows ('' before any chat was opened) */
  chat: string
  /** the question on the card (one at a time) and how many more wait */
  ask: RunQuestion | null
  queued: number
  /** the folder panel, while it is open */
  panel: FolderPanelView | null
}

/** The plain sentence under "Always allow" (docs/decisions/20261201-terminal-always-allow.md): what a rule's commands
 * start with, without its `*` (the raw pattern is behind Details). `exact`: the rule has no `*`. */
export function ruleStart(pattern: string): { start: string; exact: boolean } {
  let p = pattern
  if (p.endsWith(':*')) p = p.slice(0, -2)
  else if (p.endsWith(' *')) p = p.slice(0, -2)
  return { start: p, exact: !pattern.includes('*') }
}

/** Scrollback of each tab in the dock (lines). */
export const TERM_SCROLLBACK = 5000
/** What the main process keeps of each tab's output (bytes of text): replay for a reloaded dock, reads for the AI. */
export const TERM_KEEP_CHARS = 256 * 1024
/** The AI chat a team page address shows (`/c/<id>`), else null. */
export function chatOfUrl(url: string): string | null {
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return null
  }
  const m = /^\/c\/([A-Za-z0-9_-]{1,100})(?:\/|$)/.exec(path)
  return m ? m[1] : null
}

/** The shell a new tab starts: macOS and Linux a login shell, Windows Windows PowerShell. `ai`: a tab the AI opens; on
 * Windows it starts with -NoProfile, so no profile can put a function or an alias in front of a cmdlet the rules read
 * (docs/decisions/20261203-terminal-rules-powershell.md); the person's own tabs keep their profile. */
export function shellCommand(platform: NodeJS.Platform, env: Record<string, string | undefined>, accountShell: string | null | undefined, o: { ai?: boolean } = {}): string[] {
  if (platform === 'win32') {
    const root = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows'
    return [`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, '-NoLogo', ...(o.ai ? ['-NoProfile'] : [])]
  }
  const ok = (s: string | null | undefined): s is string => typeof s === 'string' && s.startsWith('/') && !/[\0\n]/.test(s)
  const shell = ok(env.SHELL) ? env.SHELL : ok(accountShell) ? accountShell : platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
  return [shell, '-l']
}

/** Environment variables of the app that never go to the person's shell (prefixes and names). */
const DROP_PREFIX = ['MYCEL_', 'ELECTRON_', 'CHROME_', 'GOOGLE_API_', 'TEAMAX_']
const DROP_NAME = new Set(['NODE_OPTIONS', 'NODE_ENV', 'ORIGINAL_XDG_CURRENT_DESKTOP', 'GIO_LAUNCHED_DESKTOP_FILE', 'GIO_LAUNCHED_DESKTOP_FILE_PID'])

/** The shell's environment: the app's, without its own variables, with the terminal's. */
export function shellEnv(env: Record<string, string | undefined>, o: { platform: NodeJS.Platform; program: string; version: string }): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== 'string') continue
    const up = k.toUpperCase()
    if (DROP_NAME.has(up) || DROP_PREFIX.some((p) => up.startsWith(p))) continue
    out[k] = v
  }
  if (o.platform !== 'win32') {
    out.TERM = 'xterm-256color'
    out.COLORTERM = 'truecolor'
    // a Mac app started from the Dock has no language set: UTF-8, as Terminal.app does
    if (o.platform === 'darwin' && !out.LANG && !out.LC_ALL && !out.LC_CTYPE) out.LANG = 'en_US.UTF-8'
  }
  out.TERM_PROGRAM = o.program
  out.TERM_PROGRAM_VERSION = o.version
  return out
}

// ------------------------------------------------------------------ helper frames

/** One frame of the helper's protocol (desktop/native/term/main.go). */
export interface TermFrame {
  type: string
  data: Uint8Array
}

export function encodeFrame(type: 'd' | 'r' | 'c', data: Uint8Array = new Uint8Array(0)): Uint8Array {
  const b = new Uint8Array(5 + data.length)
  b[0] = type.charCodeAt(0)
  new DataView(b.buffer).setUint32(1, data.length)
  b.set(data, 5)
  return b
}

export function resizeFrame(cols: number, rows: number): Uint8Array {
  const p = new Uint8Array(4)
  const v = new DataView(p.buffer)
  v.setUint16(0, clampInt(cols, 2, 1000, 80))
  v.setUint16(2, clampInt(rows, 2, 1000, 24))
  return encodeFrame('r', p)
}

function clampInt(n: number, min: number, max: number, def: number): number {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def
}

/** Splits the helper's output into frames (chunks may cut a frame anywhere). */
export class FrameReader {
  private buf = new Uint8Array(0)
  push(chunk: Uint8Array): TermFrame[] {
    const joined = new Uint8Array(this.buf.length + chunk.length)
    joined.set(this.buf)
    joined.set(chunk, this.buf.length)
    const out: TermFrame[] = []
    let at = 0
    while (joined.length - at >= 5) {
      const n = new DataView(joined.buffer, joined.byteOffset + at + 1, 4).getUint32(0)
      if (joined.length - at - 5 < n) break
      out.push({ type: String.fromCharCode(joined[at]), data: joined.slice(at + 5, at + 5 + n) })
      at += 5 + n
    }
    this.buf = joined.slice(at)
    return out
  }
}

/** Keeps the end of a tab's output, at most `max` characters. */
export class TailText {
  private parts: string[] = []
  private size = 0
  /** characters dropped from the start so far: `end` and `since` count from the first character ever pushed */
  private dropped = 0
  constructor(private max = TERM_KEEP_CHARS) {}
  push(s: string) {
    if (!s) return
    this.parts.push(s)
    this.size += s.length
    while (this.size > this.max) {
      const over = this.size - this.max
      const first = this.parts[0]
      if (first.length <= over) {
        this.parts.shift()
        this.size -= first.length
        this.dropped += first.length
      } else {
        this.parts[0] = first.slice(over)
        this.size -= over
        this.dropped += over
      }
    }
  }
  text(): string {
    return this.parts.join('')
  }
  /** where the text ends now, counted from the first character ever pushed */
  end(): number {
    return this.dropped + this.size
  }
  /** what was pushed after `at` (an `end()` from before), as far as it is still kept */
  since(at: number): string {
    return this.text().slice(Math.max(0, at - this.dropped))
  }
}

/** A short form of a folder for the dock: the home folder as ~. */
export function shortFolder(folder: string, home: string): string {
  // a Windows home (C:\Users\x) is compared without letter case: a path may come back as c:\users\x\…
  const fold = /^[A-Za-z]:[\\/]/.test(home) ? (p: string) => p.toLowerCase() : (p: string) => p
  const f = fold(folder)
  const h = fold(home)
  if (home && (f === h || f.startsWith(h + '/') || f.startsWith(h + '\\'))) return '~' + folder.slice(home.length)
  return folder
}

/** The folder panel's sentence for a folder in the way (TermSyncView.overlap): "another chat … unlink it in that chat"
 * only when that chat is known (overlapChat); a project's folder, another team's or one not found again gets the
 * neutral "another chat or project" (review of #1547) */
export function overlapSentence(v: Pick<TermSyncView, 'overlapChat'>): 'sync.offOverlap' | 'sync.offOverlapOther' {
  return v.overlapChat ? 'sync.offOverlap' : 'sync.offOverlapOther'
}

// ------------------------------------------------------------------ the AI's run question (client review D1, D2)

/** The bar's Run and Don't run stay off this long after its line changes: a double-click, or a second click meant for
 * the question before, cannot answer a line the person has not read (the browser permission prompt pattern). */
export const TERM_ASK_LOCK_MS = 700
/** The main process takes no answer for a question that has been the bar's for less than this (the dock's own lock is
 * longer, so a real click never meets it). */
export const TERM_ASK_MIN_SHOWN_MS = 500

/** Is an answer from the bar for the question it showed? `head`: the question on the bar now (the first); `id` and
 * `shown`: the question and the exact line the bar showed when the person clicked. */
export function askAnswerable(head: { id: string; command: string; shownAt?: number } | undefined, id: string, shown: unknown, now: number): boolean {
  if (!head || head.id !== id || typeof shown !== 'string' || shown !== head.command) return false
  return head.shownAt !== undefined && now - head.shownAt >= TERM_ASK_MIN_SHOWN_MS
}

/** The line typed into a new AI tab before the approved one: history expansion off, so `!` and `^` in the approved line
 * run as shown (zsh and bash have it on in an interactive shell; zsh's hist_verify would even put an expanded line back
 * unrun). A leading space keeps it out of the history where the shell is set to. Null: a shell without `!` history. */
export function historyOffLine(shell: string): string | null {
  const name = (shell.split(/[\\/]/).pop() || shell).replace(/\.exe$/i, '').toLowerCase()
  if (name === 'zsh') return ' builtin setopt no_bang_hist'
  if (name === 'bash') return ' builtin set +H'
  if (name === 'tcsh' || name === 'csh') return ' unset histchars'
  return null
}

/** Did the shell show the typed line back (it echoes what it reads)? Compared as plain text, spaces ignored, on the
 * first 40 characters (a long line wraps and a line editor redraws it). */
export function echoedLine(output: string, command: string): boolean {
  const flat = (s: string) => s.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u001f\u007f\s]/g, '')
  const want = flat(command).slice(0, 40)
  return !!want && flat(output).includes(want)
}

/** A list of files for a line ("The team changed {files} since your last run."): each path whole and in the language's
 * quotes (`quote`: the string 'sync.fileName' filled in), as the language lists things, "N more" past `max`. Joined
 * with plain commas, "Chat attachments/clip.mov, hero.mov" read as two files in one folder (Linux app QA of 0.40.0,
 * LOW 2). */
export function fileListText(paths: string[], locale: string, quote: (name: string) => string, more: (n: number) => string, max = 5): string {
  const items = paths.slice(0, max).map((p) => quote(p))
  if (paths.length > max) items.push(more(paths.length - max))
  try {
    return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(items)
  } catch {
    return items.join(', ')
  }
}

// ------------------------------------------------------------------ the run card's own words (plan review B1, B7)

/** The words of a line, quotes taken off. Rough on purpose: the rules (terminal-rules.ts) decide what runs; this only
 * names what a line does. */
function lineWords(command: string): string[] {
  return command.split(/\s+|[;|&()]+/).map((w) => w.replace(/^['"]|['"]$/g, '')).filter(Boolean)
}
const homeWord = (w: string, home: string) => ['~', '~/', '$HOME', '${HOME}', '$HOME/', '%USERPROFILE%', '$env:USERPROFILE', home, `${home}/`, `${home}\\`].includes(w)
/** programs that walk a folder and everything under it */
const WALKERS = new Set(['find', 'du', 'tree', 'rg', 'fd', 'locate', 'mdfind', 'get-childitem', 'gci', 'dir'])
/** programs that walk only with a recursive flag */
const WALK_WITH_R = new Set(['grep', 'egrep', 'ls', 'cp', 'rsync', 'chmod', 'chown', 'select-string', 'sls'])
const recursiveFlag = (x: string) => /^-[a-zA-Z]*[rR]/.test(x) || x === '--recursive' || /^-recurse$/i.test(x)

/** a `cd` (pushd, chdir, Set-Location, sl, Push-Location) */
const CD = /^(?:cd|pushd|chdir|set-location|sl|push-location)$/i

/** Does the line look through the whole home folder (`find ~`, `du -sh ~`, `grep -r x ~`, `ls -R ~`, `tree ~`, or a walk
 * with no folder named that starts in the home folder)? Never run with no click and always said on the card (B7).
 * A `cd` earlier in the line moves where a walk with no folder starts (`cd ~/x/envdir && grep -r SECRET .` looks
 * through envdir, desktop walk 12-10); a `cd` it cannot follow (a variable, `-`, a glob) counts as the home folder.
 * `folder`: the folder the line starts in (a `cd ..` is followed from it). */
export function homeWalk(command: string, o: { home: string; folderIsHome: boolean; folder?: string }): boolean {
  let here = workFolder(command, o)
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const w = lineWords(part.trim())
    const prog = (w[0] ?? '').replace(/^.*[\\/]/, '').toLowerCase()
    if (!prog) continue
    if (CD.test(prog)) { here = cdOnce(w.slice(1), here, o); continue }
    const flags = w.slice(1).filter((x) => x.startsWith('-'))
    if (!WALKERS.has(prog) && !(WALK_WITH_R.has(prog) && flags.some(recursiveFlag))) continue
    const args = w.slice(1).filter((x) => !x.startsWith('-'))
    if (args.some((x) => homeWord(x, o.home))) return true
    // a walk with no folder named (or `.`) that starts in the home folder (or above it)
    if (here.atHome && (args.length === 0 || args.some((x) => x === '.' || x === './'))) return true
  }
  return false
}

type Here = { path: string | null; atHome: boolean }
const slash = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '') || '/'
/** `base` joined with `rel`, `.` and `..` read (no node:path: the run card's page loads this file too) */
const joinPath = (base: string, rel: string) => {
  const out: string[] = []
  for (const seg of `${base}/${rel}`.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') out.pop()
    else out.push(seg)
  }
  const drive = /^[A-Za-z]:$/.test(out[0] ?? '')
  return drive ? out.join('/') : '/' + out.join('/')
}
const homeOrAboveP = (p: string, home: string) => { const a = slash(p), h = slash(home); return a === h || h.startsWith(a === '/' ? '/' : a + '/') }
const workFolder = (_command: string, o: { home: string; folderIsHome: boolean; folder?: string }): Here => ({ path: o.folder ?? (o.folderIsHome ? o.home : null), atHome: o.folderIsHome })

/** where one `cd` goes from `here` (null path: not known) */
function cdOnce(args: string[], here: Here, o: { home: string }): Here {
  const a = args.filter((x) => !/^-(?:L|P|e|@|LiteralPath|Path)$/i.test(x))
  if (a.length !== 1) return { path: null, atHome: true }
  const t = a[0]!
  if (t === '-' || /[$`*?%]/.test(t) || /^~[^/\\]/.test(t)) return { path: null, atHome: true }
  if (homeWord(t, o.home)) return { path: o.home, atHome: true }
  const abs = t.startsWith('~/') || t.startsWith('~\\') ? joinPath(slash(o.home), t.slice(2).replace(/\\/g, '/'))
    : /^(?:\/|[A-Za-z]:[\\/])/.test(t) ? joinPath('', t.replace(/\\/g, '/'))
    : here.path !== null ? joinPath(slash(here.path), t.replace(/\\/g, '/'))
    : null
  if (abs === null) return { path: null, atHome: true }
  return { path: abs, atHome: homeOrAboveP(abs, o.home) }
}

/** The folder a line's work happens in, for the run card's "In the … folder": after the `cd`s it starts with
 * (`cd ~/x/envdir && cat .env` reads in envdir, desktop walk 12-10), each followed by `&&`, `;` or a new line. `folder`
 * when it moves nowhere, or when what comes after a `cd` runs only if it failed or in a pipe of its own (`cd x || ls`,
 * `cd x | ls`); null when a `cd` cannot be followed (`cd "$X"`, `cd -`, a glob): the card says it does not know. */
export function lineFolder(command: string, folder: string, home: string): string | null {
  let here: Here = { path: folder, atHome: false }
  const re = /&&|\|\||\||;|\n/g
  let from = 0
  for (;;) {
    const m = re.exec(command)
    const part = command.slice(from, m ? m.index : command.length)
    const w = lineWords(part.trim())
    const prog = (w[0] ?? '').replace(/^.*[\\/]/, '').toLowerCase()
    if (prog) {
      if (!CD.test(prog)) break
      // what runs after it does not run where the cd went: the start folder
      if (m && (m[0] === '||' || m[0] === '|')) return folder
      here = cdOnce(w.slice(1), here, { home })
      if (here.path === null) return null
    }
    if (!m) break
    from = m.index + m[0].length
  }
  return here.path ?? folder
}

/** The app's own words for a line: what kind of work it is (the step words' SHELL_KIND_WORDS), or a walk through the
 * whole home folder. Never the AI's description (B1). */
export function runWords(command: string, o: { home: string; folderIsHome: boolean; folder?: string }): ShellKind | 'homeWalk' {
  return homeWalk(command, o) ? 'homeWalk' : shellKind(command)
}

/** Does the line keep running after the answer (a dev server, a watcher, a log tail, a trailing `&`)? Only then does the
 * card say it keeps running. */
export function longRunning(command: string): boolean {
  const c = command.trim()
  if (/(^|[^&])&\s*$/.test(c)) return true
  return /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|watch|preview)\b|\b(?:tail|Get-Content)\b[^|;&]*\s(?:-f|-F|--follow|-Wait)\b|^\s*watch\s|\bnodemon\b|\bvite(?:\s|$)|\bnext\s+dev\b|\bhttp\.server\b|\bhttp-server\b|\bjupyter\s+(?:lab|notebook)\b|\brails\s+s(?:erver)?\b|\bmanage\.py\s+runserver\b|\bflask\s+run\b|\buvicorn\b|\bdocker[- ]compose\s+up\b(?![^|;&]*\s(?:-d|--detach)\b)/.test(c)
}

/** Does a run wait for keyboard input nobody can give (its last line ends in a prompt: a password, a yes/no, "press
 * any key", a question), with no output for a moment? (plan review B5) */
export function waitingForInput(lastLines: string[], idleMs: number): boolean {
  if (idleMs < 1500) return false
  const t = ([...lastLines].reverse().find((l) => l.trim()) ?? '').trim()
  if (!t || t.length > 200) return false
  return /(?:password|passphrase|passcode|\uC554\uD638|\uBE44\uBC00\uBC88\uD638|パスワード|密码|contraseña|kata sandi)[^:：]{0,40}[:：]\s*$/i.test(t)
    || /[[(](?:y\/n|yes\/no)[\])]\s*[?:]?\s*$/i.test(t)
    || /press (?:any key|enter|return)/i.test(t)
    || /\?\s*(?:›|>|\(.*\))?\s*$/.test(t)
    // a question tool's prompt ("? Project name ›")
    || /^\?\s.+[›>]\s*$/.test(t)
}

/** The output of a run for its step (plan review B8): the text after the typed line, our own setup lines (history off,
 * the seal) out, at most `max` characters from the end, plain text (terminal escapes out). */
export function runOutputText(text: string, o: { max: number; drop?: readonly string[] }): string {
  let s = text.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\u001b[@-Z\\-_]/g, '').replace(/\r\n?/g, '\n')
  // a carriage return redraw (a progress bar) keeps its last state; other control characters go
  s = s.split('\n').map((l) => l.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')).filter((l) => !(o.drop ?? []).some((d) => d && l.includes(d))).join('\n')
  return s.length > o.max ? s.slice(s.length - o.max) : s
}

/** OSC 133;A, "a prompt starts here": the AI tab's wrapped zsh and bash put it at the start of their prompt
 * (terminal-ai-shell.ts), so a run's output ends exactly there */
const PROMPT_START = /\u001b\]133;A(?:;[^\u0007\u001b]*)?(?:\u0007|\u001b\\)/
const SGR = '(?:\\u001b\\[[0-9;]*m)*'
/** zsh's PROMPT_SP before each prompt: its end-of-line mark (by default `%` or `#` in standout; or none), then spaces up
 * to the right edge, then `\r \r` (`\r\r` with no line editor) */
const zshPromptSp = (cols: number) => new RegExp(`${SGR}(?:\\u001b\\[7m[%#]\\u001b\\[27m)?${SGR} {${Math.max(1, cols - 3)},}\\r ?\\r`)
/** a line shaped like a shell prompt: zsh `… %`/`#`, bash `… $`/`#`, PowerShell `PS …>`, common themes' arrows */
const PROMPT_SHAPE = /^(?:PS [^\n]*>|[^\n]{0,160}[%#$>❯➜»λ])\s*$/

/** The prompt a tab showed last in `raw` (its output up to a typed line), as plain text: its last line. */
export function promptBefore(raw: string): string {
  const s = runOutputText(raw.slice(-4000), { max: 4000 })
  return (s.split('\n').pop() ?? '').trimEnd()
}

/** The output of one run for its step (main/terminal.ts runOutput): `raw` is what the tab printed since the line was
 * typed, cut where the run ended, so the shell's next prompt and zsh's end-of-line mark never show in the step or go on
 * to the page (Mac QA of #1200: a `%` line and `potenlab@192 … %` after an `ls -la`). The end is the prompt-start mark of
 * the AI tab's own shells; else zsh's PROMPT_SP; else a last line that is the prompt shown before the line (`prompt`),
 * or, once the run is idle, a line shaped like one. Plain text, at most `max` characters from the end. */
export function runStepText(raw: string, o: { max: number; cols: number; prompt?: string; idle: boolean; drop?: readonly string[] }): string {
  let s = raw
  let ended = false
  const at = (m: RegExpExecArray | null) => { if (m) { s = s.slice(0, m.index); ended = true } }
  at(PROMPT_START.exec(s))
  at(zshPromptSp(o.cols).exec(s))
  // (zsh ends the typed line with `\r\r\n`: one line end)
  let text = runOutputText(s.replace(/\r+\n/g, '\n'), { max: Math.max(o.max * 2, o.max + 4000), ...(o.drop ? { drop: o.drop } : {}) })
  if (!ended) {
    const lines = text.split('\n')
    while (lines.length > 1 && !lines[lines.length - 1]!.trim()) lines.pop()
    const last = (lines[lines.length - 1] ?? '').trimEnd()
    const prompt = (o.prompt ?? '').trim()
    // (a prompt of one or two characters, `$ `, counts only once the run is idle: output can end with it)
    if (prompt && (prompt.length > 2 || o.idle) && last.endsWith(prompt)) {
      const rest = last.slice(0, last.length - prompt.length)
      // bash and PowerShell print the prompt right after output with no last newline: that output stays
      if (rest.trim()) lines[lines.length - 1] = rest
      else lines.pop()
    } else if (o.idle && last.length <= 200 && PROMPT_SHAPE.test(last)) lines.pop()
    text = lines.join('\n')
  }
  text = text.replace(/[ \t]+$/gm, '').replace(/\n+$/, '')
  return text.length > o.max ? text.slice(text.length - o.max) : text
}
