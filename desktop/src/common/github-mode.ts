// Folder sync, GitHub mode on the computer (docs/decisions/20261205-folder-sync-github.md): the pieces with no file or
// network access, so they are tested on their own. main/sync/github.ts reads the folder; main/terminal.ts asks.
import { isGitHubName } from '@mycel/shared/api/sync-github'
import { lineParts, type Normal } from './terminal-rules'
import { lineReadings, variableCommand } from './terminal-auto'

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

/** git (and hub, which wraps git) subcommands that move the folder's commit or bring other commits' files into it,
 * even when the commit stays (a `checkout <commit> -- path`, `restore --source`, `merge --squash`, `cherry-pick -n`,
 * `stash pop`, `apply`): any of them anywhere in a line counts (main/terminal.ts sets the flag after such a run). `fetch`
 * alone does not (it writes no file); `fetch` then `merge` is the merge. `hub sync` updates local branches. */
const MOVES = new Set(['pull', 'merge', 'rebase', 'reset', 'checkout', 'switch', 'cherry-pick', 'revert', 'am', 'apply', 'clone', 'submodule', 'restore', 'worktree', 'bisect', 'read-tree', 'checkout-index', 'update-ref', 'symbolic-ref', 'lfs', 'sync'])
/** Auto mode's review (docs/decisions/20261206-terminal-auto-mode.md, b2): the other way round. Only these subcommands
 * are known never to bring commits or their files in; every other one counts (a user's alias, a new subcommand, a
 * `-c alias.x=…` option, anything this file does not know). `show`, `cat-file` and `archive` count too when their output
 * goes to a file or another program (writeOut). */
const KNOWN_STILL = new Set(['status', 'diff', 'log', 'show', 'add', 'commit', 'blame', 'grep', 'ls-files', 'ls-tree', 'ls-remote', 'rev-parse', 'rev-list',
  'describe', 'shortlog', 'fetch', 'push', 'remote', 'tag', 'branch', 'stash', 'init', 'mv', 'rm', 'clean', 'help', 'version', 'whatchanged', 'reflog',
  'cherry', 'name-rev', 'check-ignore', 'check-attr', 'count-objects', 'fsck', 'gc', 'notes', 'cat-file', 'archive', 'format-patch', 'range-diff', 'var',
  'show-ref', 'for-each-ref', 'verify-commit', 'verify-tag', 'config', 'credential', 'maintenance', 'prune', 'repack', ''])
/** git's options before the subcommand that make it run something else (an alias defined right there, another git) */
const GIT_RUNS_OTHER = /^(-c|--config-env|--exec-path|--namespace|--git-dir|--work-tree|--super-prefix)(=|$)/
/** git subcommands that print a ref's content: with a ref other than HEAD and their output to a file or a program, they
 * bring that ref's files in (`git show origin/x:a.js > a.js`, `git diff main origin/x | patch`, `git log -p … > f`) */
const REF_READERS = new Set(['show', 'cat-file', 'archive', 'grep', 'log', 'blame', 'diff', 'format-patch', 'whatchanged', 'range-diff', 'shortlog', 'annotate', 'difftool'])
/** git config keys that make a later git line run code (a synced folder's .git/config holding them is received code) */
const RUNS_CODE_KEY = /^(alias\.|core\.(hookspath|fsmonitor|sshcommand|pager|editor|askpass)|include\.|includeif\.)/i
/** `git stash` moves files in only when it puts a stash back */
const STASH_IN = new Set(['pop', 'apply', 'branch'])
/** git subcommands a commit-only line may hold (the AI's own commit: nothing comes from anyone else) */
const OWN = new Set(['add', 'commit', 'status', 'diff', 'log', 'show'])
/** git subcommands that only read */
const READS = new Set(['status', 'diff', 'log', 'show'])
/** git's options before the subcommand that take the next word as their value (`git -C dir pull`, `git -c k=v pull`,
 * `git --git-dir x pull`); written `--git-dir=x` they are one word */
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env', '--list-cmds', '--attr-source'])
/** gh's options before the command that take a value (`gh -R owner/repo pr checkout 1`) */
const GH_VALUED = new Set(['-R', '--repo', '--hostname'])

const base = (w: string) => w.split(/[\\/]/).pop()!.replace(/\.exe$/i, '').toLowerCase()

/** The words after the program and its leading options (values of `valued` options skipped too). */
function afterOptions(words: string[], valued: Set<string>): string[] {
  let i = 1
  while (i < words.length && words[i]!.startsWith('-')) i += valued.has(words[i]!) ? 2 : 1
  return words.slice(i)
}

