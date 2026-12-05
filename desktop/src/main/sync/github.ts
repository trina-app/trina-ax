// Folder sync, GitHub mode on the computer (docs/decisions/20261205-folder-sync-github.md; plan
// docs/AGENTS/plan/20261205-1010-folder-sync-github.md). A project folder whose project uses a GitHub repository: Trina's
// sync never sends or receives it (main/sync/engine.ts is not called for it); the AI uses git in the terminal under the
// person's rules (main/terminal.ts).
//
// Decision 12 in GitHub mode (received code): the app reads the folder's resolved commit id from its `.git` files (HEAD,
// the loose ref, packed-refs). No git program runs for it: git reads the repository's config, which may name programs.
// Reading HEAD alone cannot see a pull (it stays `ref: refs/heads/main`), so the id it points at is what is compared.
// Any change of that id since the app last saw it, and the first sight of a clone, set the folder's flag (kept on disk).
// The one exception is a commit made by an app run whose line only adds and commits (common/github-mode.ts commitOnly):
// when that run's tab is back at its prompt, a new loose commit whose one parent is the id before the run is the
// folder's own. While the flag is set the next run a rule would allow is asked, with no Always on any question, and the
// flag clears only after a run the person answered by a click.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/** The folder's commit as read from its files: a commit id; 'unborn' (a repository with no commit yet); 'none' (no
 * repository); 'unknown' (a repository this cannot read: a link on the way, an odd layout, a file too large). */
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

/** What the folder's HEAD resolves to now (see GitHead). */
export function readGitHead(folder: string): GitHead {
  const d = gitDirs(folder)
  if (d === 'none' || d === 'unknown') return d
  const head = readSmall(path.join(d.dir, 'HEAD'))?.trim()
  if (!head) return 'unknown'
  if (ID.test(head)) return head
  const m = head.match(/^ref: (.+)$/)
  if (!m || !REF.test(m[1]!) || m[1]!.split('/').some((s) => s === '..' || s === '.' || s === '')) return 'unknown'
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

export interface GitHubFolderState {
  v: 1
  /** the folder on this computer (its real path) */
  root: string
  /** the project's repository when last asked ("owner/name") */
  repo: string
  /** the person set GitHub mode (only their pane names the repository) */
  mine: boolean
  /** the folder's commit when the app last looked (undefined: never looked) */
  head?: GitHead
  /** received code: new commits arrived since the person's last answered run */
  flag: boolean
  /** an app run whose line only adds and commits: the commit before it (main/terminal.ts calls ownRunDone) */
  own?: GitHead
}

/** One person's GitHub-mode folders on this computer (`dir`: <user data>/folder-sync/github), one file each, written
 * whole (temp file, rename, mode 0600). Never in the folder. */
export class GitHubFolders {
  constructor(readonly dir: string) {}

  private file(key: string, root: string) {
    return path.join(this.dir, `${crypto.createHash('sha256').update(`${key}\n${root}`).digest('hex').slice(0, 32)}.json`)
  }

  read(key: string, root: string): GitHubFolderState | null {
    try {
      const v = JSON.parse(fs.readFileSync(this.file(key, root), 'utf8')) as GitHubFolderState
      return v && v.v === 1 && v.root === root && typeof v.repo === 'string' ? v : null
    } catch { return null }
  }

  write(key: string, s: GitHubFolderState) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const f = this.file(key, s.root)
    const tmp = `${f}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 })
    fs.renameSync(tmp, f)
  }

  /**
   * The project uses `repo`: record it, look at the folder's commit, and set the flag on a change (see the header). A
   * different repository than the one this computer knew starts again (its commits are someone else's: flag).
   */
  observe(key: string, root: string, repo: string, mine: boolean): GitHubFolderState {
    const had = this.read(key, root)
    const now = readGitHead(root)
    const s: GitHubFolderState = had && had.repo.toLowerCase() === repo.toLowerCase() ? { ...had, repo, mine } : { v: 1, root, repo, mine, flag: false }
    if (s.head === undefined) {
      // the first look: a folder that already holds commits holds code this computer did not write here
      if (now !== 'none' && now !== 'unborn') s.flag = true
    } else if (now !== s.head) {
      s.flag = true
    }
    s.head = now
    delete s.own
    this.write(key, s)
    return s
  }

  /** An app run whose line only adds and commits starts: remember the commit before it. */
  ownRunStart(key: string, root: string) {
    const s = this.read(key, root)
    if (!s) return
    s.own = readGitHead(root)
    this.write(key, s)
  }

  /** That run's tab is back at its prompt: a new loose commit whose one parent is the commit before the run (or none,
   * on an unborn branch) is the folder's own, and the app takes it as seen. Anything else waits for the next look. */
  ownRunDone(key: string, root: string) {
    const s = this.read(key, root)
    if (!s || s.own === undefined) return
    const before = s.own
    delete s.own
    const now = readGitHead(root)
    if (s.head === before && now !== before && ID.test(now)) {
      const parents = looseCommitParents(root, now)
      const ok = parents !== null && (before === 'unborn' ? parents.length === 0 : parents.length === 1 && parents[0] === before)
      if (ok) s.head = now
    }
    this.write(key, s)
  }

  /** The person answered a run by a click: the flag clears. */
  answered(key: string, root: string) {
    const s = this.read(key, root)
    if (!s || !s.flag) return
    s.flag = false
    this.write(key, s)
  }
}
