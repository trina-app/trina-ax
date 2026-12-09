// The folder panel's Git section (docs/decisions/20261208-folder-side-panel.md): the branch, ahead and behind its
// upstream and the changed files of the chat's linked folder, read by the app itself, read-only and cheap. Never in the
// home folder, a folder above it, the apps' data, or a repository whose top is one of those. No `.git` found walking up
// from the folder: no git is started at all. A Mac without the command line tools: never started either (the system's
// `git` would ask to install them). The commands share one deadline (2 s); no optional locks, no prompts.
//
// The folder is not trusted (review of #1269): git is found by its absolute path from PATH's absolute entries outside
// the folder (Windows would run a git.exe from the working folder first); the app's own GIT_* variables never reach it;
// nothing the repository's config could run is started (fsmonitor, diff programs, textconv, submodules, a fetch), and a
// repository whose own config names a filter program or a diff command is not read at all.
import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter as pathDelimiter, dirname, isAbsolute, join, parse as parsePath, sep } from 'node:path'
import type { GitSummary, GitFileKind } from '../common/terminal'
import { realFolderOf } from './sync/read'

export const GIT_SUMMARY_TIMEOUT_MS = 2000
export const GIT_FILES_MAX = 8

export interface GitSummaryOptions {
  home?: string
  /** the apps' data folders (main/terminal.ts appDataRoots) */
  roots: readonly string[]
  /** the git program (tests: a slow stand-in) */
  git?: string
  timeoutMs?: number
  /** the platform (a Mac checks for the command line tools first) */
  platform?: NodeJS.Platform
  /** the environment git is found in and started with (default process.env) */
  env?: NodeJS.ProcessEnv
}

const under = (a: string, b: string) => a === b || a.startsWith(b.endsWith(sep) ? b : b + sep)

/** a folder the summary never looks at: a drive root, the home folder or above it, the apps' data */
export function gitRefused(real: string, home: string, roots: readonly string[]): boolean {
  if (parsePath(real).root === real) return true
  if (under(home, real)) return true
  return roots.some((r) => under(real, r))
}

/** the nearest folder holding a `.git` (a folder, or a worktree's file): the folder or one above it, below the home
 * folder; null: none */
function gitAbove(folder: string, home: string): string | null {
  let at = folder
  for (let i = 0; i < 64; i++) {
    if (at === home || parsePath(at).root === at) return null
    if (existsSync(`${at}${sep}.git`)) return at
    const up = dirname(at)
    if (up === at) return null
    at = up
  }
  return null
}

/** the Mac's command line tools: known for a minute (they can be installed while the app runs) */
let macTools: { at: number; yes: Promise<boolean> } | undefined
const MAC_TOOLS_TTL_MS = 60_000
/** the Mac's command line tools are there (`xcode-select -p` only prints a path; it never asks anything) */
function macHasGit(): Promise<boolean> {
  if (!macTools || Date.now() - macTools.at > MAC_TOOLS_TTL_MS) {
    macTools = { at: Date.now(), yes: new Promise((resolve) => execFile('/usr/bin/xcode-select', ['-p'], { timeout: 1500, env: {} }, (err) => resolve(!err))) }
  }
  return macTools.yes
}

/** The git program by its absolute path: the first `git` (Windows: `git.exe`) in PATH's absolute entries, never one in
 * the working folder or under any of `untrusted` (the linked folder, its repository). Null: none. */
export function resolveGit(env: NodeJS.ProcessEnv, untrusted: readonly string[], platform: NodeJS.Platform = process.platform): string | null {
  const win = platform === 'win32'
  const pathVar = win ? Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] : env.PATH
  const delim = win ? ';' : platform === process.platform ? pathDelimiter : ':'
  const name = win ? 'git.exe' : 'git'
  for (const raw of (pathVar ?? '').split(delim)) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1')
    // an empty or relative entry means the working folder: never
    if (!dir || !isAbsolute(dir)) continue
    const real = realFolderOf(dir)
    if (!real || untrusted.some((u) => under(real, u) || under(dir, u))) continue
    const file = join(real, name)
    try {
      const st = statSync(file)
      if (st.isFile() && (win || (st.mode & 0o111) !== 0)) return file
    } catch { /* not here */ }
  }
  return null
}

/** The app's environment for git with every GIT_* variable taken out (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE,
 * GIT_CONFIG_*: they would point it elsewhere or add config), then ours: no optional locks (status never writes the
 * index), no prompts, no system config, no fetch of missing objects. */
export function gitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(env)) if (!/^GIT_/i.test(k)) out[k] = v
  return { ...out, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_NO_LAZY_FETCH: '1', GIT_PAGER: 'cat', LC_ALL: 'C' }
}

/** Config given on every command, ahead of the repository's own (command-line config wins): nothing it names runs. */
export const SAFE_CONFIG = [
  '-c', 'core.fsmonitor=false',
  '-c', 'core.untrackedCache=false',
  '-c', 'diff.external=',
  '-c', 'core.pager=cat',
  '-c', 'protocol.allow=never',
  '-c', 'credential.helper=',
  '-c', 'submodule.recurse=false',
]