/** the git subcommand of a part (null: not git, nor hub); global options and their values are skipped */
function gitSub(n: Normal): string | null {
  const w = n.words
  if (!w.length || w[0]!.quoted) return null
  const prog = base(w[0]!.value)
  if (prog !== 'git' && prog !== 'hub') return null
  return afterOptions(w.map((x) => x.value), GIT_VALUED)[0] ?? ''
}

/** Do these words (one command: the program, then its words) bring commits or their files into the folder? `strict`:
 * Auto mode's reading (KNOWN_STILL): anything not known to stay still counts. */
function wordsMove(words: string[], strict = false): boolean {
  if (!words.length) return false
  const prog = base(words[0]!)
  if (prog === 'git' || prog === 'hub') {
    const [sub = '', next = ''] = afterOptions(words, GIT_VALUED)
    if (sub === 'stash') return STASH_IN.has(next)
    if (sub === 'pr') return next === 'checkout'
    if (strict) {
      if (sub === 'config' && words.slice(1).some((w) => RUNS_CODE_KEY.test(w))) return true
      return !KNOWN_STILL.has(sub) || words.slice(1).some((w) => GIT_RUNS_OTHER.test(w))
    }
    return MOVES.has(sub)
  }
  if (prog === 'jj' && strict) {
    // only its operation log reads alone (`jj op log`, `jj op show`); every other jj command counts
    const [sub = '', next = ''] = words.slice(1).filter((w) => !w.startsWith('-'))
    return !(sub === 'op' && (next === 'log' || next === 'show'))
  }
  if (prog === 'gh') {
    const [cmd = '', sub = ''] = afterOptions(words, GH_VALUED)
    return (cmd === 'pr' && (sub === 'checkout' || sub === 'co')) || (cmd === 'repo' && (sub === 'sync' || sub === 'clone'))
  }
  return false
}

/** Text a shell may run (a `sh -c '...'` script, an `xargs git pull`, a line the rules cannot read): from each git, hub
 * or gh word on, the plain words are looked at as one command. Errs on the side of "moves". */
