// Folder sync, GitHub mode on the computer (docs/decisions/20261205-folder-sync-github.md; plan
// docs/AGENTS/plan/20261205-1010-folder-sync-github.md). A project folder whose project uses a GitHub repository: Trina's
// sync never sends or receives it (main/sync/engine.ts is not called for it); the AI uses git in the terminal under the
// person's rules (main/terminal.ts).
//
// Decision 12 in GitHub mode (received code): the app reads the folder's resolved commit id from its `.git` files (HEAD,
// the loose ref, packed-refs). No git program runs for it: git reads the repository's config, which may name programs.
// Reading HEAD alone cannot see a pull (it stays `ref: refs/heads/main`), so the id it points at is what is compared.
// Any change of that id since the app last saw it (or of a submodule's, under .git/modules), and the first sight of a
// clone, set the folder's flag: the same received-code flag as the folder sync's, one per folder by its real path in
// main/sync/flags.ts (kept on disk), so a run from any chat that reaches the folder is asked and the one clear rule holds. So does every AI run whose line brings commits or their files in
// (common/github-mode.ts movesCode), even when the commit does not move (`checkout x -- path`, `stash pop`, `apply`);
// main/terminal.ts calls flagNow. A repository this cannot read ('unknown': reftable, an odd layout) is flagged at every
// look. The one exception is a commit made by an app run whose line only adds and commits (commitOnly): when that run's
// tab is back at its prompt, a new loose commit whose one parent is the id before the run, and that HEAD's reflog
// records as a `commit` made during the run, is the folder's own. While the flag is set the next run a rule would allow
// is asked, with no Always on any question; the flag clears only when the person clicks Run on such a run in the
// folder (main/terminal.ts, FlagStore.clear: never while the folder sync holds files for it).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { FlagStore } from './flags'

/** The folder's commit as read from its files: a commit id; 'unborn' (a repository with no commit yet); 'none' (no
 * repository); 'unknown' (a repository this cannot read: a link on the way, an odd layout, reftable refs, a file too
 * large). 'unknown' is never compared: it is flagged at every look. */
export type GitHead = string | 'unborn' | 'none' | 'unknown'

const ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/
const REF = /^refs\/[A-Za-z0-9._/-]{1,200}$/
const MAX_SMALL = 64 * 1024
const MAX_PACKED = 16 * 1024 * 1024

/** a regular file (never through a link), at most `max` bytes, or null */
function readSmall(file: string, max = MAX_SMALL): string | null {
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile() || st.size > max) return null
    return fs.readFileSync(file, 'utf8')
  } catch { return null }
}

/** The git dir and the common dir (refs, objects) of the folder's repository, or 'none' / 'unknown'. */
export function gitDirs(folder: string): { dir: string; common: string } | 'none' | 'unknown' {
  const dot = path.join(folder, '.git')
  let st: fs.Stats
  try { st = fs.lstatSync(dot) } catch { return 'none' }
  let dir: string
  if (st.isDirectory()) dir = dot
  else if (st.isFile()) {
    // a worktree or a submodule: `gitdir: <path>`
    const text = readSmall(dot)
    const m = text?.match(/^gitdir: (.+?)\r?\n?$/)
    if (!m) return 'unknown'
    dir = path.resolve(folder, m[1]!)
  } else return 'unknown'
  let common = dir
  const c = readSmall(path.join(dir, 'commondir'))
  if (c !== null) common = path.resolve(dir, c.trim())
  try { if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(common).isDirectory()) return 'unknown' } catch { return 'unknown' }
  return { dir, common }
}

/** The repository keeps its refs in a reftable (git 2.45+: `extensions.refStorage = reftable`, a reftable/ folder, and
 * a HEAD of `ref: refs/heads/.invalid` for older readers): this reader cannot follow it. */
function reftable(d: { dir: string; common: string }): boolean {
  const config = readSmall(path.join(d.common, 'config')) ?? ''
  if (/^\s*refstorage\s*=/im.test(config)) return true
  try { if (fs.lstatSync(path.join(d.common, 'reftable'))) return true } catch {}
  return false
}

