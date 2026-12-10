// The one git runner of the folder sync (plan docs/AGENTS/plan/20261202-0756-terminal-project-git.md, "How git is
// run"; docs/decisions/20261202-folder-sync.md). Every git call of server/src/sync/ goes through runGit, and nothing
// else in the server runs git on the sync's repos.
//
// - Which git: system git, 2.38 or newer (merge-tree --write-tree). Linux: /usr/bin/git or /usr/local/bin/git. macOS:
//   only the Command Line Tools' git (/Library/Developer/CommandLineTools/usr/bin/git, the check of
//   scripts/dev-env/srt/install-srt-mac.sh). Never /usr/bin/git on a Mac: that is Apple's stub, which opens a dialog or
//   exits 69. No git, or an older one: the sync is off (syncGit().state), and Settings › System says so.
// - Environment: empty, then only a fixed PATH, an empty HOME of the server's own, LANG=C, the "no system or global
//   config" variables and gitEnv()'s settings (devenv/srt/git-guard.ts) with the sync's own pairs appended to the same
//   GIT_CONFIG_COUNT list. Nothing comes from the server's own environment (GIT_DIR, GIT_CONFIG_PARAMETERS,
//   GIT_ALTERNATE_OBJECT_DIRECTORIES, GIT_EXEC_PATH ...). A call may add only the variables in EXTRA_ENV.
// - Arguments: always --git-dir=<absolute repo path> first. The callers use -z listings and put -- before paths.
// - Limits: a timeout per call, an output cap, and a memory cap: the call runs in its own process group, and the group
//   is killed when the process's resident memory passes the cap (polled). On a timeout too.
// - attr.tree (the empty tree: no .gitattributes from history is read) needs git 2.43; an older git ignores it. The
//   tree rules (tree.ts validTree) refuse every .git* name at any git version, so no .gitattributes gets into a repo.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { gitEnv } from '../devenv/srt/git-guard'
import { killTree } from '../system/kill-tree'

/** The oldest git the sync uses (merge-tree --write-tree came in 2.38). */
export const GIT_MIN: readonly [number, number] = [2, 38]
/** attr.tree works from this version on. */
export const GIT_ATTR_TREE: readonly [number, number] = [2, 43]
/** The empty tree of SHA-1 repos. */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
export const ZERO_OID = '0000000000000000000000000000000000000000'

/** The only PATH git gets. */
export const FIXED_PATH = '/usr/local/bin:/usr/bin:/bin'

/** The sync's own config pairs, appended to gitEnv()'s list. */
export const SYNC_CONFIG: readonly (readonly [string, string])[] = [
  // no remote of any kind (gitEnv() already refuses ext::)
  ['protocol.allow', 'never'],
  // no attributes file of the home or the system, and none from history (git 2.43+)
  ['core.attributesFile', '/dev/null'],
  ['attr.tree', EMPTY_TREE],
  // upkeep only when the server asks (nightly, a later version)
  ['gc.auto', '0'],
  ['maintenance.auto', 'false'],
  ['merge.renameLimit', '1000'],
  ['diff.renameLimit', '1000'],
  // small mapped windows and one thread: a 1-vCPU server stays usable
  ['pack.threads', '1'],
  ['pack.windowMemory', '64m'],
  ['core.bigFileThreshold', '5m'],
  ['core.packedGitWindowSize', '16m'],
  ['core.packedGitLimit', '128m'],
]

/** The variables a call may add (index file, author and committer). */
const EXTRA_ENV = new Set(['GIT_INDEX_FILE', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_DATE', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_DATE'])

export const GIT_LIMITS = { timeoutMs: 60_000, maxOutBytes: 256 * 1024 * 1024, memoryBytes: 512 * 1024 * 1024, pollMs: 200 }

const MAC_GIT = '/Library/Developer/CommandLineTools/usr/bin/git'
const LINUX_GITS = ['/usr/bin/git', '/usr/local/bin/git']

export type GitState =
  | { state: 'ok'; bin: string; version: string; attrTree: boolean }
  | { state: 'missing' }
  | { state: 'old'; bin: string; version: string }

let found: GitState | null = null
/** tests: a git binary in place of the system's (null: none), or undefined to look again */
let forced: string | null | undefined

/** Tests and start-up: use this git binary (null: act as if there is none); undefined: find it again. */
export function configureSyncGit(bin: string | null | undefined): void { forced = bin; found = null }

const atLeast = (v: number[], min: readonly [number, number]) => (v[0]! > min[0]) || (v[0] === min[0] && v[1]! >= min[1])

/** Parse "git version 2.43.0" (also "2.39.5 (Apple Git-154)"). */
export function parseGitVersion(s: string): number[] | null {
  const m = /git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(s)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null
}

function candidates(): string[] {
  if (forced !== undefined) return forced === null ? [] : [forced]
  if (process.platform === 'darwin') {
    // the Command Line Tools must be the selected developer folder or at least present; never Apple's /usr/bin/git stub
    return [MAC_GIT]
  }
  return LINUX_GITS
}

