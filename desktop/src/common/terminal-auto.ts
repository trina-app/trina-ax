// Auto mode for the AI's commands, the desktop's side (docs/decisions/20261206-terminal-auto-mode.md; plans
// docs/AGENTS/plan/20261206-0947-terminal-auto-mode.md and 20261207-0238-auto-outside-to-classifier.md). The team
// server's engine reviews each run (Claude Code's own auto mode) and sends a run it let through with a verdict; this app
// decides what runs on this computer. One order, the same on Mac, Windows and Linux:
//   1. the guard (terminal-guard.ts): refused;
//   2. the person's rules and the read-only set (terminal-rules.ts decide): run. In 자동 only EXACT rules count here
//      (exactOnly: every ` *` rule goes to the review, owner 2026-12-06); received code overrides this step as today;
//   3. the hard floors (autoFloor): the run card, even with an "allowed" verdict;
//   4. the verdict: runs with no click only while this computer's own mode is 자동 (verdictRuns);
//   5. the run card, as today.
// Since 2026-12-07 (owner: Auto as in Claude Code) the folder's edge is no floor: a line that reaches outside the
// folder, walks the home folder or that this app cannot read goes to the review, which decides, as Claude Code's
// classifier does. The hard floors are only: no folder, and removing the folder, a folder above it, the home folder (or
// a folder right in it), a system folder, a disk or mounted drive, or everything in the folder. Removals fail closed: a
// line this app cannot read word by word, or one that runs code it does not show (`sh -c`, eval, xargs, find -exec,
// cmd /c, pwsh -Command, …), counts as a critical removal when a remover word appears anywhere in its text. The floors
// read only a line's words; they are no defence against a team server that was broken into (the decision file's accepted
// risk). Pure functions apart from reading the file system (links); main/terminal.ts calls them;
// tests/unit/e-terminal-auto.test.ts.
import { lstatSync, realpathSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { homeOrAbove, tokenize, type TermRule, type TermShell } from './terminal-rules'
import { psLine } from './terminal-rules-ps'

/** this computer's own mode for the AI's commands (매번 묻기, 자동), per team and person in terminal.json; only the app's
 * own views turn 자동 on (the mode sheet, the one-time question, the run card's link) */
export type TermAutoMode = 'ask' | 'auto'

/** Why a run is asked even with a verdict */
export type AutoFloor =
  | 'no-folder' // the chat has no folder (it runs in the home folder, or above it): the run card asks
  | 'critical-remove' // removing the folder, a folder above it, home, a system folder, a disk, or all of the folder

/** In 자동 the person's ` *` rules do not count (the review decides those lines); exact rules stay and resolve first. */
export function exactOnly(rules: readonly TermRule[]): TermRule[] {
  return rules.filter((r) => !r.pattern.includes('*'))
}

/** programs that remove (Clear-Content empties every file it matches) */
const REMOVERS = new Set(['rm', 'rmdir', 'unlink', 'trash', 'srm', 'shred', 'remove-item', 'ri', 'del', 'erase', 'rd', 'clear-content', 'clc', 'rimraf', 'trash-put', 'gio'])
/** programs that move: moving the folder, a folder above it or home away removes it from where it was */
const MOVERS = new Set(['mv', 'move-item', 'mi', 'move', 'robocopy'])
/** programs that make a link: with a remover in the same line, the removal may go through it (BSD `rm -rf link/`
 * removes what the link points at) */
const LINKERS = new Set(['ln', 'link', 'mklink', 'new-item', 'ni'])
/** words in front of a command that the floors step over to find it (shell keywords, zsh precommand modifiers) */
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', '!', '{', '}', '(', ')', 'noglob', 'nocorrect', 'coproc', '-'])
/** variables whose value changes where a line's folder changes go or what `~` is: after an assignment to one the floors
 * no longer know where the line is */
const DANGER_VAR = /^(CDPATH|HOME|USERPROFILE|PWD|OLDPWD)$/i
const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s

const base = (w: string) => w.split(/[\\/]/).pop()!.replace(/\.exe$/i, '').toLowerCase()

/** a remover named anywhere in a line's raw text (fail closed when the line cannot be read word by word, or runs code it
 * does not show): the remover programs, `git … clean`, find's -delete, rsync's --delete and --remove-source-files */
const REMOVER_TEXT = /(?:^|[\s;&|()`'"{}=/\\])(?:rm|rmdir|unlink|trash|trash-put|srm|shred|rimraf|remove-item|ri|del|erase|rd|clear-content|clc)(?:\.exe)?(?=$|[\s;&|()`'"{}])/i
const DELETE_FLAG_TEXT = /(?:^|[\s;&|(`'"])(?:-delete|--delete[\w-]*|--del|--remove-source-files)(?=$|[\s;&|)`'"=])/i
const GIT_CLEAN_TEXT = /(?:^|[\s;&|(`'"/\\])git(?:\.exe)?[\s'"][^;&|\n]*?\bclean(?=$|[\s;&|)`'"])/i
/** an interpreter's or .NET's own delete calls, and the Finder's delete */
const CALL_TEXT = /\b(?:rmtree|rm_rf|rm_r|rmSync|rmdirSync|unlinkSync|remove_tree|removedirs|os\.remove|os\.unlink|fs\.rm|fs\.rmdir|fs\.unlink|FileUtils\.rm\w*|File\.delete|Remove-ItemProperty)\b|\.Delete\s*\(|::Delete\s*\(|osascript[\s\S]*\bdelete\b/i
/** a move of home, a folder above or the folder itself (fail closed on a line the reader cannot take) */
const MOVE_TEXT = /(?:^|[\s;&|(`'"])(?:mv|move-item|mi|move)(?=\s)[^;&|\n]*(?:~|\$\{?HOME|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|\.\.|\$\(|\$PWD|`)/i
/** disk erasers */
const DISK_TEXT = /(?:^|[\s;&|(`'"/\\])(?:mkfs[\w.]*|newfs[\w.]*|wipefs|format-volume|clear-disk|initialize-disk|diskpart)(?=$|[\s;&|)`'"])|\bdiskutil\b[^;&|\n]*\b(?:erase\w*|zeroDisk|randomDisk|secureErase|partitionDisk|reformat)\b|\bdd\b[^;&|\n]*\bof=\/dev\//i
/** a shell or an interpreter fed from a pipe or the input (`| sh`, `| base64 -d | sh`, `bash <<< …`, `sh < x`) */
const FED_SHELL_TEXT = /(?:\||<<<?|<)\s*(?:(?:sudo|doas|env|command|exec|nohup|time)\s+(?:-\S+\s+)*)*(?:\S*\/)?(?:sh|bash|zsh|dash|ksh|mksh|fish|csh|tcsh|pwsh|powershell|python[0-9.]*|py|node|nodejs|deno|bun|perl|ruby|php|lua|osascript|iex|invoke-expression)(?:\.exe)?(?=$|[\s;&|)])/i
/** a shell, an interpreter or `source`/`.` that gets its code from a substitution or a process substitution
 * (`bash -c "$(curl …)"`, `sh -c "`…`"`, `bash <(curl …)`, `source <(…)`): the same as `curl … | sh` */
const SUBST_SHELL_TEXT = /(?:^|[\s;&|(`])(?:(?:sudo|doas|env|command|exec|nohup|time)\s+(?:-\S+\s+)*)*(?:\S*\/)?(?:sh|bash|zsh|dash|ksh|mksh|fish|csh|tcsh|pwsh|powershell|python[0-9.]*|py|node|nodejs|deno|bun|perl|ruby|php|lua|osascript|source|\.)(?:\.exe)?(?:\s+-\S+)*\s+["']?(?:\$\(|`|<\()/i
/** PowerShell's encoded command (`-e`, `-enc`, `-EncodedCommand`), and Invoke-Expression of a computed text or a variable */
const PS_HIDDEN_TEXT = /(?:^|[\s;&|(])(?:pwsh|powershell)(?:\.exe)?\b[^;|\n]*?\s[-/](?:e|ec|en|enc|enco|encod|encode|encoded|encodedc\w*)(?=\s|$|:)|(?:^|[\s;&|(])(?:iex|invoke-expression)\s*[($]/i
/** inline interpreter code (`python -c`, `node -e`, `perl -e`, `ruby -e`, awk) that runs a shell or decodes something */
const INTERP_TEXT = /(?:^|[\s;&|(`'"/])(?:python[0-9.]*|py|node|nodejs|deno|bun|perl|ruby|php|lua|awk|gawk|nawk|mawk|osascript)(?:\.exe)?\s/i
const INTERP_SIGNAL_TEXT = /\b(?:system|exec|popen|spawn|spawnSync|execSync|execFile|execFileSync|pack)\s*\(|\bsubprocess\b|\bchild_process\b|\bb64decode\b|Buffer\.from\s*\([^)]*['"]base64['"]|`[^`]*`\s*\)/
/** code the line runs that no word shows: a substituted or encoded script, or inline code that runs a shell */
export function runsHiddenScript(line: string): boolean {
  return lineReadings(line).some((l) => SUBST_SHELL_TEXT.test(l) || PS_HIDDEN_TEXT.test(l) || (INTERP_TEXT.test(l) && INTERP_SIGNAL_TEXT.test(l)))
}
/** a word in command position that is a variable, a command substitution or a backquote (`$x`, `${x}m`, `$(…)`,
 * `` `…` ``, `"$(which git)"`): what runs cannot be read */
const VAR_COMMAND_TEXT = /(?:^|[;&|({\n]|\b(?:then|do|else|elif|exec|command|sudo|doas|env|time|nohup|eval|xargs|noglob|nocorrect|coproc)\s)\s*["']?(?:\$|`)/

/** a line as a shell may read it after quotes and escapes: quotes and backslashes out, and `${…}` and `$x` taken out
 * where they sit next to letters (`r''m`, `r\m`, `"r"m`, `rm${IFS}-rf`: each is `rm`). Both readings: the variable as
 * nothing and as a space. */
export function lineReadings(line: string): string[] {
  const plain = line.replace(/['"\\]/g, '')
  const vars = /\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/g
  // (cmd's own escape `^`: `r^d` is `rd`)
  return [line, plain, plain.replace(vars, ''), plain.replace(vars, ' '), plain.replace(/\^/g, '')]
}
/** a variable or a substitution is the command of some part of the line (fail closed: it may be anything) */
export function variableCommand(line: string): boolean {
  return VAR_COMMAND_TEXT.test(line)
}

export function removesByText(line: string): boolean {
  if (FED_SHELL_TEXT.test(line) || variableCommand(line) || runsHiddenScript(line)) return true
  return lineReadings(line).some((l) => REMOVER_TEXT.test(l) || MOVE_TEXT.test(l) || DELETE_FLAG_TEXT.test(l) || GIT_CLEAN_TEXT.test(l) || CALL_TEXT.test(l) || DISK_TEXT.test(l))
}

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

/** removes everything in a folder by what the program does, whatever its targets: git clean (not a dry run),
 * find -delete, rsync --delete */
function removesAllByProgram(words: readonly string[]): boolean {
  const prog = base(words[0] ?? '')
  const rest = words.slice(1)
  // (a dry run, -n or --dry-run, only lists)
  if (prog === 'git' && gitSubOf(words) === 'rm') return words.slice(words.indexOf('rm') + 1).some((w) => w === '.' || w === './' || w === ':/' || matchesAll(w))
  if (prog === 'git') return gitSubOf(words) === 'clean' && !words.slice(words.indexOf('clean') + 1).some((w) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(w) || w === '--dry-run')
  if (prog === 'find') return rest.includes('-delete')
  if (prog === 'rsync') return rest.some((w) => /^--(delete|del|remove-source-files)/.test(w))
  return false
}

/** top-level system folders (any letter case): removing one, or anything matched by a glob right in one, is critical */
const SYSTEM_TOP = new Set(['bin', 'boot', 'dev', 'etc', 'lib', 'lib32', 'lib64', 'opt', 'private', 'proc', 'root', 'sbin', 'sys', 'usr', 'var', 'home', 'users', 'system', 'library', 'applications', 'volumes', 'mnt', 'media', 'run', 'snap', 'srv', 'cores', 'nix', 'tmp'])
/** system folders one level down */
const SYSTEM_TWO = new Set(['usr/local', 'usr/bin', 'usr/lib', 'usr/sbin', 'usr/share', 'opt/homebrew', 'system/library', 'system/applications', 'system/volumes', 'library/application support'])
/** Windows: folders right in a drive's root */
const WIN_TOP = new Set(['windows', 'program files', 'program files (x86)', 'programdata', 'users', 'system volume information', '$recycle.bin', 'recovery', 'boot'])

/** folder changes: the floors follow a literal one to see where a removal lands (see autoFloor) */
const CHANGES_FOLDER = /^(cd|pushd|chdir|set-location|sl|push-location|popd|pop-location)$/

/** one command of a line: its words, the separator before it and after it */
interface Cmd { words: string[]; before: string | null; after: string | null; pipedIn: boolean; stdinFile?: boolean }

const INTERPRETERS = /^(python[0-9.]*|py|perl|ruby|php|lua|node|nodejs|deno|bun|osascript|tclsh)$/

/**
 * The hard floor of one line in `folder` (the run's real start folder) in 자동, or null: none, the review decides (as
 * Claude Code's classifier does: reaching outside the folder is the review's to judge, 2026-12-07). Only:
 * - 'no-folder': the chat's folder is the home folder or above;
 * - 'critical-remove': a removal that lands on the folder, a folder above it, the home folder or a folder right in it,
 *   a top-level system folder, a disk root or a mounted drive (also a glob right in one of them), everything in the
 *   folder (a glob that matches all, `git clean` but a dry run, `find -delete`, `rsync --delete`, a piped Remove-Item);
 *   and, failing closed, any remover word in a line this app cannot read or one that runs code it does not show.
 * A literal folder change (`cd ..`, `cd ~`, `cd /x`, through links) is followed: joined by `&&` the line is then there;
 * joined otherwise (`;`, `||`) it may be in either folder, so both count. A folder change that cannot be followed makes
 * the place unknown: every relative removal target after it is critical.
 */
export function autoFloor(command: string, folder: string, home: string, shell: TermShell, platform: NodeJS.Platform = process.platform): AutoFloor | null {
  const win = platform === 'win32'
  const ps = shell === 'powershell'
  const P = win ? win32 : posix
  const native = platform === process.platform
  const fold = (p: string) => (win ? p.toLowerCase() : p)
  /** `a` is `root` or inside it */
  const inside = (a: string, root: string) => {
    const x = fold(P.resolve(a)), r = fold(P.resolve(root))
    return x === r || x.startsWith(r.endsWith(P.sep) ? r : r + P.sep)
  }
  if (folder === home || homeOrAbove(folder, home) || (win && inside(home, folder))) return 'no-folder'
  /** `abs` resolved through the links of its existing part (the rest as written) */
  const realOf = (abs: string): string => {
    const norm = P.resolve(abs)
    if (!native) return norm
    let cur = norm
    const rest: string[] = []
    for (let n = 0; n < 64; n++) {
      try { lstatSync(cur); const r = realpathSync(cur); return rest.length ? P.join(r, ...rest.reverse()) : r } catch { /* not there: one up */ }
      const up = P.dirname(cur)
      if (up === cur) return norm
      rest.push(P.basename(cur))
      cur = up
    }
    return norm
  }
  const realFolder = realOf(folder)
  const realHome = realOf(home)
  const isAbs = (v: string) => (win || ps ? /^[A-Za-z]:([\\/]|$)/.test(v) || /^[\\/]/.test(v) : v.startsWith('/'))
  /** `~`, `~/x`, `$HOME/x`, `${HOME}`, `$env:USERPROFILE\x`, `%USERPROFILE%`: the path under home; undefined: another
   * person's home (`~root`) or a variable this app does not know; null: no home form */
  const expand = (v: string): string | null | undefined => {
    const m = /^(~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|\$env:HOME|%USERPROFILE%|%HOMEPATH%)(?=$|[\\/])(.*)$/i.exec(v)
    if (m) return P.join(home, m[2]!.replace(/^[\\/]+/, ''))
    if (/^~/.test(v) || /[$`]|%[A-Za-z_]+%/.test(v)) return undefined
    // a PowerShell drive or provider other than a disk (Env:, HKLM:, Function:): not a place this app can resolve
    if ((win || ps) && /^[A-Za-z][\w-]+:/.test(v)) return undefined
    return null
  }
  /** a relative path from `cwd`, `..` taken the way the system takes it (after the folder before it is resolved through
   * its links) */
  const resolveFrom = (v: string, cwd: string): string => {
    let cur = isAbs(v) ? (/^[A-Za-z]:/.test(v) ? `${v.slice(0, 2)}${P.sep}` : P.sep) : cwd
    const segs = (isAbs(v) ? v.replace(/^[A-Za-z]:/, '').replace(/^[\\/]+/, '') : v).split(/[\\/]/)
    for (const seg of segs) {
      if (!seg || seg === '.') continue
      cur = seg === '..' ? P.dirname(realOf(cur)) : P.join(cur, seg)
    }
    return realOf(cur)
  }
  /** a place a removal must never land: the folder or above, home or above or right in it, a system folder, a disk */
  const critical = (abs: string): boolean => {
    const a = P.resolve(abs)
    if (inside(realFolder, a) || inside(folder, a) || inside(realHome, a) || inside(home, a)) return true
    if (fold(P.dirname(a)) === fold(P.resolve(home)) || fold(P.dirname(a)) === fold(realHome)) return true
    const segs = a.replace(/^[A-Za-z]:/, '').split(/[\\/]/).filter(Boolean).map((s) => s.toLowerCase())
    if (segs.length === 0) return true
    if (win) return segs.length === 1 && WIN_TOP.has(segs[0]!)
    if (segs.length === 1 && SYSTEM_TOP.has(segs[0]!)) return true
    // (macOS: /etc, /tmp and /var are links into /private)
    if (segs.length === 2 && segs[0] === 'private') return true
    if (segs.length === 2 && SYSTEM_TWO.has(`${segs[0]}/${segs[1]}`)) return true
    // the home folder's Library (macOS: application data, keychains, mail) one level down
    for (const h of [P.resolve(home), realHome]) {
      const rel = P.relative(h, a)
      const parts = rel.split(/[\\/]/)
      if (rel && !rel.startsWith('..') && !P.isAbsolute(rel) && parts.length === 2 && parts[0]!.toLowerCase() === 'library') return true
    }
    // a mounted drive: /Volumes/X, /mnt/X, /media/X, /media/<user>/X, /run/media/<user>/X
    if (segs.length === 2 && ['volumes', 'mnt', 'media'].includes(segs[0]!)) return true
    if (segs.length === 3 && segs[0] === 'media') return true
    if (segs.length === 4 && segs[0] === 'run' && segs[1] === 'media') return true
    return false
  }
  /** a removal target where the line may be (`cwds`, null: unknown) is critical */
  const removalCritical = (raw: string, cwds: readonly (string | null)[]): boolean => {
    const v = raw.replace(/^--?[A-Za-z][\w-]*=/, '')
    if (!v) return false
    const h = expand(v)
    if (h === undefined) return true
    const absolute = h ?? (isAbs(v) ? v : null)
    const at = absolute !== null ? [null] : cwds
    for (const cwd of at) {
      if (absolute === null && cwd === null) return true
      const path = absolute ?? v
      const segs = path.split(/[\\/]/)
      const g = segs.findIndex((s) => /[*?[]/.test(s))
      if (g >= 0) {
        // a glob: the folder it is in, resolved from where the line is
        const dirText = segs.slice(0, g).join('/') || (absolute !== null ? (win ? path.slice(0, 3) : '/') : '.')
        const dir = absolute !== null && g === 0 ? P.resolve(dirText) : resolveFrom(dirText, cwd ?? realFolder)
        const last = segs.slice(g + 1).every((s) => s === '')
        if (fold(dir) === fold(realFolder)) { if (matchesAll(segs[g]!) && last) return true; continue }
        if (critical(dir) && !inside(dir, realFolder)) return true
        continue
      }
      if (critical(resolveFrom(path, cwd ?? realFolder))) return true
      if (absolute !== null && critical(path)) return true
    }
    return false
  }
  const cmds: Cmd[] = []
  command = command.replace(/\s+$/, '')
  if (ps) {
    const st = psLine(command)
    if (!st) return removesByText(command) ? 'critical-remove' : null
    st.forEach((pipe, si) => pipe.forEach((words, k) => cmds.push({ words: words.map((w) => w.value), before: k > 0 ? '|' : si > 0 ? ';' : null, after: k < pipe.length - 1 ? '|' : si < st.length - 1 ? ';' : null, pipedIn: k > 0 })))
  } else {
    const toks = tokenize(command)
    // (a line the reader cannot take: `$HOME`, `$(…)`, a subshell, a comment, several lines: fail closed on removals)
    if (!toks) return removesByText(command) ? 'critical-remove' : null
    let cur: Cmd = { words: [], before: null, after: null, pipedIn: false }
    for (const t of toks) {
      if (t.t === 'w') cur.words.push(t.w.value)
      else if (t.t === 'redir' && t.op.startsWith('<')) cur.stdinFile = true
      else if (t.t === 'op') {
        cur.after = t.op
        if (cur.words.length) cmds.push(cur)
        cur = { words: [], before: t.op, after: null, pipedIn: t.op === '|' || t.op === '|&' }
      }
    }
    if (cur.words.length) cmds.push(cur)
  }
  // code the line does not show (a shell's -c, eval, xargs, find -exec, cmd /c, pwsh, a script fed on the input):
  // any remover word in the line's text counts
  const hidden = cmds.some((c) => {
    const k = core(stepOver(c.words))
    if (k.form) return true
    if (!k.words.length) return false
    const prog = base(k.words[0]!)
    return runsInlineCode(k.words) || (!!c.stdinFile && (SHELLS.has(prog) || INTERPRETERS.test(prog)))
  })
  if (hidden && removesByText(command)) return 'critical-remove'
  // a shell or an interpreter fed from a pipe or the input runs code the line does not show, whatever it is
  if (cmds.some((c) => {
    const k = core(stepOver(c.words))
    const prog = k.words.length ? base(k.words[0]!) : ''
    return (c.pipedIn || !!c.stdinFile) && (SHELLS.has(prog) || INTERPRETERS.test(prog) || prog === 'iex' || prog === 'invoke-expression')
  })) return 'critical-remove'
  // disk erasers, the interpreters' own delete calls, and a variable as a command, read in the line's text
  if (lineReadings(command).some((l) => DISK_TEXT.test(l) || CALL_TEXT.test(l)) || variableCommand(command)) return 'critical-remove'
  // a shell given its code by a substitution (`bash -c "$(curl …)"`, `bash <(…)`, `source <(…)`), PowerShell's encoded
  // command or `iex (…)`, inline interpreter code that runs a shell or decodes: the same card as `curl … | sh`
  if (runsHiddenScript(command)) return 'critical-remove'
  // a link made in the same line as a removal: the removal may go through it
  const allWords = cmds.flatMap((c) => c.words)
  const makesLink = cmds.some((c) => c.words.some((w, i) => LINKERS.has(base(w)) && (base(w) !== 'new-item' && base(w) !== 'ni' ? true : c.words.slice(i + 1).some((x) => /^(symboliclink|junction|hardlink)$/i.test(x)))))
  if (makesLink && allWords.some((w) => REMOVERS.has(base(w)) || MOVERS.has(base(w)))) return 'critical-remove'
  /** where the line may be now (null: unknown) */
  let cwds: (string | null)[] = [realFolder]
  for (const c of cmds) {
    const k = core(stepOver(c.words))
    if (k.assigns.some((a) => DANGER_VAR.test(a.name)) || (c.words.some((w, i) => i === 0 && /^(export|declare|typeset|readonly|local|set|setenv|unset|set-variable|set-item)$/i.test(base(w))) && c.words.slice(1).some((w) => DANGER_VAR.test((ASSIGN.exec(w)?.[1]) ?? w.replace(/^env:/i, ''))))) cwds = [...cwds, null]
    const words = k.words
    if (!words.length) continue
    if (removesAllByProgram(words)) return 'critical-remove'
    const prog = base(words[0]!)
    if (CHANGES_FOLDER.test(prog)) {
      // in a pipe or in the background a folder change does not move the rest of the line
      if (c.pipedIn || c.after === '|' || c.after === '|&' || c.after === '&') continue
      const args = words.slice(1).filter((w) => !/^-(L|P|e|@|LiteralPath|Path)$/i.test(w))
      let to: (cwd: string | null) => string | null
      if (/^(popd|pop-location)$/.test(prog) || args.length > 1 || args[0] === '-') to = () => null
      else if (args.length === 0) to = () => (/^(cd|chdir|pushd)$/.test(prog) && !ps ? realHome : null)
      else {
        const v = args[0]!
        const h = expand(v)
        to = h === undefined ? () => null : h !== null ? () => realOf(h) : isAbs(v) ? () => resolveFrom(v, realFolder) : (cwd) => (cwd === null ? null : resolveFrom(v, cwd))
      }
      const next = cwds.map(to)
      cwds = c.after === '&&' && c.before !== '||' ? next : [...cwds, ...next]
      cwds = cwds.filter((x, i) => cwds.findIndex((y) => y === x) === i)
      continue
    }
    // `git rm` of everything (`git rm -rf .`, `git rm -r *`) is a delete-all too: read as a remover below
    // every word that names a remover or a mover, wherever it stands (after a wrapper this app does not know: doas,
    // busybox, arch, xcrun, ionice, flock, watch, chroot, …): the words after it are its targets
    for (let i = 0; i < words.length; i++) {
      const b = base(words[i]!)
      const remover = REMOVERS.has(b)
      const mover = MOVERS.has(b)
      if (!remover && !mover) continue
      const rd = b === 'rd' || b === 'del' || b === 'erase' || b === 'move' || b === 'robocopy'
      let targets = words.slice(i + 1).filter((w) => !/^-/.test(w) && !(rd && /^\/[a-z]+$/i.test(w)))
      // gio: only `gio trash` and `gio remove` remove
      if (b === 'gio') { if (!/^(trash|remove|rm)$/.test(targets[0] ?? '')) continue; targets = targets.slice(1) }
      // a mover: what it moves away (every target but the last, the place it goes to)
      if (mover) targets = targets.slice(0, -1)
      // a PowerShell remover fed by a pipe (`gci | Remove-Item`): it removes whatever came in
      if (remover && i === 0 && c.pipedIn && !targets.length) return 'critical-remove'
      for (const t of targets.flatMap(braces)) if (removalCritical(t, cwds)) return 'critical-remove'
    }
    if (DISK_ERASERS.test(prog) || (prog === 'dd' && words.some((w) => /^of=\/dev\//.test(w)))) return 'critical-remove'
  }
  return null
}

/** disk erasers by their program name */
const DISK_ERASERS = /^(mkfs[\w.]*|newfs[\w.]*|wipefs|format-volume|clear-disk|initialize-disk|diskpart)$/

/** The words of a command with the shell keywords and zsh's precommand modifiers in front taken off (`if`, `then`,
 * `do`, `!`, `{`, `noglob`, `coproc`, `-`, …) */
function stepOver(words: readonly string[]): string[] {
  let i = 0
  while (i < words.length && KEYWORDS.has(words[i]!)) i++
  return words.slice(i)
}

/** A word's brace alternatives, as bash expands them (`{..,x}`, `~{,}`, `../{proj,x}`), at most 64; a word with none: itself */
function braces(w: string): string[] {
  const out: string[] = []
  const walk = (x: string, depth: number) => {
    if (out.length >= 64) return
    const m = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(x)
    if (!m || depth > 8) { out.push(x); return }
    for (const alt of m[2]!.split(',')) walk(m[1]! + alt + m[3]!, depth + 1)
  }
  walk(w, 0)
  return out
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