/** What a git dir's HEAD resolves to (see GitHead). */
function headIn(d: { dir: string; common: string }): GitHead {
  if (reftable(d)) return 'unknown'
  const head = readSmall(path.join(d.dir, 'HEAD'))?.trim()
  if (!head) return 'unknown'
  if (ID.test(head)) return head
  const m = head.match(/^ref: (.+)$/)
  // a name part that starts with a dot is never a ref git makes (`refs/heads/.invalid` is reftable's HEAD)
  if (!m || !REF.test(m[1]!) || m[1]!.split('/').some((s) => s === '' || s.startsWith('.'))) return 'unknown'
  const ref = m[1]!
  for (const base of [d.dir, d.common]) {
    const t = readSmall(path.join(base, ...ref.split('/')))?.trim()
    if (t !== undefined) return t && ID.test(t) ? t : 'unknown'
  }
  const packed = readSmall(path.join(d.common, 'packed-refs'), MAX_PACKED)
  if (packed !== null) {
    for (const line of packed.split('\n')) {
      const p = line.trim().split(' ')
      if (p.length === 2 && p[1] === ref) return ID.test(p[0]!) ? p[0]! : 'unknown'
    }
  }
  return 'unborn'
}

/** What the folder's HEAD resolves to now (see GitHead). */
export function readGitHead(folder: string): GitHead {
  const d = gitDirs(folder)
  return d === 'none' || d === 'unknown' ? d : headIn(d)
}

/**
 * The commits of the folder's submodules, as one string (.git/modules/<name>/HEAD and nested modules/, each resolved
 * like HEAD): '' with none, 'unknown' when one cannot be read or there are too many to look at. A `submodule update`
 * moves these and not the folder's own HEAD.
 */
export function readModuleHeads(folder: string): string {
  const d = gitDirs(folder)
  if (d === 'none' || d === 'unknown') return ''
  const out: string[] = []
  let seen = 0
  const walk = (dir: string, name: string, depth: number): boolean => {
    let names: string[]
    try { if (!fs.lstatSync(dir).isDirectory()) return true; names = fs.readdirSync(dir).sort() } catch { return true }
    for (const n of names) {
      if (++seen > 200 || depth > 4) return false
      const sub = path.join(dir, n)
      let st: fs.Stats
      try { st = fs.lstatSync(sub) } catch { continue }
      if (!st.isDirectory()) continue
      if (fs.existsSync(path.join(sub, 'HEAD'))) {
        const h = headIn({ dir: sub, common: sub })
        if (h === 'unknown') return false
        out.push(`${name}${n}=${h}`)
        if (!walk(path.join(sub, 'modules'), `${name}${n}/`, depth + 1)) return false
      } else if (!walk(sub, `${name}${n}/`, depth + 1)) return false
    }
    return true
  }
  if (!walk(path.join(d.common, 'modules'), '', 0)) return 'unknown'
  return out.join('\n')
}

/** The last entry of the folder's HEAD reflog (logs/HEAD in its git dir): from, to, when (epoch ms) and its message. */
export function lastHeadLog(folder: string): { from: string; to: string; at: number; message: string } | null {
  const d = gitDirs(folder)
  if (d === 'none' || d === 'unknown') return null
  try {
    const file = path.join(d.dir, 'logs', 'HEAD')
    const st = fs.lstatSync(file)
    if (!st.isFile()) return null
    // only the end is read (a long-lived repository's log grows)
    const len = Math.min(st.size, MAX_SMALL)
    const buf = Buffer.alloc(len)
    const fd = fs.openSync(file, 'r')
    try { fs.readSync(fd, buf, 0, len, st.size - len) } finally { fs.closeSync(fd) }
    const line = buf.toString('utf8').split('\n').filter(Boolean).pop() ?? ''
    const m = line.match(/^([0-9a-f]{40}(?:[0-9a-f]{24})?) ([0-9a-f]{40}(?:[0-9a-f]{24})?) .*> (\d+) [+-]\d{4}\t(.*)$/)
    return m ? { from: m[1]!, to: m[2]!, at: Number(m[3]) * 1000, message: m[4]! } : null
  } catch { return null }
}