/** The git the sync uses, and whether it is new enough (asked once; configureSyncGit asks again). */
export function syncGit(): GitState {
  if (found) return found
  let old: GitState | null = null
  for (const bin of candidates()) {
    try { if (!(fs.statSync(bin).mode & 0o111)) continue } catch { continue }
    const r = spawnSync(bin, ['--version'], { env: { PATH: FIXED_PATH, LANG: 'C' }, encoding: 'utf8', timeout: 10_000 })
    // exit 69: Apple's stub with no tools; anything but a clean answer is "no git"
    if (r.status !== 0 || r.error) continue
    const v = parseGitVersion(r.stdout ?? '')
    if (!v) continue
    const version = v.join('.')
    if (!atLeast(v, GIT_MIN)) { old ??= { state: 'old', bin, version }; continue }
    return (found = { state: 'ok', bin, version, attrTree: atLeast(v, GIT_ATTR_TREE) })
  }
  return (found = old ?? { state: 'missing' })
}

/** The environment of every call: nothing inherited (see the header). `home` is an empty folder of the server's. */
export function gitRunEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  const g = gitEnv()
  const n = Number(g.GIT_CONFIG_COUNT)
  const env: Record<string, string> = { ...g }
  SYNC_CONFIG.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${n + i}`] = k; env[`GIT_CONFIG_VALUE_${n + i}`] = v })
  env.GIT_CONFIG_COUNT = String(n + SYNC_CONFIG.length)
  Object.assign(env, {
    PATH: FIXED_PATH, HOME: home, XDG_CONFIG_HOME: home, LANG: 'C', LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0',
  })
  for (const [k, v] of Object.entries(extra)) {
    if (!EXTRA_ENV.has(k)) throw new Error(`git: the variable ${k} is not allowed`)
    env[k] = v
  }
  return env
}

export class GitError extends Error {
  constructor(readonly args: readonly string[], readonly code: number | null, readonly stderr: string, readonly why: 'exit' | 'timeout' | 'memory' | 'output' | 'missing') {
    super(`git ${args[0] ?? ''} failed (${why}${code !== null ? ` ${code}` : ''}): ${stderr.slice(0, 300)}`)
    this.name = 'GitError'
  }
}

export interface GitRun {
  /** the repo (absolute; passed as --git-dir) */
  repo: string
  /** the empty HOME folder */
  home: string
  args: string[]
  input?: Uint8Array | string
  env?: Record<string, string>
  timeoutMs?: number
  maxOutBytes?: number
  memoryBytes?: number
  /** exit codes that are answers, not failures (e.g. 1 for "not found") */
  okCodes?: number[]
}

export interface GitOut { code: number; stdout: Buffer; stderr: string }

/** Resident memory of one process in bytes (null: unknown). */
function rssOf(pid: number): number | null {
  try {
    if (process.platform === 'linux') {
      const m = /VmRSS:\s+(\d+) kB/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))
      return m ? Number(m[1]) * 1024 : null
    }
    const r = spawnSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 })
    const kb = Number((r.stdout ?? '').trim())
    return Number.isFinite(kb) && kb > 0 ? kb * 1024 : null
  } catch { return null }
}

/** Run one git call (see the header). Throws a GitError on a failure; `okCodes` are returned as answers. */
export function runGit(o: GitRun): Promise<GitOut> {
  const g = syncGit()
  if (g.state !== 'ok') return Promise.reject(new GitError(o.args, null, 'no git', 'missing'))
  if (!path.isAbsolute(o.repo)) return Promise.reject(new Error('git: the repo path must be absolute'))
  const args = [`--git-dir=${o.repo}`, ...o.args]
  const env = gitRunEnv(o.home, o.env)
  const max = o.maxOutBytes ?? GIT_LIMITS.maxOutBytes
  const memory = o.memoryBytes ?? GIT_LIMITS.memoryBytes
  return new Promise((resolve, reject) => {
    // its own process group (detached), so a timeout or the memory cap kills git and every process it started
    const child = spawn(g.bin, args, { env, cwd: o.home, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    const out: Buffer[] = []
    let outLen = 0
    let err = ''
    let why: GitError['why'] | null = null
    const stop = (w: GitError['why']) => { if (why) return; why = w; if (child.pid) killTree(child.pid) }
    const timer = setTimeout(() => stop('timeout'), o.timeoutMs ?? GIT_LIMITS.timeoutMs)
    const poll = setInterval(() => { const r = child.pid ? rssOf(child.pid) : null; if (r !== null && r > memory) stop('memory') }, GIT_LIMITS.pollMs)
    child.stdout.on('data', (b: Buffer) => { outLen += b.length; if (outLen > max) stop('output'); else out.push(b) })
    child.stderr.on('data', (b: Buffer) => { if (err.length < 64 * 1024) err += b.toString('utf8') })
    child.on('error', (e) => { clearTimeout(timer); clearInterval(poll); reject(new GitError(o.args, null, String(e), 'exit')) })
    child.on('close', (code) => {
      clearTimeout(timer); clearInterval(poll)
      if (why) return reject(new GitError(o.args, code, err, why))
      if (code === 0 || (code !== null && o.okCodes?.includes(code))) return resolve({ code: code!, stdout: Buffer.concat(out), stderr: err })
      reject(new GitError(o.args, code, err, 'exit'))
    })
    child.stdin.on('error', () => { /* git ended before reading all: its exit code says why */ })
    if (o.input !== undefined) child.stdin.end(o.input)
    else child.stdin.end()
  })
}