function textMoves(text: string, strict = false): boolean {
  // read the way a shell may read it too: quotes and backslashes out, `${x}`/`$x` next to letters out (`g""it`, `g\it`)
  return lineReadings(text).some((reading) => {
    const toks = reading.split(/[\s'"`;&|()<>{}$]+/).filter(Boolean)
    for (let i = 0; i < toks.length; i++) {
      const p = base(toks[i]!)
      if ((p === 'git' || p === 'hub' || p === 'gh' || (strict && p === 'jj')) && wordsMove(toks.slice(i), strict)) return true
    }
    return false
  })
}
/** a line the rules cannot read: what may move commits in it (a variable or a substitution as a command may be git) */
const unreadableMoves = (text: string, strict = false): boolean => textMoves(text, strict) || variableCommand(text)

/** POSIX: a redirect of stdin, stdout or stderr (or both, `&>`) to /dev/null (`2>/dev/null`, `>/dev/null`, `&>/dev/null`,
 * `>> /dev/null`, `>|"/dev/null"`); a copy of one stream into another (`2>&1`, `>&2`: no file is opened) */
const POSIX_DISCARD = /(?<=^|[\s;&|(])(?:[012]|&)?>(?:>|\|)?\s*(["']?)\/dev\/null\1(?=$|[\s;&|)])/g
const DUP_COPY = /(?<=^|[\s;&|(])[012]?>&[012](?=$|[\s;&|)])/g
/** PowerShell: `>$null`, `1>$null`, `2>$null`, `*>$null` (any case, a space before `$null` allowed), and `| Out-Null` as
 * the last command of a pipe with no word of its own (docs/decisions/20261206-terminal-discard-redirects.md) */
const PS_DISCARD = /(?<=^|[\s;|(])[12*]?>\s*\$null(?![\w:{}])/gi
const OUT_NULL = /\|\s*Out-Null\s*(?=$|[;)])/gi
/**
 * The line with every redirect that only throws output away taken off, in either shell's way of writing it (final QA
 * 12-07, Windows FAIL-2): `git log 2>$null` writes nothing out, so it must never count as a ref written to a file or a
 * program, nor make the line unreadable. Only text that writes nothing is taken off, so nothing that moves commits can
 * hide behind it.
 */
export function withoutDiscards(command: string): string {
  return command.replace(OUT_NULL, ' ').replace(PS_DISCARD, ' ').replace(POSIX_DISCARD, ' ').replace(DUP_COPY, ' ').replace(/[ \t]+/g, ' ').trim()
}

/** A line whose output goes to a file or another program (`>`, a pipe `|` but not `||`, `-o`, `--output`,
 * `--output-file`); discard redirects are taken off before (withoutDiscards) */
const writesOut = (command: string) => /[>]/.test(command) || /\|/.test(command.replace(/\|\|/g, '')) || /(^|\s)(-o|--output|--output-file)(=|\s|$)/.test(command)
/**
 * A ref's content written out (b2): a git reader of REF_READERS that names a ref or a path other than HEAD, `gh pr diff`,
 * or any jj command, in a line whose output goes to a file or another program. Counts as received code: the bytes of
 * someone else's commit land in the folder or run.
 */
function writesRefOut(command: string): boolean {
  if (!writesOut(command)) return false
  const parts = lineParts(command)
  if (!parts) return /\b(git|hub|gh|jj)\b/.test(command)
  return parts.some((n) => {
    const words = n.words.map((x) => x.value)
    if (!words.length) return false
    const prog = base(words[0]!)
    if (prog === 'jj') return true
    if (prog === 'gh') { const [cmd = '', sub = ''] = afterOptions(words, GH_VALUED); return cmd === 'pr' && sub === 'diff' }
    if (prog !== 'git' && prog !== 'hub') return false
    const after = afterOptions(words, GIT_VALUED)
    if (!REF_READERS.has(after[0] ?? '')) return false
    return after.slice(1).some((w) => !w.startsWith('-') && w !== 'HEAD' && w !== '--') || after.includes('-p') || after.includes('--patch')
  })
}

/**
 * Auto mode's received-code reading (docs/decisions/20261206-terminal-auto-mode.md, b2): like movesCode, but any git
 * subcommand not known to leave the folder's commits alone counts (KNOWN_STILL: aliases, `-c alias.…`, new subcommands),
 * jj too, and a ref's content written to a file or a program. A shell alias of the person's own (`gp` for git pull) is
 * not visible in the line: its program is not git, so it is never a rule's no-click run in 자동 either (exact rules only).
 */
export function movesCodeStrict(line: string): boolean {
  // a redirect that only throws output away writes nothing out and moves nothing (final QA 12-07, FAIL-2)
  const command = withoutDiscards(line)
  if (writesRefOut(command)) return true
  const parts = lineParts(command)
  return parts ? parts.some((n) => partMoves(n, true) || textMoves([...n.wrapperArgs.map((x) => x.value)].join(' '), true)) : unreadableMoves(command, true)
}

/**
 * The line has a part that brings commits or their files into the folder (see MOVES), anywhere: also inside a shell's
 * `-c` script, after `xargs` or `env`, or in a line the rules cannot read. main/terminal.ts sets the received-code flag
 * for such a run (when it starts and again once its tab is back at its prompt), whether the commit moved or not. A
 * script that pulls inside itself (`npm run update`) is not seen here: a known limit, caught only when the commit moves.
 */
export function movesCode(command: string): boolean {
  const parts = lineParts(command)
  return parts ? parts.some((n) => partMoves(n)) : unreadableMoves(command)
}

function partMoves(n: Normal, strict = false): boolean {
  const words = n.words.map((x) => x.value)
  if (gitSub(n) !== null || (words.length && !n.words[0]!.quoted && ['gh', ...(strict ? ['jj'] : [])].includes(base(words[0]!)))) return wordsMove(words, strict)
  // another program: a git, hub or gh inside its words (`sh -c "git pull"`, `xargs git checkout`)
  return textMoves([...n.wrapperArgs.map((x) => x.value), ...words].join(' '))
}

/**
 * A line that brings in commits and then runs something after them (`git pull && npm run build`): in a GitHub-mode folder
 * it never runs on a rule and never gets Always, even when exact rules cover each part (plan "Later", GitHub mode: the
 * rules check each part on its own, so the build would run code that arrived a moment before with no click). A part
 * after the moving one that only reads with git does not count. Unreadable lines: any part that may bring commits in
 * counts (fail closed: in 자동 such a line would otherwise go on a verdict).
 */
export function pullsThenRuns(command: string): boolean {
  // (a PowerShell discard such as `2>$null` would leave the line unreadable here: taken off first, final QA 12-07)
  const parts = lineParts(withoutDiscards(command))
  // a line the rules cannot read: fail closed, any part that may bring commits in counts (plan review of
  // 20261207-0238-auto-outside-to-classifier, blocker 1)
  if (!parts) return unreadableMoves(withoutDiscards(command))
  let moved = false
  for (const n of parts) {
    const sub = gitSub(n)
    if (moved && !(sub !== null && READS.has(sub))) return true
    if (partMoves(n)) moved = true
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
    // plain `git <sub>` only: no global option (`git -C elsewhere commit`, `git -c core.hooksPath=x commit`), never hub
    const w = n.words
    if (w.length < 2 || w[0]!.quoted || w[0]!.value !== 'git' || w[1]!.quoted) return false
    const sub = w[1]!.value
    if (!OWN.has(sub)) return false
    if (sub === 'commit') commit = true
  }
  return commit
}