/** The parents of a loose commit object (null: not a loose commit this can read; packed objects are not read). */
export function looseCommitParents(folder: string, id: string): string[] | null {
  const d = gitDirs(folder)
  if (d === 'none' || d === 'unknown' || !ID.test(id)) return null
  try {
    const file = path.join(d.common, 'objects', id.slice(0, 2), id.slice(2))
    const st = fs.lstatSync(file)
    if (!st.isFile() || st.size > 4 * 1024 * 1024) return null
    const raw = zlib.inflateSync(fs.readFileSync(file), { maxOutputLength: 16 * 1024 * 1024 })
    const nul = raw.indexOf(0)
    if (nul < 0 || !raw.subarray(0, nul).toString('latin1').startsWith('commit ')) return null
    // the object's own id must be the one asked for (a file put there under another name proves nothing)
    if (crypto.createHash(id.length === 40 ? 'sha1' : 'sha256').update(raw).digest('hex') !== id) return null
    const parents: string[] = []
    for (const line of raw.subarray(nul + 1).toString('utf8').split('\n')) {
      if (line === '') break
      const p = line.match(/^parent ([0-9a-f]{40}(?:[0-9a-f]{24})?)$/)
      if (p) parents.push(p[1]!)
    }
    return parents
  } catch { return null }
}

/** Nothing in the folder but what a system leaves (.DS_Store, Thumbs.db, desktop.ini): the clone line is shown. */
export function folderEmpty(folder: string): boolean {
  try { return fs.readdirSync(folder).every((n) => n === '.DS_Store' || n === 'Thumbs.db' || n === 'desktop.ini') } catch { return false }
}

/** What the team server says about the project's repository (GET /api/sync/mode). */
export interface GitHubInfo {
  /** which setting this is (the server's setAt, or "owner/name" from an older server): another one starts again */
  id: string
  /** "owner/name": only for the person who set it and for admins (others: null, they ask `linker`) */
  repo: string | null
  /** the person set GitHub mode */
  mine: boolean
  /** the name of the person who set it (null: unknown or their account is gone) */
  linker: string | null
  /** the server said the repository is no longer reachable (SyncMode.gone) */
  gone?: true
  /** the server said the linker's GitHub sign-in stopped working (SyncMode.signedOut) */
  signedOut?: true
  /** the server said this person may switch the folder back to normal sync (SyncMode.canReset) */
  canReset?: true
}

export interface GitHubFolderState extends GitHubInfo {
  v: 1
  /** the folder on this computer (its real path) */
  root: string
  /** the folder's commit when the app last looked (undefined: never looked) */
  head?: GitHead
  /** its submodules' commits then (readModuleHeads) */
  mods?: string
  /** received code: the folder's flag is set (FlagStore, by real path); read from the flag store, never kept here */
  flag: boolean
  /** an app run whose line only adds and commits: the commit before it and when it started (ownRunDone) */
  own?: GitHead
  ownAt?: number
}

/** One person's GitHub-mode folders on this computer (`dir`: <user data>/folder-sync/github), one file each, written
 * whole (temp file, rename, mode 0600). Never in the folder. The received-code flag is the folder sync's (`flags`, by
 * real path; the app passes SyncStore.flags): set here, cleared only by main/terminal.ts's clear rule. */
export class GitHubFolders {
  readonly flags: FlagStore
  constructor(readonly dir: string, flags?: FlagStore) {
    this.flags = flags ?? new FlagStore(path.join(dir, 'flags.json'))
  }

  /** keyed by the folder's real path (a link to the folder is the same folder, as the folder sync keys it) */
  private real(root: string) {
    try { return fs.realpathSync.native(root) } catch { return root }
  }

  private file(key: string, root: string) {
    return path.join(this.dir, `${crypto.createHash('sha256').update(`${key}\n${this.real(root)}`).digest('hex').slice(0, 32)}.json`)
  }

