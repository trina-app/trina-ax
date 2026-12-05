// Folder sync, GitHub mode on the computer (docs/decisions/20261205-folder-sync-github.md): the pieces with no file or
// network access, so they are tested on their own. main/sync/github.ts reads the folder; main/terminal.ts asks.
import { isGitHubName } from '@mycel/shared/api/sync-github'
import { lineParts, type Normal } from './terminal-rules'

/**
 * The line the person runs themselves to put the project's repository into an empty folder. The address carries no
 * token (GitHub's stays on the server; git asks GitHub for the person's own sign-in) and only GitHub's name characters,
 * checked again here. Single quotes keep it one word in bash, zsh, fish and PowerShell alike (nothing inside needs an
 * escape in any of them); `.` clones into the folder the tab is in. Null: a name that is not GitHub's.
 */
export function cloneLine(owner: string, repo: string): string | null {
  if (!isGitHubName(owner) || !isGitHubName(repo)) return null
  return `git clone 'https://github.com/${owner}/${repo}.git' .`
}

/** git subcommands that move the folder's commit or bring other commits' files into it */
const MOVES = new Set(['pull', 'merge', 'rebase', 'reset', 'checkout', 'switch', 'cherry-pick', 'revert', 'am', 'apply', 'stash', 'clone', 'submodule', 'restore', 'worktree', 'bisect', 'read-tree', 'update-ref', 'symbolic-ref'])
/** git subcommands a commit-only line may hold (the AI's own commit: nothing comes from anyone else) */
const OWN = new Set(['add', 'commit', 'status', 'diff', 'log', 'show'])
/** git subcommands that only read */
const READS = new Set(['status', 'diff', 'log', 'show'])

/** the git subcommand of a part (null: not git); options before it are skipped (`git -C x` is asked by the rules) */
function gitSub(n: Normal): string | null {
  const w = n.words
  if (!w.length || w[0]!.quoted || w[0]!.value !== 'git') return null
  const sub = w.slice(1).find((x) => !x.value.startsWith('-'))
  return sub ? sub.value : ''
}

/**
 * A line that brings in commits and then runs something after them (`git pull && npm run build`): in a GitHub-mode folder
 * it never runs on a rule and never gets Always, even when exact rules cover each part (plan "Later", GitHub mode: the
 * rules check each part on its own, so the build would run code that arrived a moment before with no click). A part
 * after the moving one that only reads with git does not count. Unreadable lines: false (decide asks them anyway).
 */
export function pullsThenRuns(command: string): boolean {
  const parts = lineParts(command)
  if (!parts) return false
  let moved = false
  for (const n of parts) {
    const sub = gitSub(n)
    if (moved && !(sub !== null && READS.has(sub))) return true
    if (sub !== null && MOVES.has(sub)) moved = true
  }
  return false
}

/** Every part is a plain `git add|commit|status|diff|log|show`, with at least one commit: a commit made by this run
 * holds only the folder's own files, so it is not received code (main/sync/github.ts takes it as the folder's own). */
export function commitOnly(command: string): boolean {
  const parts = lineParts(command)
  if (!parts?.length) return false
  let commit = false
  for (const n of parts) {
    if (n.unsafeEnv || n.wrappers?.length) return false
    const sub = gitSub(n)
    if (sub === null || !OWN.has(sub)) return false
    if (sub === 'commit') commit = true
  }
  return commit
}
