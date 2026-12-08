// The folder panel's Git section (docs/decisions/20261208-folder-side-panel.md): the branch, ahead and behind its
// upstream and the changed files of the chat's linked folder, read by the app itself, read-only and cheap. Never in the
// home folder, a folder above it, the apps' data, or a repository whose top is one of those. No `.git` found walking up
// from the folder: no git is started at all. A Mac without the command line tools: never started either (the system's
// `git` would ask to install them). Both commands share one deadline (2 s); no optional locks, no prompts.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, parse as parsePath, sep } from 'node:path'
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
}

const under = (a: string, b: string) => a === b || a.startsWith(b.endsWith(sep) ? b : b + sep)

/** a folder the summary never looks at: a drive root, the home folder or above it, the apps' data */
export function gitRefused(real: string, home: string, roots: readonly string[]): boolean {
  if (parsePath(real).root === real) return true
  if (under(home, real)) return true
  return roots.some((r) => under(real, r))
}

/** a `.git` (a folder, or a worktree's file) in the folder or a folder above it, below the home folder */
function hasGitAbove(folder: string, home: string): boolean {
  let at = folder
  for (let i = 0; i < 64; i++) {
    if (at === home || parsePath(at).root === at) return false
    if (existsSync(`${at}${sep}.git`)) return true
    const up = dirname(at)
    if (up === at) return false
    at = up
  }
  return false
}

let macTools: Promise<boolean> | undefined
/** the Mac's command line tools are there (`xcode-select -p` only prints a path; it never asks anything) */
function macHasGit(): Promise<boolean> {
  return (macTools ??= new Promise((resolve) => {
    execFile('/usr/bin/xcode-select', ['-p'], { timeout: 1500 }, (err) => resolve(!err))
  }))
}

function run(git: string, args: string[], cwd: string, deadline: number): Promise<string> {
  const left = deadline - Date.now()
  if (left <= 0) return Promise.reject(new Error('timeout'))
  return new Promise((resolve, reject) => {
    execFile(git, args, {
      cwd,
      timeout: left,
      killSignal: 'SIGKILL',
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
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
  if (!hasGitAbove(real, home)) return null
  const platform = o.platform ?? process.platform
  if (!o.git && platform === 'darwin' && !(await macHasGit())) return null
  const git = o.git ?? 'git'
  const deadline = Date.now() + (o.timeoutMs ?? GIT_SUMMARY_TIMEOUT_MS)
  try {
    const top = (await run(git, ['rev-parse', '--show-toplevel'], real, deadline)).trim()
    const realTop = top ? realFolderOf(top) : null
    if (!realTop || gitRefused(realTop, home, roots)) return null
    const summary = parseStatus(await run(git, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal'], real, deadline))
    // the Changes row: lines added and removed against HEAD (none without a commit, or when the deadline passed)
    if (summary.changed) {
      const stat = await run(git, ['diff', 'HEAD', '--shortstat', '--no-ext-diff', '--no-color'], real, deadline).catch(() => null)
      if (stat !== null) Object.assign(summary, parseShortstat(stat))
    } else Object.assign(summary, { insertions: 0, deletions: 0 })
    return summary
  } catch {
    return null
  }
}