  read(key: string, root: string): GitHubFolderState | null {
    try {
      const v = JSON.parse(fs.readFileSync(this.file(key, root), 'utf8')) as GitHubFolderState
      return v && v.v === 1 && v.root === this.real(root) && typeof v.id === 'string' ? { ...v, flag: this.flags.get(v.root) !== null } : null
    } catch { return null }
  }

  /** The project no longer uses GitHub (an admin reset it): this computer forgets the folder's GitHub state. */
  forget(key: string, root: string) {
    try { fs.unlinkSync(this.file(key, root)) } catch {}
  }

  /** A run that brings commits or their files in (common/github-mode.ts movesCode): received code, whatever HEAD says. */
  flagNow(key: string, root: string) {
    const s = this.read(key, root)
    if (s) this.flags.set(s.root, ['*'])
  }

  write(key: string, s: GitHubFolderState) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const f = this.file(key, s.root)
    const tmp = `${f}.${process.pid}.tmp`
    // the flag lives in the flag store (set there first, so it is on disk before anything else)
    if (s.flag && !this.flags.get(s.root)) this.flags.set(s.root, ['*'])
    const { flag: _flag, ...kept } = s
    fs.writeFileSync(tmp, JSON.stringify(kept), { mode: 0o600 })
    fs.renameSync(tmp, f)
  }

  /**
   * The project uses a repository (`info`): record it, look at the folder's commit, and set the flag on a change (see
   * the header). Another setting than the one this computer knew starts again (its commits are someone else's: flag).
   */
  observe(key: string, root: string, info: GitHubInfo): GitHubFolderState {
    root = this.real(root)
    const had = this.read(key, root)
    const now = readGitHead(root)
    const mods = readModuleHeads(root)
    // (another setting starts again, but a flag already set stays: only the person's click clears it)
    const s: GitHubFolderState = had && had.id === info.id ? { ...had, ...info } : { v: 1, root, ...info, flag: had?.flag ?? this.flags.get(root) !== null }
    // the server's word on a gone repository is today's, never kept from an earlier answer
    if (!info.gone) delete s.gone
    if (!info.signedOut) delete s.signedOut
    if (!info.canReset) delete s.canReset
    if (now === 'unknown' || mods === 'unknown') {
      // a repository this cannot read is received code at every look (never compared with the last one)
      s.flag = true
    } else if (s.head === undefined) {
      // the first look: a folder that already holds commits holds code this computer did not write here
      if (now !== 'none' && now !== 'unborn') s.flag = true
    } else if (now !== s.head || mods !== (s.mods ?? '')) {
      s.flag = true
    }
    s.head = now
    s.mods = mods
    delete s.own
    this.write(key, s)
    return { ...s, flag: this.flags.get(root) !== null }
  }

  /** An app run whose line only adds and commits starts: remember the commit before it. */
  ownRunStart(key: string, root: string) {
    const s = this.read(key, root)
    if (!s) return
    s.own = readGitHead(root)
    s.ownAt = Date.now()
    this.write(key, s)
  }

  /** That run's tab is back at its prompt: a new loose commit whose one parent is the commit before the run (or none, on
   * an unborn branch), with HEAD's last reflog entry a `commit` from that commit to it made during the run, is the
   * folder's own: the app takes it as seen. Anything else waits for the next look (a change: flag). */
  ownRunDone(key: string, root: string, at = Date.now()) {
    const s = this.read(key, root)
    if (!s || s.own === undefined) return
    const before = s.own
    const start = s.ownAt ?? 0
    delete s.own
    delete s.ownAt
    const now = readGitHead(root)
    if (s.head === before && now !== before && ID.test(now) && readModuleHeads(root) === (s.mods ?? '')) {
      const parents = looseCommitParents(root, now)
      const log = lastHeadLog(root)
      const ok = parents !== null && (before === 'unborn' ? parents.length === 0 : parents.length === 1 && parents[0] === before) &&
        !!log && log.to === now && (before === 'unborn' ? /^0+$/.test(log.from) : log.from === before) &&
        /^commit( \(initial\))?: /.test(log.message) && log.at >= start - 2000 && log.at <= at + 2000
      if (ok) s.head = now
    }
    this.write(key, s)
  }
}