/** a config key from the repository's own config that would run a program while status or diff read files */
export function runsProgram(key: string): boolean {
  const k = key.toLowerCase()
  return /^filter\..+\.(clean|smudge|process)$/.test(k) || /^diff\..+\.(command|textconv)$/.test(k) || /^include(if\..+)?\.path$/.test(k)
}

function run(git: string, args: string[], cwd: string, deadline: number, env: NodeJS.ProcessEnv): Promise<string> {
  const left = deadline - Date.now()
  if (left <= 0) return Promise.reject(new Error('timeout'))
  return new Promise((resolve, reject) => {
    execFile(git, [...SAFE_CONFIG, ...args], {
      cwd,
      timeout: left,
      killSignal: 'SIGKILL',
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
      env,
    }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))))
  })
}

/** one entry's kind from `git status --porcelain=v2` */
function kindOf(type: string, xy: string): GitFileKind {
  if (type === '?') return '??'
  if (type === 'u') return 'U'
  if (type === '2') return 'R'
  if (xy.includes('D')) return 'D'
  if (xy.includes('A')) return 'A'
  return 'M'
}

/** Parse `git status --porcelain=v2 --branch -z`. */
export function parseStatus(out: string): GitSummary {
  const parts = out.split('\0')
  let branch: string | null = null
  let detached = false
  let upstream = false
  let ahead = 0
  let behind = 0
  let changed = 0
  const files: GitSummary['files'] = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    if (!p) continue
    if (p.startsWith('# ')) {
      const [, key, ...rest] = p.split(' ')
      if (key === 'branch.head') { const v = rest.join(' '); if (v === '(detached)') detached = true; else branch = v }
      else if (key === 'branch.upstream') upstream = true
      else if (key === 'branch.ab') { ahead = Math.abs(Number(rest[0]) || 0); behind = Math.abs(Number(rest[1]) || 0) }
      continue
    }
    const type = p[0]!
    if (type === '!') continue
    let path: string
    let xy = ''
    if (type === '?') path = p.slice(2)
    else {
      const f = p.split(' ')
      xy = f[1] ?? ''
      // 1: XY sub mH mI mW hH hI path; 2: … X<score> path, then the old path as its own part; u: XY sub m1 m2 m3 mW h1 h2 h3 path
      const skip = type === '1' ? 8 : type === '2' ? 9 : type === 'u' ? 10 : -1
      if (skip < 0) continue
      path = f.slice(skip).join(' ')
      if (type === '2') i++
    }
    changed++
    if (files.length < GIT_FILES_MAX) files.push({ path, kind: kindOf(type, xy) })
  }
  return { branch, ...(detached ? { detached: true } : {}), upstream, ahead, behind, changed, files }
}

/** `git diff --shortstat`: " 3 files changed, 10 insertions(+), 2 deletions(-)" */
export function parseShortstat(out: string): { insertions: number; deletions: number } {
  const n = (re: RegExp) => Number(re.exec(out)?.[1] ?? 0)
  return { insertions: n(/(\d+) insertions?\(\+\)/), deletions: n(/(\d+) deletions?\(-\)/) }
}

/** The summary of the repository the folder is in; null: not a repository, refused, no git here, or too slow. */
export async function gitSummary(folder: string, o: GitSummaryOptions): Promise<GitSummary | null> {
  const home = realFolderOf(o.home ?? homedir()) ?? (o.home ?? homedir())
  const roots = o.roots
  const real = realFolderOf(folder)
  if (!real || gitRefused(real, home, roots)) return null
  const repo = gitAbove(real, home)
  if (!repo) return null
  const platform = o.platform ?? process.platform
  if (!o.git && platform === 'darwin' && !(await macHasGit())) return null
  const env = o.env ?? process.env
  const git = o.git ?? resolveGit(env, [real, repo], platform)
  if (!git) return null
  const childEnv = gitEnv(env)
  const deadline = Date.now() + (o.timeoutMs ?? GIT_SUMMARY_TIMEOUT_MS)
  const go = (args: string[]) => run(git, args, real, deadline, childEnv)
  try {
    const top = (await go(['rev-parse', '--show-toplevel'])).trim()
    const realTop = top ? realFolderOf(top) : null
    if (!realTop || gitRefused(realTop, home, roots)) return null
    // a git found inside the repository: not ours to run (the folder was checked; its top may be above it)
    if (!o.git && under(realFolderOf(dirname(git)) ?? dirname(git), realTop)) return null
    // the repository's own config (local and worktree, with what they include): a filter program or a diff command
    // would run while status reads files; such a repository is not read (reading config runs nothing)
    const config = await go(['config', '--list', '--show-scope', '-z'])
    // (-z with --show-scope: the scope, then "key\nvalue", each ended by a NUL)
    const parts = config.split('\0')
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const key = parts[i + 1]!.split('\n', 1)[0]!
      if ((parts[i] === 'local' || parts[i] === 'worktree') && runsProgram(key)) return null
    }
    const summary = parseStatus(await go(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal', '--ignore-submodules=all']))
    // the Changes row: lines added and removed against HEAD (none without a commit, or when the deadline passed)
    if (summary.changed) {
      const stat = await go(['diff', 'HEAD', '--shortstat', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all']).catch(() => null)
      if (stat !== null) Object.assign(summary, parseShortstat(stat))
    } else Object.assign(summary, { insertions: 0, deletions: 0 })
    return summary
  } catch {
    return null
  }
}
