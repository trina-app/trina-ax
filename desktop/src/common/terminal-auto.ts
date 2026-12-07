// Auto mode for the AI's commands, the desktop's side (docs/decisions/20261206-terminal-auto-mode.md; plan
// docs/AGENTS/plan/20261206-0947-terminal-auto-mode.md, Decisions 3). The team server's engine reviews each run (Claude
// Code's own auto mode) and sends a run it let through with a verdict; this app decides what runs on this computer. One
// order, the same on Mac, Windows and Linux:
//   1. the guard (terminal-guard.ts): refused;
//   2. the person's rules and the read-only set (terminal-rules.ts decide): run. In 자동 only EXACT rules count here
//      (exactOnly: every ` *` rule goes to the review, owner 2026-12-06); received code overrides this step as today;
//   3. the floors (autoFloor): the run card, even with an "allowed" verdict;
//   4. the verdict: runs with no click only while this computer's own mode is 자동 (verdictRuns);
//   5. the run card, as today.
// What the floors are for: the review's mistakes and prompt injection on a healthy team server. They read only the words
// of a line, so they cannot stop every way a line can reach outside the folder, and they are no defence against a team
// server that was broken into: such a server can send a verdict for a line written to slip past them (the decision
// file's accepted risk says what it can then do). Pure functions apart from reading the file system (links, the
// folder's .git); main/terminal.ts calls them; tests/unit/e-terminal-auto.test.ts.
import { lstatSync, realpathSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { homeOrAbove, tokenize, type TermRule, type TermShell } from './terminal-rules'
import { psLine } from './terminal-rules-ps'

/** this computer's own mode for the AI's commands (매번 묻기, 자동), per team and person in terminal.json; only the app's
 * own views turn 자동 on (the mode sheet, the first-run card: after the pane's removal) */
export type TermAutoMode = 'ask' | 'auto'

/** Why a run is asked even with a verdict */
export type AutoFloor =
  | 'no-folder' // the chat has no folder (the home folder or above): the folder question first
  | 'leaves-folder' // a word that may reach outside the folder (see autoFloor)
  | 'home-walk' // a program that walks the whole home folder (find ~, ls -R ~, du ~, rg … ~, Get-ChildItem ~ -Recurse)
  | 'critical-remove' // removing the folder, a folder above it, home, a disk root, or all of it (rm -rf *, git clean, …)
  | 'form' // a line this app cannot read for certain, or one that runs code it cannot see (sh -c, eval, xargs, …)

/** In 자동 the person's ` *` rules do not count (the review decides those lines); exact rules stay and resolve first. */
export function exactOnly(rules: readonly TermRule[]): TermRule[] {
  return rules.filter((r) => !r.pattern.includes('*'))
}

/** programs that walk a tree: with the home folder (or above) as a word, the whole home folder */
const WALKERS = new Set(['find', 'ls', 'du', 'tree', 'rg', 'grep', 'egrep', 'ag', 'fd', 'locate', 'mdfind', 'rsync', 'tar', 'zip', 'cp', 'get-childitem', 'gci', 'dir', 'select-string'])
/** programs that remove (Clear-Content empties every file it matches) */
const REMOVERS = new Set(['rm', 'rmdir', 'unlink', 'trash', 'shred', 'remove-item', 'ri', 'del', 'erase', 'rd', 'clear-content', 'clc'])
/** a program by its own path in these places is a system program, not a path the run leaves to */
const SYSTEM_BINS = ['/bin/', '/usr/bin/', '/usr/local/bin/', '/opt/homebrew/bin/', '/usr/sbin/', '/sbin/']
/** words that are a device the run may write to (a discard) */
const DEVICES = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/stdin'])
/** a web address (#1150's rule: a scheme of two or more letters, so never a drive such as C:// or a provider X://) */
const WEB_URL = /^(?:https?|ssh|git|ftp|wss?):\/\/[^\s]+$/i
/** variables whose value changes where a line looks for programs, folders or code: an assignment to one is 'form' */
const DANGER_VAR = /^(CDPATH|HOME|PATH|ENV|BASH_ENV|ZDOTDIR|SHELLOPTS|BASHOPTS|PROMPT_COMMAND|IFS|LD_\w*|DYLD_\w*|GIT_\w*|NODE_OPTIONS|PYTHONPATH|PYTHONSTARTUP|PERL5OPT|RUBYOPT)$/i
const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s

const base = (w: string) => w.split(/[\\/]/).pop()!.replace(/\.exe$/i, '').toLowerCase()

/** wrappers that run the command after them, with the options that take a value */
const WRAPPERS: Record<string, { valued: RegExp; positional?: number }> = {
  env: { valued: /^-(u|C|P|S)$|^--(unset|chdir|split-string)$/ },
  timeout: { valued: /^-(s|k)$|^--(signal|kill-after)$/, positional: 1 },
  nice: { valued: /^-n$|^--adjustment$/ },
  nohup: { valued: /^$/ },
  sudo: { valued: /^-(u|g|h|p|r|t|C|D|U)$/ },
  stdbuf: { valued: /^-(i|o|e)$/ },
  command: { valued: /^$/ },
  builtin: { valued: /^$/ },
  exec: { valued: /^-a$/ },
  time: { valued: /^-(o|f)$|^--(output|format)$/ },
  caffeinate: { valued: /^-(t|w)$/ },
}

/**
 * One command's words with its leading assignments and wrappers (env, timeout, nice, nohup, sudo, stdbuf, command,
 * builtin, exec, time and their options) taken off: `prog` and its words, the assignments, and whether a wrapper
 * itself carries code (`env -S`, `exec` with no command, …: 'form').
 */
function core(words: readonly string[]): { words: string[]; assigns: { name: string; value: string }[]; form: boolean } {
  let w = [...words]
  const assigns: { name: string; value: string }[] = []
  for (let guard = 0; guard < 30 && w.length; guard++) {
    const a = ASSIGN.exec(w[0]!)
    if (a) { assigns.push({ name: a[1]!, value: a[2]! }); w = w.slice(1); continue }
    const wrap = WRAPPERS[base(w[0]!)]
    if (!wrap) break
    if (base(w[0]!) === 'env' && w.slice(1).some((x) => /^-(S|-split-string)/.test(x))) return { words: w, assigns, form: true }
    let i = 1
    while (i < w.length && w[i]!.startsWith('-') && w[i] !== '--') i += wrap.valued.test(w[i]!) ? 2 : 1
    if (w[i] === '--') i++
    // env's own assignments, timeout's duration
    while (base(w[0]!) === 'env' && i < w.length && ASSIGN.test(w[i]!)) { const a2 = ASSIGN.exec(w[i]!)!; assigns.push({ name: a2[1]!, value: a2[2]! }); i++ }
    i += wrap.positional ?? 0
    w = w.slice(i)
  }
  return { words: w, assigns, form: false }
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh', 'pwsh', 'powershell'])

/**
 * Programs that run code this app cannot see in the line (it would decide on words that are not the ones run): shells
 * with -c or reading their code from the input (`| sh`, `sh < f`, `bash -s`), `.`/source, eval, interpreters with inline
 * code or none at all (`| python3`), awk, xargs, find -exec, PowerShell's Invoke-Expression and -Command, cmd /c. Such a
 * line is 'form': never run on a verdict. (Not every way: `vim -c`, `sed e`, a pager … are the review's to judge, as in
 * Claude Code.)
 */
function runsInlineCode(words: readonly string[]): boolean {
  const prog = base(words[0] ?? '')
  const rest = words.slice(1).map((w) => w.toLowerCase())
  const flag = (re: RegExp) => rest.some((w) => re.test(w))
  const args = rest.filter((w) => !w.startsWith('-'))
  if (prog === '.' || prog === 'source') return true
  if (SHELLS.has(prog)) {
    // (PowerShell started from a line: whatever it runs is not in the words this app reads)
    if (prog === 'pwsh' || prog === 'powershell') return true
    return flag(/^-[a-z]*[cs][a-z]*$/) || flag(/^--command/) || args.length === 0
  }
  if (['eval', 'awk', 'gawk', 'nawk', 'mawk', 'xargs', 'parallel', 'iex', 'invoke-expression', 'invoke-command', 'start-process', 'saps'].includes(prog)) return true
  if (/^python[0-9.]*$/.test(prog) || prog === 'py' || prog === 'pythonw') return flag(/^-[a-z]*c[a-z]*$/) || (args.length === 0 && !flag(/^(-m|-v|--version|-h|--help)$/))
  if (['node', 'nodejs', 'deno', 'bun'].includes(prog)) return flag(/^(-e|-p|--eval|--print|-pe|-ep|-)$/) || (prog === 'deno' && rest[0] === 'eval') || rest.length === 0
  if (['perl', 'ruby', 'php', 'lua', 'r', 'rscript', 'osascript', 'tclsh', 'irb'].includes(prog)) return flag(/^-[a-z]*[eErc][a-z]*$/) || (args.length === 0 && !flag(/^(-v|--version|-h|--help)$/))
  if (prog === 'find') return flag(/^-(exec|execdir|ok|okdir)$/)
  if (prog === 'cmd') return flag(/^\/[ck]$/)
  return false
}

/** git's options before the subcommand that take a value (`git -C dir clean`, `git -c k=v clean`) */
const GIT_VALUED = /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env|--super-prefix|--list-cmds|--attr-source)$/
/** the git subcommand after git's own options */
export function gitSubOf(words: readonly string[]): string {
  let i = 1
  while (i < words.length && words[i]!.startsWith('-')) i += GIT_VALUED.test(words[i]!) ? 2 : 1
  return words[i] ?? ''
}

/** A glob segment that matches (nearly) every name in its folder: what is left after the bracket classes, `*` and `?`
 * are taken out is nothing or a dot (`*`, `?*`, `???*`, `[a-z]*`, `[[:alnum:]]*`, `.*`, `*.*`) */
const matchesAll = (seg: string) => /[*?[]/.test(seg) && seg.replace(/\[\[:[a-z]+:\]\]|\[[^\]]*\]/g, '').replace(/[*?.]/g, '') === ''

/** removes everything in a folder by what the program does, whatever its targets: git clean, find -delete, rsync --delete */
function removesAllByProgram(words: readonly string[]): boolean {
  const prog = base(words[0] ?? '')
  const rest = words.slice(1)
  if (prog === 'git') return gitSubOf(words) === 'clean'
  if (prog === 'find') return rest.includes('-delete')
  if (prog === 'rsync') return rest.some((w) => /^--(delete|del|remove-source-files)/.test(w))
  return false
}

/** the `=`, `:` or `,` separated pieces of a word that hold `..` as a path segment (`../x`, `x/..`, `--out=../x`); never
 * a git range or a count such as `main..feature`, `origin/main..HEAD`, `a...b`, `1..10` (no segment is `..`) */
const dotDotPieces = (raw: string): string[] => raw.split(/[=:,]/).filter((piece) => piece.split(/[\\/]/).includes('..'))

/** a word reaches outside the folder by its letters alone:
 * - `~` as the home folder: at the start of the word or after `=` or `:` (`~`, `~/x`, `~user`, `--path=~/x`,
 *   `PATH=a:~/b`); never a git revision such as `HEAD~3`, `main~1`, `@{u}~2`;
 * - the home folder's names, a glob at the start of a path segment that can match `..` (`.?`, `.[`, `.*`: bash 5.1 and
 *   older match `..` with `.*`), an absolute path anywhere in it (after `=`, `:`, `,`, `@`, a quote, a bracket or an
 *   option letter), a backslash path on Windows, a PowerShell drive or provider. */
function leavesByLetters(raw: string, i: number, ps: boolean, win: boolean): boolean {
  if (/(^|[=:])~/.test(raw)) return true
  if (/home|userprofile|homedrive|homepath|appdata|programdata|systemroot|windir/i.test(raw) && /[$%]/.test(raw)) return true
  if (/\$\{?HOME\b|\$env:|%[A-Za-z_]+%/i.test(raw)) return true
  if (/(^|[\\/=:,])\.[?[*]/.test(raw)) return true
  if (i === 0) return false
  if (DEVICES.has(raw) || (win && /^\$null$/i.test(raw))) return false
  if (WEB_URL.test(raw)) return false
  if (/(^|[=:,@'"(\[{]|^-[A-Za-z]+)\//.test(raw)) return true
  if ((win || ps) && (/(^|[=,'"(])\\/.test(raw) || /^[A-Za-z]:/.test(raw) || /(^|[=,'"(])[A-Za-z][\w-]*:(?![\\/]{2}[\w.-])/.test(raw) || raw.includes('::'))) return true
  // (a drive letter such as C: anywhere on Windows)
  if (win && /[A-Za-z]:[\\/]/.test(raw)) return true
  return false
}

/** the deepest existing folder of `abs` resolved through links (null: none can be read) */
function realPrefix(abs: string, P: typeof posix): string | null {
  let cur = abs
  for (let n = 0; n < 64; n++) {
    try { lstatSync(cur); return realpathSync(cur) } catch { /* not there: one up */ }
    const up = P.dirname(cur)
    if (up === cur) return null
    cur = up
  }
  return null
}

/** folder changes: the floors follow one only as the line's first command, joined by `&&` (see autoFloor) */
const CHANGES_FOLDER = /^(cd|pushd|chdir|set-location|sl|push-location|popd|pop-location)$/

/** one command of a line: its words, the separator before it and after it */
interface Cmd { words: string[]; before: string | null; after: string | null; pipedIn: boolean; stdinFile?: boolean }

/**
 * The floor of one line in `folder` (the run's real start folder), or null: none. A best-effort net, not the judge:
 * a line it does not catch goes to the review, which decides, as Claude Code's classifier does. POSIX lines through the
 * rules' own tokenizer (every word, redirect targets included), PowerShell lines through its reader; a line either
 * cannot read is 'form'. A `cd` is followed only as the first command, joined by `&&` (not backgrounded), to an
 * existing real folder inside the chat's folder named with no `..` and through no link; any other folder change
 * leaves. Any doubt counts as leaving.
 */
export function autoFloor(command: string, folder: string, home: string, shell: TermShell, platform: NodeJS.Platform = process.platform): AutoFloor | null {
  const win = platform === 'win32'
  const ps = shell === 'powershell'
  const P = win ? win32 : posix
  const native = platform === process.platform
  const fold = (p: string) => (win ? p.toLowerCase() : p)
  const inside = (abs: string, root: string) => {
    const a = fold(abs), r = fold(root)
    return a === r || a.startsWith(r.endsWith(P.sep) ? r : r + P.sep)
  }
  if (folder === home || homeOrAbove(folder, home) || (win && inside(home, folder))) return 'no-folder'
  let realFolder = folder
  if (native) { try { realFolder = realpathSync(folder) } catch { /* as given */ } }
  const cmds: Cmd[] = []
  if (ps) {
    const st = psLine(command)
    if (!st) return 'form'
    st.forEach((pipe, si) => pipe.forEach((words, k) => cmds.push({ words: words.map((w) => w.value), before: k > 0 ? '|' : si > 0 ? ';' : null, after: k < pipe.length - 1 ? '|' : si < st.length - 1 ? ';' : null, pipedIn: k > 0 })))
  } else {
    const toks = tokenize(command)
    if (!toks) return 'form'
    let cur: Cmd = { words: [], before: null, after: null, pipedIn: false }
    for (const t of toks) {
      if (t.t === 'w') cur.words.push(t.w.value)
      // (a redirect that feeds the program a file: a shell or interpreter then runs that file's code)
      else if (t.t === 'redir' && t.op.startsWith('<')) cur.stdinFile = true
      else if (t.t === 'op') {
        cur.after = t.op
        if (cur.words.length) cmds.push(cur)
        cur = { words: [], before: t.op, after: null, pipedIn: t.op === '|' || t.op === '|&' }
      }
    }
    if (cur.words.length) cmds.push(cur)
  }
  /** where the line is now (a followed cd moves it) */
  let cwd = realFolder
  /** the last resolveInside named an existing path itself (not only an existing folder above it) */
  let lastExact = true
  /** the real folder a relative word names now, or null: outside the folder (or it cannot be told). A `..` is taken
   * the way the system takes it: after the folder before it is resolved through its links */
  const resolveInside = (v: string): string | null => {
    if (!native) { lastExact = true; const abs = P.resolve(cwd, v); return inside(abs, folder) || inside(abs, realFolder) ? abs : null }
    let cur = cwd
    for (const seg of v.split(/[\\/]/)) {
      if (!seg || seg === '.') continue
      if (seg === '..') {
        const real = realPrefix(cur, P)
        if (real === null) return null
        cur = P.dirname(real)
      } else cur = P.join(cur, seg)
    }
    const real = realPrefix(cur, P)
    lastExact = real !== null && (() => { try { return realpathSync(cur) === real } catch { return false } })()
    return real !== null && inside(real, realFolder) ? real : null
  }
  /** an existing real folder: every part a folder, none a link (native only) */
  const realDir = (abs: string): boolean => {
    if (!native) return true
    try { return realpathSync(abs) === abs && lstatSync(abs).isDirectory() } catch { return false }
  }
  for (let n = 0; n < cmds.length; n++) {
    const c = cmds[n]!
    const k = core(c.words)
    if (k.form) return 'form'
    // an assignment to a variable that changes where programs, folders or code come from: 'form'; the other values are
    // read as words below
    if (k.assigns.some((a) => DANGER_VAR.test(a.name))) return 'form'
    if (c.words.some((w, i) => i === 0 && /^(export|declare|typeset|readonly|local|set|setenv|unset)$/.test(base(w))) && c.words.slice(1).some((w) => DANGER_VAR.test((ASSIGN.exec(w)?.[1]) ?? w))) return 'form'
    const words = k.words
    if (!words.length) continue
    if (runsInlineCode(words)) return 'form'
    if (removesAllByProgram(words)) return 'critical-remove'
    const prog = base(words[0]!)
    if (c.stdinFile && (SHELLS.has(prog) || /^(python[0-9.]*|py|perl|ruby|php|lua|node|nodejs|deno|bun|osascript|tclsh)$/.test(prog))) return 'form'
    if (CHANGES_FOLDER.test(prog)) {
      // followed only as the first command, joined by `&&`, to an existing real folder inside, named with no `..`
      const args = words.slice(1).filter((w) => !/^-(L|P|e|@|LiteralPath|Path)$/i.test(w))
      if (ps || n !== 0 || c.after !== '&&' || /^(popd|pop-location)$/.test(prog) || args.length !== 1 || args[0] === '-') return 'leaves-folder'
      const to = args[0]!
      if (leavesByLetters(to, 1, ps, win) || to.split(/[\\/]/).includes('..') || /[*?[]/.test(to)) return 'leaves-folder'
      const abs = P.resolve(cwd, to)
      if (!inside(abs, realFolder) || !realDir(abs)) return 'leaves-folder'
      cwd = abs
      continue
    }
    // a PowerShell remover fed by a pipe (`gci | Remove-Item`): it removes whatever came in
    if (REMOVERS.has(prog) && c.pipedIn && !words.slice(1).some((w) => !w.startsWith('-'))) return 'critical-remove'
    const scan = [...k.assigns.map((a) => a.value), ...words]
    const off = k.assigns.length
    for (let i = 0; i < scan.length; i++) {
      const raw = scan[i]!
      const at = i - off // the word's place in the command (assignment values come first, below zero)
      if (at === 0 && SYSTEM_BINS.some((b) => raw.startsWith(b)) && !raw.includes('..')) continue
      if (leavesByLetters(raw, at < 0 ? 1 : at, ps, win)) {
        if (WALKERS.has(prog) && (/^~[\\/]?$/.test(raw) || /^\$\{?HOME\}?[\\/]?$/.test(raw) || /^\$env:USERPROFILE\\?$/i.test(raw))) return 'home-walk'
        if (REMOVERS.has(prog) && /^~|HOME|USERPROFILE|^[\\/]$|^[A-Za-z]:[\\/]?$/i.test(raw)) return 'critical-remove'
        return 'leaves-folder'
      }
      if (WEB_URL.test(raw) || DEVICES.has(raw)) continue
      // `..` path pieces (a program's own path too): resolved from where the line is, through links
      const dots = dotDotPieces(raw)
      if (dots.some((piece) => resolveInside(piece) === null)) return 'leaves-folder'
      if (at === 0) continue
      // a plain relative word: what it names now, through any link on the way, must stay inside the folder
      const v = raw.replace(/^--?[A-Za-z][\w-]*=/, '')
      if (!v || v.startsWith('-')) continue
      // a remover's target: its folder (before a glob segment that matches everything) resolved from where the line is
      if (REMOVERS.has(prog)) {
        const segs = v.split(/[\\/]/)
        const g = segs.findIndex((s) => /[*?[]/.test(s))
        if (g >= 0) {
          const dir = segs.slice(0, g).join('/') || '.'
          const real = resolveInside(dir)
          if (real === null) return 'leaves-folder'
          if (matchesAll(segs[g]!) && g === segs.length - 1 && lastExact && fold(real) === fold(realFolder)) return 'critical-remove'
          continue
        }
      }
      const real = resolveInside(v)
      if (real === null) return 'leaves-folder'
      if (REMOVERS.has(prog) && lastExact && fold(real) === fold(realFolder)) return 'critical-remove'
    }
  }
  return null
}

/** Step 4: does an "allowed" verdict run with no click? Only in this computer's own 자동, with no floor, no received
 * code, no pull-then-run line, and a call that names its person. Anything missing: the run card. */
export function verdictRuns(o: { mode: TermAutoMode; verdict: boolean; floor: AutoFloor | null; pulled: boolean; gitLine: boolean; unchecked: boolean }): boolean {
  return o.mode === 'auto' && o.verdict && o.floor === null && !o.pulled && !o.gitLine && !o.unchecked
}

/**
 * The remotes of a repository's .git/config text, for the review's environment lines: each `url` of a `[remote "…"]`
 * section, with any user and password of an http(s) address taken out (a token can sit there), at most 10. Read as
 * text, never by running git.
 */
export function remotesOf(config: string): string[] {
  const out: string[] = []
  let inRemote = false
  for (const line of config.split(/\r?\n/)) {
    const sec = /^\s*\[([^\]]+)\]\s*$/.exec(line)
    if (sec) { inRemote = /^remote\s+"[^"]*"$/.test(sec[1]!.trim()); continue }
    if (!inRemote) continue
    const m = /^\s*url\s*=\s*(.+?)\s*$/.exec(line)
    if (!m) continue
    let url = m[1]!.replace(/^"(.*)"$/, '$1')
    url = url.replace(/^(https?:\/\/)[^/@\s]*@/i, '$1')
    if (url && !/\s/.test(url) && !out.includes(url)) out.push(url)
    if (out.length >= 10) break
  }
  return out
}

/** a path segment as Claude Code compares it (2.1.337's protected-path check): lower case, dotless ı and long ſ folded,
 * zero-width and bidi characters taken out, trailing dots and spaces trimmed (Windows drops them) */
export function foldSegment(seg: string): string {
  return seg.toLowerCase().replace(/\u0131/g, 'i').replace(/\u017f/g, 's').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').replace(/[. ]+$/, '')
}

/** folders a write never goes into (any letter case): git's own and the packages' */
const NEVER_DIRS = new Set(['.git', 'node_modules'])
/**
 * Protected folders and files: Claude Code's Edit protected list (2.1.337: its protected config folders and files,
 * read from the binary) and the CI, hook and wrapper files that run on someone else's computer or the next build.
 * Matched on the folded segments. In 자동 a write here is never made on a verdict: it waits for the person's click in
 * the run card (main/terminal.ts aiWrite).
 */
// (and git's own names at any depth, as Claude Code's list has them: a bare repository or a worktree's git folder)
const PROTECTED_DIRS = new Set(['.githooks', '.husky', '.vscode', '.idea', '.claude', '.claude-science', '.cargo', '.devcontainer', '.yarn', '.mvn', '.docker', '.circleci', '.buildkite', '.gitlab', '.github', 'hooks', 'config', 'head', 'objects', 'refs'])
const PROTECTED_FILES = new Set(['.gitconfig', '.gitmodules', '.gitattributes', '.gitignore', '.lfsconfig', '.mailmap', '.bashrc', '.bash_profile', '.zshrc', '.zprofile',
  '.profile', '.zshenv', '.zlogin', '.zlogout', '.bash_login', '.bash_aliases', '.bash_logout', '.envrc', '.ripgreprc', '.mcp.json', '.claude.json', '.npmrc',
  '.pnp.cjs', '.pnp.loader.mjs', '.pnp.js', '.pnp.data.json', '.pnpmfile.cjs', 'bunfig.toml', '.bunfig.toml', '.bazelrc', '.bazelversion', '.bazeliskrc',
  '.pre-commit-config.yaml', 'lefthook.yml', '.lefthook.yml', 'lefthook.yaml', '.lefthook.yaml', 'lefthook-local.yml', '.huskyrc', '.huskyrc.json', '.huskyrc.js',
  'gradle-wrapper.properties', 'maven-wrapper.properties', '.devcontainer.json', 'pyrightconfig.json', 'gradlew', 'gradlew.bat', 'mvnw', 'mvnw.cmd',
  '.gitlab-ci.yml', '.travis.yml', 'azure-pipelines.yml', 'bitbucket-pipelines.yml', 'jenkinsfile', 'appveyor.yml', '.drone.yml', 'cloudbuild.yaml', 'buildkite.yml'])
const PROTECTED_FILE_RE = /^(\.yarnrc.*|\.lintstagedrc.*|lint-staged\.config\..*|\.huskyrc\..*|lefthook\..*|\.pre-commit-hooks\.yaml)$/
/** `.config/git` and `.docker/config.json` style pairs (Claude Code's list) */
const PROTECTED_PAIRS = [['.config', 'git'], ['.docker', 'config.json']]

/** Is `rel` (relative to the chat's folder) a protected path (any letter case)? */
export function writeProtected(rel: string): boolean {
  const segs = rel.split(/[\\/]/).filter(Boolean).map(foldSegment)
  if (segs.slice(0, -1).some((s) => PROTECTED_DIRS.has(s)) || PROTECTED_DIRS.has(segs.at(-1) ?? '')) return true
  const last = segs.at(-1) ?? ''
  if (PROTECTED_FILES.has(last) || PROTECTED_FILE_RE.test(last)) return true
  return PROTECTED_PAIRS.some(([a, b]) => segs.some((s, i) => s === a && segs[i + 1] === b))
}

/** Why a terminal_write is refused before any question (outside the folder, git's or the packages' folders in any
 * letter case, a Windows name that can stand for another file), or null. `rel` is relative to the chat's folder. */
export function writeRefused(rel: string, folder: string, home: string, platform: NodeJS.Platform = process.platform): string | null {
  const P = platform === 'win32' ? win32 : posix
  if (folder === home || homeOrAbove(folder, home)) return 'this chat has no folder on the computer, only the home folder'
  if (!rel || rel.length > 1000 || /[\u0000-\u001f\u007f]/.test(rel)) return 'not a file name'
  if (P.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.startsWith('~') || rel.startsWith('/') || rel.startsWith('\\')) return 'the path must be relative to the chat\'s folder'
  const parts = rel.split(/[\\/]/)
  if (parts.some((p) => p === '..' || p === '' || p === '.')) return 'the path leaves the chat\'s folder'
  // Windows (and any file system that folds like it): a ':' (another drive, an alternate data stream), a short 8.3 name
  // (GIT~1), a name with trailing dots or spaces, a reserved device name
  if (parts.some((p) => p.includes(':') || /~\d/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(p) || /[<>"|?*]/.test(p))) return 'not a file name this app writes'
  if (parts.map(foldSegment).some((p) => NEVER_DIRS.has(p))) return 'files inside .git and node_modules are not written'
  return null
}

/** Does writing `rel` in `folder` go through the folder's own .git (any name a case-folding or 8.3 file system maps to
 * it)? By device and inode of each existing parent against lstat(<folder>/.git). */
export function throughGitDir(folder: string, rel: string, P: typeof posix = posix): boolean {
  let git: { dev: number; ino: number }
  try { const st = lstatSync(P.join(folder, '.git')); git = { dev: st.dev, ino: st.ino } } catch { return false }
  let cur = folder
  for (const seg of rel.split(/[\\/]/).filter(Boolean)) {
    cur = P.join(cur, seg)
    try { const st = lstatSync(cur); if (st.dev === git.dev && st.ino === git.ino) return true } catch { return false }
  }
  return false
}
