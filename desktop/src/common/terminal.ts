// The terminal dock (docs/decisions/20261130-desktop-terminal.md): the pure parts, unit-tested in
// tests/unit/e-terminal.test.ts. The main process side is main/terminal.ts, the dock's page ui/terminal.ts, the pty
// helper desktop/native/term (mycel-term).

/** who opened a tab */
export type TermOwner = 'person' | 'ai'

/** a tab as the dock shows it */
export interface TermTabView {
  id: string
  title: string
  by: TermOwner
  /** the person typed in it (the AI may not stop it then) */
  typed: boolean
  /** the shell ended with this code; null while it runs */
  exited: number | null
  /** the AI's run went without a question: the person's rule that covered it, or 'read-only' (the tab's tag) */
  rule?: string
}

/** where the terminal pane is: under the team page, on its right, or in a window of its own */
export type TermPlace = 'bottom' | 'right' | 'window'
export const TERM_PLACES: readonly TermPlace[] = ['bottom', 'right', 'window']
export const asTermPlace = (v: unknown): TermPlace | null => (TERM_PLACES.includes(v as TermPlace) ? (v as TermPlace) : null)

/** The pane's folder sync line (main/terminal.ts syncView). Never git words. */
export interface TermSyncView {
  /** synced; offline (the team server could not be reached); off (see `off`); waiting (linked at the next run) */
  state: 'synced' | 'offline' | 'off' | 'waiting'
  off?: 'busy' | 'bad_path' | 'read_only' | 'old_server' | 'git_missing' | 'github_mode' | 'repo_gone' | 'left_out' | 'no_project' | 'guest' | 'no_access' | 'bad_subfolder' | 'repo_full' | 'storage_full' | 'too_many_roots' | 'nested_root' | 'too_many_files' | 'not_now' | 'not_linked' | 'refused' | 'missing' | 'cloud_check' | 'too_large' | 'other' | 'cloud' | 'overlap'
  /** the team server's own plain sentence for an off state (a person removed: "You're no longer a member of …") */
  message?: string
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

/** what the dock draws */
export interface TermState {
  /** the dock is open */
  open: boolean
  place: TermPlace
  /** the terminal can run here (a helper program, not a store build) */
  available: boolean
  /** the chat whose tabs are shown ('' before any chat was opened) */
  chat: string
  /** the folder new tabs of this chat open in (shown shortened) */
  folder: string
  /** the chat's project (its name; null: a chat without a project, or not known yet): new tabs open in the folder linked
   * to the project on this computer, else in the home folder */
  project: string | null
  /** the chat has no project and links a folder of its own (`project` is then its title) */
  chatFolder?: boolean
  /** a folder is linked to the chat's project on this computer */
  chosen: boolean
  tabs: TermTabView[]
  active: string | null
  /** every live tab, of every chat (the dock keeps their screens) */
  known: string[]
  /** the AI asks to run this line in a new tab (the first question; one at a time). `otherChat`: for a chat that is not
   * the one shown */
  ask: {
    id: string
    /** run a line; copy files into the folder (in: `command` lists the names) or out to the team (out: the paths); the
     * folder sync's questions (sync-first: send the folder's files the first time; sync-both: the folder and the team
     * both hold files; sync-deletes: a large delete; docs/decisions/20261202-folder-sync.md) */
    kind: 'run' | 'in' | 'out' | 'sync-first' | 'sync-both' | 'sync-deletes' | 'sync-github'
    /** sync-github (GitHub mode, docs/decisions/20261205-folder-sync-github.md): pick a repository, connect GitHub first,
     * or let the app see a repository; `repos`: "owner/name" of each to pick from; `replace`: Trina's sync keeps the
     * project now and stops for everyone; error: a step failed (`said`: the server's sentence, else the app's own),
     * Run tries again; reset: an admin confirms "Switch back to normal sync" */
    github?: 'pick' | 'connect' | 'empty' | 'error' | 'reset'
    said?: string
    replace?: boolean
    repos?: string[]
    /** the received-code line is about new commits in a GitHub-mode folder */
    pulledGit?: boolean
    /** a sync question's numbers and names: how many files, how many bytes, the team folder, the folder's own name */
    sync?: { count?: number; bytes?: number; folder: string; name?: string }
    /** the received-code line (decision 12 of the folder sync): code from the team changed since the person's last run
     * (these files; '*': the whole folder). Shown on every Run question while it is so; no Always then */
    pulled?: string[]
    /** with `pulled`: what the run would have been without it (allow: no click; offer: asked with Always allow; ask:
     * asked with no Always anyway). Only `offer` says Always allow can't be used this time */
    pulledWas?: 'allow' | 'offer' | 'ask'
    /** the call is for this shared chat (its name): the bar says so */
    shared?: string
    command: string
    /** the folder, shortened (~/work/Site), and its last name (Site) */
    folder: string
    name: string
    otherChat: boolean
    /** the rules "Always allow" adds, exactly as the bar shows them (none: no Always button) */
    offer: string[]
    /** why there is no Always button: the platform or shell, a form that is asked every time, a path or flag outside
     * the folder, too many parts, or the team's switch is off */
    why?: 'platform' | 'form' | 'never' | 'outside' | 'too many' | 'unshowable' | 'off' | 'person' | 'pulled' | 'github'
  } | null
  /** the folder sync of the shown chat's folder (absent: not synced; docs/decisions/20261202-folder-sync.md) */
  sync?: TermSyncView
  /** the shown chat's folder uses a GitHub repository (absent: not here) */
  github?: TermGitHubView
  /** the signed-in person's rules on this computer (the pane's Allowed commands) */
  rules: { id: string; pattern: string; folder: string; name: string }[]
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
/** The pane's height under the page and its width on the right: limits and defaults (px); the team page keeps `keep` px. */
export const TERM_HEIGHT = { min: 120, default: 280, keep: 160 }
export const TERM_WIDTH = { min: 280, default: 520, keep: 360 }

function within(saved: number | null | undefined, room: number, l: { min: number; default: number; keep: number }): number {
  const max = Math.max(l.min, room - l.keep)
  const v = typeof saved === 'number' && Number.isFinite(saved) ? saved : l.default
  return Math.round(Math.min(max, Math.max(l.min, v)))
}
/** The pane's height under the page in a column of `contentHeight`: the saved one within its limits. */
export const termHeight = (saved: number | null | undefined, contentHeight: number) => within(saved, contentHeight, TERM_HEIGHT)
/** The pane's width on the right of the page, with `room` px for the page and the pane together. */
export const termWidth = (saved: number | null | undefined, room: number) => within(saved, room, TERM_WIDTH)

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
      } else {
        this.parts[0] = first.slice(over)
        this.size -= over
      }
    }
  }
  text(): string {
    return this.parts.join('')
  }
}

/** A short form of a folder for the dock: the home folder as ~. */
export function shortFolder(folder: string, home: string): string {
  if (home && (folder === home || folder.startsWith(home + '/') || folder.startsWith(home + '\\'))) return '~' + folder.slice(home.length)
  return folder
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
