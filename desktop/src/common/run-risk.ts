// The run card's own reading of a line (docs/decisions/20261207-run-card-follows-claude-code.md; plan
// docs/AGENTS/plan/20261207-0239-run-card-plain-words.md). The card's headline is the AI's own description of the
// line, as Claude Code's and Codex's approval prompts show it, and the line itself is folded under 자세히, so the card's
// face carries the app's own reading. It fails closed (security review of #1210):
//   - `checked`: true only when the app positively knows every part of the line as a harmless kind (the rules'
//     read-only set, an exact Always-allow rule the person saved, the project's build/test/lint/dev scripts, an install
//     from the lockfile, git status/diff/log/add/commit). Anything else is unchecked: the card says "the app couldn't
//     check everything this command does" and opens 자세히. The app never tries to list every danger.
//   - `risks`: the specific dangers it did see, most serious first (deletes, sends data out, runs a program from the
//     internet, another computer, administrator rights, outside the folder, …), each naming what it read.
// Nothing here decides what runs (that is terminal-rules.ts).
//
// The line is read with the rules' own quote-aware readers (tokenize for POSIX shells, psLine for PowerShell); every
// stage of a pipe on its own; wrappers (sudo, env, xargs, timeout, …) unwrapped; `sh -c '…'` and `find -exec` read
// inside. A line the readers refuse is unchecked, and is still read roughly for its risk lines (split at separators,
// shell keywords skipped, quotes taken off).
// Main process only (it imports the rules, which use node:fs); the card gets the result as data.
import { isAbsolute, relative, resolve, win32 } from 'node:path'
import { shellKind } from '@mycel/shared/shell-words'
import { homeWalk, type RiskLine, type RunRisk } from './terminal'
import { decide, tokenize, type TermRule, type TermShell } from './terminal-rules'
import { PS_ALIASES, psLine } from './terminal-rules-ps'

export type RiskKind = Exclude<RunRisk, null>

export type { RiskLine }

export { RISK_LINES_MAX, RISK_WHAT_MAX } from './terminal'

/** most serious first: the order the card shows them in, and the one `risk` (the first) */
export const RISK_ORDER: RiskKind[] = ['home', 'downloaded', 'sudo', 'deletes', 'outside', 'network', 'remote', 'installs', 'changes']

/** one program run, after its wrappers: its name (lower case, no folder, no .exe), its words after the name, and the
 * redirects of its stage */
interface Cmd {
  prog: string
  args: string[]
  sudo: boolean
  /** position in its pipe (0: the first stage) and the pipe it is in */
  stage: number
  pipe: number
  /** `> file` / `< file` targets of its stage */
  into: string[]
  from: string[]
}

/** one stage of the line as written (top level only), for the "checked" reading */
interface Stage {
  /** the stage as typed (quotes kept), redirects included: what the rules read */
  raw: string
  /** its words after quote removal */
  words: string[]
  /** redirects: operator and target as written */
  redirs: { op: string; target: string }[]
}

// ------------------------------------------------------------------ values

/** A value for the card: control, format and line/paragraph separator characters out, spaces collapsed, at most two
 * combining marks in a row, at most 40 characters cut in the middle (the end, an extension, stays). */
export function cleanValue(v: string, max = 40): string {
  let s = v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()
  s = s.replace(/(\p{M}{2})\p{M}+/gu, '$1')
  const chars = [...s]
  if (chars.length <= max) return s
  const keep = max - 1
  const head = Math.ceil(keep * 0.6)
  return `${chars.slice(0, head).join('')}…${chars.slice(chars.length - (keep - head)).join('')}`
}

/** a host name for the card: ASCII (punycode for an international name), a long one cut from the left so its end (the
 * registered domain) stays */
export function hostValue(h: string): string {
  let s = h.replace(/[\p{Cc}\p{Cf}\p{Z}]/gu, '')
  try {
    const u = new URL(`http://${s}`)
    if (u.hostname) s = u.hostname
  } catch { /* shown as written, cleaned */ }
  const chars = [...s]
  return chars.length > 40 ? `…${chars.slice(chars.length - 39).join('')}` : s
}

/** the host of a URL-like word, as ASCII (punycode for an international name), or null */
export function hostOf(word: string): string | null {
  const w = word.replace(/^['"]|['"]$/g, '')
  const tryUrl = (s: string) => {
    try {
      const u = new URL(s)
      return /^(?:https?|ftp|wss?):$/.test(u.protocol) && u.hostname ? hostValue(u.hostname) : null
    } catch { return null }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(w)) return tryUrl(w)
  // a bare host (curl example.com/x, curl www.example.com): a dotted name with a path after it or www. in front, so a
  // file name (notes.txt) is never read as one
  if (/^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?::\d+)?[/?#]/u.test(w) || /^www\.[\p{L}\p{N}.-]+\.\p{L}{2,}(?::\d+)?$/u.test(w)) return tryUrl(`http://${w}`)
  return null
}

// ------------------------------------------------------------------ reading the line

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/
/** settings in front of a program that change nothing of what it runs */
const SAFE_ENV = /^(?:CI|NODE_ENV|FORCE_COLOR|NO_COLOR|LANG|LC_[A-Z]+|TZ|DEBUG)=/
/** words of the shell's own grammar the rough reading steps over (`if true; then rm -rf src; fi`) */
const KEYWORD = /^(?:if|then|else|elif|fi|do|done|while|until|case|esac|select|function|coproc|!|\{|\}|\(|\)|\[\[|\]\]|time)$/
/** wrappers that run the program after them, and how many words their own options take */
const WRAPPERS: Record<string, { valued?: string[]; leading?: number }> = {
  sudo: { valued: ['-u', '-g', '-C', '-p', '-h', '-r', '-t', '-U', '-D', '-R', '-T'] },
  doas: { valued: ['-u', '-C'] },
  pkexec: { valued: ['--user'] },
  env: { valued: ['-u', '-C', '-S', '--unset', '--chdir'] },
  time: {},
  nohup: {},
  exec: { valued: ['-a'] },
  command: {},
  builtin: {},
  noglob: {},
  nocorrect: {},
  nice: { valued: ['-n', '--adjustment'] },
  ionice: { valued: ['-c', '-n', '-p', '--class', '--classdata'] },
  stdbuf: { valued: ['-i', '-o', '-e'] },
  caffeinate: { valued: ['-t', '-w'] },
  timeout: { valued: ['-s', '-k', '--signal', '--kill-after'], leading: 1 },
  flock: { valued: ['-w', '-E', '--timeout', '--conflict-exit-code'], leading: 1 },
  setsid: {},
  busybox: {},
  chronic: {},
  unbuffer: {},
  xcrun: {},
  arch: {},
  chroot: { leading: 1 },
  script: { leading: 1 },
  xargs: { valued: ['-I', '-i', '-n', '-P', '-L', '-l', '-s', '-d', '-E', '-a', '--max-args', '--max-procs', '--delimiter', '--arg-file'] },
  parallel: { valued: ['-j', '--jobs'] },
  watch: { valued: ['-n', '--interval', '-d'] },
}
const SUDOS = new Set(['sudo', 'doas', 'pkexec', 'su', 'runas', 'gsudo'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish'])
/** programs that run what they read (from a pipe or a file) */
const INTERPRETERS = new Set([...SHELLS, 'python', 'python2', 'python3', 'node', 'nodejs', 'bun', 'deno', 'perl', 'ruby', 'php', 'osascript', 'pwsh', 'powershell', 'cmd', 'iex', 'invoke-expression', 'source', '.', 'tclsh', 'lua', 'r', 'rscript'])
const WEB = new Set(['curl', 'wget', 'invoke-webrequest', 'invoke-restmethod', 'aria2c', 'http', 'https', 'xh'])
const DELETERS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'srm', 'trash', 'trash-put', 'rimraf', 'del', 'erase', 'rd', 'remove-item', 'clear-content'])
const SENDERS = new Set(['sftp', 'ftp', 'nc', 'ncat', 'netcat', 'telnet', 'socat', 'lftp', 'mail', 'mailx', 'sendmail', 'mutt', 'ngrok', 'localtunnel', 'lt', 'cloudflared'])
const REMOTES = new Set(['ssh', 'mosh', 'enter-pssession', 'new-pssession'])
const SSH_VALUED = new Set(['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w', '-B', '-P'])
/** curl's flags that send something from this computer: short ones alone, in a cluster or with the value attached
 * (`-d x`, `-dx`, `-sSd x`, `-Ffile=@x`), long ones alone or with `=` */
const CURL_SENDS_SHORT = /^-[A-Za-z]*[dTF]/
const SENDS_LONG = /^--(?:upload-file|form|form-string|json|data(?:-[a-z]+)?|post-data|post-file|body-data|body-file)(?:=|$)/
const METHOD_SENDS = /^(?:post|put|patch)$/i

const base = (w: string) => (w.split(/[\\/]/).pop() || w).toLowerCase().replace(/\.exe$/, '')

/** git's global options before its subcommand (`git -C x -c k=v push`): the subcommand and its own words */
function gitSub(args: string[]): { sub: string; rest: string[]; global: boolean } {
  let i = 0
  let global = false
  while (i < args.length) {
    const a = args[i]!
    if (a === '-C' || a === '-c' || a === '--git-dir' || a === '--work-tree' || a === '--namespace' || a === '--config-env' || a === '--super-prefix') { i += 2; global = true; continue }
    if (a.startsWith('-')) { i++; global = true; continue }
    break
  }
  return { sub: args[i] ?? '', rest: args.slice(i + 1), global }
}

/** Unwrap a stage's words into the program it runs (and the programs a wrapper or `sh -c` runs). */
function unwrap(words: string[], at: { stage: number; pipe: number; into: string[]; from: string[] }, out: Cmd[], depth: number, sudo = false): void {
  let i = 0
  // assignments, the shell's own keywords, a case pattern (`*)`), a function's head (`f()`)
  while (i < words.length && (ASSIGN.test(words[i]!) || KEYWORD.test(words[i]!) || /^[^\s]*\)$/.test(words[i]!) || /^[\w-]+\(\)$/.test(words[i]!))) i++
  if (i >= words.length) return
  // a program named by a glob (/bin/r?) is one the app cannot name: read as unknown
  const prog = /[*?[]/.test(words[i]!) ? `$${words[i]}` : base(words[i]!.replace(/^\\/, ''))
  const rest = words.slice(i + 1)
  const isSudo = sudo || SUDOS.has(prog)
  const w = WRAPPERS[prog]
  if (w && depth < 6) {
    let j = 0
    let leading = w.leading ?? 0
    while (j < rest.length) {
      const x = rest[j]!
      if (x === '--') { j++; break }
      if (prog === 'env' && ASSIGN.test(x)) { j++; continue }
      if (x.startsWith('-')) {
        // env -S 'line': the line is split into words and run
        if (prog === 'env' && (x === '-S' || x === '--split-string') && rest[j + 1]) { readLine(rest[j + 1]!, 'posix', out, depth + 1, isSudo); return }
        // `-u root` takes the next word; `-uroot` and `--user=root` do not
        j += (w.valued ?? []).includes(x) ? 2 : 1
        continue
      }
      if (leading > 0) { leading--; j++; continue }
      break
    }
    // watch runs its words as one line of the shell
    if (prog === 'watch' && j < rest.length) { readLine(rest.slice(j).join(' '), 'posix', out, depth + 1, isSudo); return }
    // xargs with no program runs echo: nothing to read
    if (j < rest.length) unwrap(rest.slice(j), at, out, depth + 1, isSudo)
    return
  }
  // su -c 'line', bash -c 'line', pwsh -c 'line', cmd /c line: the line inside
  if ((prog === 'su' || SHELLS.has(prog)) && depth < 6) {
    const c = rest.findIndex((x) => /^-[a-z]*c[a-z]*$/i.test(x) && !x.startsWith('--'))
    if (c >= 0 && rest[c + 1] !== undefined) {
      out.push({ prog, args: rest, sudo: isSudo || prog === 'su', ...at })
      readLine(rest[c + 1]!, 'posix', out, depth + 1, isSudo || prog === 'su')
      return
    }
  }
  if ((prog === 'pwsh' || prog === 'powershell') && depth < 6) {
    const c = rest.findIndex((x) => /^[-/]c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i.test(x))
    if (c >= 0 && rest[c + 1] !== undefined) {
      out.push({ prog, args: rest, sudo: isSudo, ...at })
      readLine(rest.slice(c + 1).join(' '), 'powershell', out, depth + 1, isSudo)
      return
    }
  }
  if (prog === 'cmd' && depth < 6) {
    const c = rest.findIndex((x) => /^\/[ck]$/i.test(x))
    if (c >= 0 && rest[c + 1] !== undefined) {
      out.push({ prog, args: rest, sudo: isSudo, ...at })
      readRough(rest.slice(c + 1).join(' '), out, depth + 1, isSudo)
      return
    }
  }
  out.push({ prog, args: rest, sudo: isSudo, ...at })
  // find … -exec prog args ; : the program it runs, one level deep
  if (prog === 'find' && depth < 6) {
    for (let k = 0; k < rest.length; k++) {
      if (!/^-(?:exec|execdir|ok|okdir)$/.test(rest[k]!)) continue
      const end = rest.findIndex((x, m) => m > k && (x === ';' || x === '\\;' || x === '+'))
      unwrap(rest.slice(k + 1, end < 0 ? undefined : end), at, out, depth + 1, isSudo)
    }
  }
}

/** POSIX: the rules' tokenizer; false when it refuses the line. `stages`: the top level's stages as written */
function readPosix(line: string, out: Cmd[], depth: number, sudo: boolean, stages?: Stage[]): boolean {
  const toks = tokenize(line)
  if (!toks) return false
  // a line inside another (sh -c '…') gets pipe numbers of its own
  let pipe = depth ? depth * 100_000 + out.length * 100 : 0
  let stage = 0
  let words: string[] = []
  let raw: string[] = []
  let redirs: { op: string; target: string }[] = []
  let into: string[] = []
  let from: string[] = []
  let redir: { op: string; fd: string } | null = null
  const flush = () => {
    if (words.length) unwrap(words, { stage, pipe, into, from }, out, depth, sudo)
    if (stages && (words.length || redirs.length)) stages.push({ raw: raw.join(' '), words, redirs })
    words = []
    raw = []
    redirs = []
    into = []
    from = []
  }
  for (const t of toks) {
    if (t.t === 'redir') { redir = { op: t.op, fd: t.fd }; continue }
    if (t.t === 'w') {
      if (redir) {
        if (/^>|^<>|^&>/.test(redir.op) && !/^>&|^<&/.test(redir.op)) into.push(t.w.value)
        else if (redir.op === '<') from.push(t.w.value)
        redirs.push({ op: `${redir.fd}${redir.op}`, target: t.w.value })
        raw.push(`${redir.fd}${redir.op}${t.w.raw}`)
        redir = null
        continue
      }
      words.push(t.w.value)
      raw.push(t.w.raw)
      continue
    }
    flush()
    if (t.op === '|' || t.op === '|&') stage++
    else { pipe++; stage = 0 }
  }
  flush()
  return true
}

/** PowerShell: the rules' reader; false when it refuses the line */
function readPs(line: string, out: Cmd[], sudo: boolean, stages?: Stage[]): boolean {
  const statements = psLine(line, { discard: true })
  if (!statements) return false
  statements.forEach((pipe, p) => pipe.forEach((words, s) => {
    if (!words.length) return
    const name = words[0]!.value
    const prog = (PS_ALIASES[name.toLowerCase()] ?? name)
    // unwrapped as any stage (pwsh -c '…', cmd /c …)
    unwrap([prog, ...words.slice(1).map((w) => w.value)], { stage: s, pipe: p, into: [], from: [] }, out, 0, sudo)
    stages?.push({ raw: words.map((w) => w.raw).join(' '), words: [base(prog), ...words.slice(1).map((w) => w.value)], redirs: [] })
  }))
  return true
}

/** The rough reading of a line the readers refuse: split at separators, a stage per `|`, the shell's keywords and quotes
 * stepped over, a comment dropped. Wrappers are still unwrapped. Only for risk lines: such a line is never checked. */
function readRough(line: string, out: Cmd[], depth: number, sudo: boolean): void {
  line.replace(/(?:^|\s)#.*$/gm, '').split(/&&|\|\||;;|[;\n&]/).forEach((whole, p) => {
    // `case x in *) rm …`: the head and the pattern go
    const part = whole.replace(/^\s*case\s.*?\sin\s/, '').replace(/^\s*[^\s()]*\)\s*/, '')
    part.split(/\|(?!\|)/).forEach((stagePart, s) => {
      const words = stagePart.trim().split(/\s+/).map((w) => w.replace(/['"`]/g, '').replace(/^[({]+|[)}]+$/g, '')).filter(Boolean)
      const into = [...stagePart.matchAll(/(?<![0-9&<])>{1,2}\|?\s*([^\s;|&>]+)/g)].map((m) => m[1]!.replace(/['"]/g, '')).filter((x) => x !== '/dev/null' && !x.startsWith('&'))
      const from = [...stagePart.matchAll(/(?<!<)<(?![<(])\s*([^\s;|&<(]+)/g)].map((m) => m[1]!.replace(/['"]/g, ''))
      const clean = words.filter((w, k) => !/^\d?>{1,2}|^</.test(w) && !(k > 0 && /^\d?>{1,2}\|?$|^<$/.test(words[k - 1]!)))
      if (clean.length) unwrap(clean, { stage: s, pipe: depth * 100_000 + 50_000 + p, into, from }, out, depth, sudo)
      else if (into.length || from.length) out.push({ prog: ':', args: [], sudo, stage: s, pipe: depth * 100_000 + 50_000 + p, into, from })
    })
  })
}

function readLine(line: string, shell: TermShell, out: Cmd[], depth: number, sudo: boolean, stages?: Stage[]): boolean {
  if (shell === 'powershell') return readPs(line, out, sudo, stages) || (readRough(line, out, depth, sudo), false)
  return readPosix(line, out, depth, sudo, stages) || (readRough(line, out, depth, sudo), false)
}

// ------------------------------------------------------------------ the risks

/** a path in the home folder written with a variable: `$HOME/x`, `${HOME}/x`, `%USERPROFILE%\x`, `$env:USERPROFILE\x` */
const HOME_VAR = /^(?:~|\$HOME|\$\{HOME\}|%USERPROFILE%|\$env:USERPROFILE)(?=[\\/]|$)/i
/** places outside any folder by their name alone: PowerShell's profile, AppData, the registry */
const OUTSIDE_VAR = /^(?:\$PROFILE|\$env:(?:APPDATA|LOCALAPPDATA|PROGRAMDATA|TEMP|TMP|WINDIR|SYSTEMROOT)|%(?:APPDATA|LOCALAPPDATA|PROGRAMDATA|TEMP|WINDIR)%|HK(?:CU|LM|CR|U|CC):)/i

/** The paths a line names outside the folder: under the home folder as `~/…` (the card names the home folder in
 * words), else as written. Only paths written out (`~/x`, `$HOME/x`, `/x`, `../x`, `C:\x`, `\\server\share`,
 * `$PROFILE`, `$env:APPDATA`). */
function outsidePaths(cmds: Cmd[], o: { home: string; folder?: string }): string[] {
  if (!o.folder) return []
  const win = /^[A-Za-z]:[\\/]/.test(o.folder)
  const p = win ? win32 : { isAbsolute, relative, resolve }
  const inside = (abs: string) => { const r = p.relative(o.folder!, abs); return r === '' || (!r.startsWith('..') && !p.isAbsolute(r)) }
  const out: string[] = []
  for (const c of cmds) {
    for (const w of [...c.args, ...c.into, ...c.from]) {
      // `--opt=path`, `if=path`, `f=@path`
      const a = w.replace(/^--?[\w-]+=/, '').replace(/^\w+=@?/, '').replace(/^@/, '')
      if (OUTSIDE_VAR.test(a) || /^\\\\[^\\]/.test(a)) { out.push(a); continue }
      if (!(HOME_VAR.test(a) || /^\/|^\.\.(?:[\\/]|$)|^[A-Za-z]:[\\/]/.test(a)) || /^\/dev\/(?:null|stdin|stdout|stderr|zero|u?random)$/.test(a)) continue
      if (/^\/dev\/(?:tcp|udp)\//.test(a)) continue
      const abs = HOME_VAR.test(a) ? p.resolve(o.home, '.' + a.replace(HOME_VAR, '')) : p.resolve(o.folder, a)
      if (inside(abs)) continue
      const r = p.relative(o.home, abs)
      out.push(r === '' ? '~' : !r.startsWith('..') && !p.isAbsolute(r) ? `~/${r.replace(/\\/g, '/')}` : abs)
    }
  }
  return out
}

const nonFlags = (args: string[]) => args.filter((a) => a && !a.startsWith('-') && a !== '--')
/** the first non-option word of ssh (its host), past options that take a value */
function sshHost(args: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (SSH_VALUED.has(a)) { i++; continue }
    if (a.startsWith('-')) continue
    return hostValue(a.replace(/^[^@]*@/, ''))
  }
  return null
}
/** the host of `host:path` (scp, rsync, git@host:x) */
const remoteSpec = (a: string) => { const h = /^(?:[^@/\s:]+@)?([\p{L}\p{N}._-]+):(?!\/\/)/u.exec(a)?.[1]; return h && !/^[A-Za-z]$/.test(h) ? hostValue(h) : null }
/** a PowerShell parameter by its unique prefix (`-Rec` is -Recurse) */
const psParam = (a: string, name: string, min = 2) => a.startsWith('-') && a.length - 1 >= min && name.startsWith(a.slice(1).toLowerCase())

function hostsIn(args: string[]): string[] {
  return args.map(hostOf).filter((h): h is string => !!h)
}

function webSends(c: Cmd): boolean {
  if (c.prog === 'invoke-webrequest' || c.prog === 'invoke-restmethod') {
    return c.args.some((a, i) => psParam(a, 'body', 2) || psParam(a, 'infile', 3) || (psParam(a, 'method', 1) && METHOD_SENDS.test(c.args[i + 1] ?? '')))
  }
  // httpie / xh: a method word, or data items (`@file`, `a=@file`, `a:=x`)
  if (c.prog === 'http' || c.prog === 'https' || c.prog === 'xh') return METHOD_SENDS.test(c.args[0] ?? '') || c.args.some((a) => /^@|=@|:=/.test(a))
  return c.args.some((a, i) => (c.prog === 'curl' && CURL_SENDS_SHORT.test(a) && !a.startsWith('--')) || SENDS_LONG.test(a)
    || (/^(?:-X|--request|--method)$/.test(a) && METHOD_SENDS.test(c.args[i + 1] ?? '')) || /^--?(?:request|method)=(?:post|put|patch)$/i.test(a) || /^-X(?:post|put|patch)$/i.test(a))
}

/** the files a web download writes (curl -o F, wget -O F, -OutFile F) */
function downloads(c: Cmd): string[] {
  const out: string[] = []
  c.args.forEach((a, i) => {
    if (/^(?:-o|-O|--output|--output-document)$/.test(a) && c.args[i + 1] && c.args[i + 1] !== '-') out.push(c.args[i + 1]!)
    else if (/^--output(?:-document)?=/.test(a)) out.push(a.replace(/^[^=]*=/, ''))
    else if (/^-[a-zA-Z]*o$/.test(a) && c.prog === 'curl' && c.args[i + 1]) out.push(c.args[i + 1]!)
    else if (psParam(a, 'outfile', 1)) { if (c.args[i + 1]) out.push(c.args[i + 1]!) }
  })
  return out.map((f) => f.replace(/^\.\//, ''))
}

/** an install of exactly what the lockfile says (npm ci, --frozen-lockfile, --immutable, uv sync --locked) */
function lockfileInstall(prog: string, args: string[]): boolean {
  const a0 = (args[0] ?? '').toLowerCase()
  const flags = args.slice(1)
  // only these options: anything else (`--registry=`, `--config.x=`, `--userconfig=`, `--python=`) can change where the
  // packages come from or what runs (re-review of #1210)
  const only = (xs: string[]) => xs.every((x) => LOCK_FLAGS.has(x))
  if (prog === 'npm' && (a0 === 'ci' || a0 === 'clean-install')) return only(flags)
  if (prog === 'bun' && a0 === 'ci') return only(flags)
  if (['pnpm', 'yarn', 'bun'].includes(prog) && (a0 === 'install' || a0 === 'i')) return only(flags) && flags.some((x) => x === '--frozen-lockfile' || x === '--immutable')
  if (prog === 'uv' && a0 === 'sync') return only(flags) && flags.some((x) => x === '--locked' || x === '--frozen')
  return false
}

function installs(c: Cmd): boolean {
  if (lockfileInstall(c.prog, c.args)) return false
  const a0 = (c.args[0] ?? '').toLowerCase()
  const a1 = (c.args[1] ?? '').toLowerCase()
  if (['npm', 'pnpm', 'yarn', 'bun', 'deno'].includes(c.prog) && ['i', 'install', 'add', 'ci', 'dlx', 'x', 'exec'].includes(a0)) return true
  if (['npx', 'bunx', 'uvx', 'pnpx'].includes(c.prog)) return true
  if (['pip', 'pip3', 'uv', 'pipx', 'poetry', 'conda', 'mamba'].includes(c.prog) && ['install', 'add', 'sync', 'run'].includes(a0)) return true
  if (/^python[\d.]*$/.test(c.prog) && a0 === '-m' && a1 === 'pip' && c.args.includes('install')) return true
  if (c.prog === 'uv' && a0 === 'pip' && a1 === 'install') return true
  if (['apt', 'apt-get', 'brew', 'apk', 'dnf', 'yum', 'pacman', 'zypper', 'port', 'snap', 'flatpak', 'cargo', 'gem', 'go', 'winget', 'choco', 'scoop', 'mas'].includes(c.prog) && ['install', 'add', 'get', 'reinstall', '-s', '-sy', '-syu'].includes(a0)) return true
  if (['install-module', 'install-package', 'install-script'].includes(c.prog)) return true
  return false
}

// ------------------------------------------------------------------ checked: the allow-list

/** the options a lockfile install may have (nothing that changes where packages come from or what runs) */
const LOCK_FLAGS = new Set(['--frozen-lockfile', '--immutable', '--locked', '--frozen', '--silent', '-s', '--quiet', '-q', '--no-audit', '--no-fund', '--prefer-offline', '--ignore-scripts', '--no-progress'])
/** the options a script run may have before `--` (`--script-shell=`, `--node-options=`, `--userconfig=`, … change what
 * runs; the rules refuse them too) */
const SCRIPT_FLAGS = new Set(['--silent', '-s', '--quiet', '-q', '--if-present', '--verbose'])

/** the project's own scripts a person runs every day (`npm run build`, `bun test`, `pnpm lint:fix`) */
const SCRIPT = /^(?:build|test|tests|lint|dev|start|serve|preview|typecheck|type-check|check|format|fmt|watch|e2e|storybook)(?::[\w:.-]+)?$/
/** a word that stays inside the folder: a flag, or a relative path with no `..`, no `~`, no variable */
const insideWord = (a: string) => a.startsWith('-') ? !/=(?:~|\/|\$|\.\.|[A-Za-z]:)/.test(a) : !/^(?:~|\/|\$|%|[A-Za-z]:|\\\\)/.test(a) && !a.split(/[\\/]/).includes('..')

function knownHarmless(words: string[]): boolean {
  const prog = base(words[0] ?? '')
  const args = words.slice(1)
  const a0 = args[0] ?? ''
  if (!args.every(insideWord)) return false
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(prog)) {
    if (lockfileInstall(prog, args)) return true
    // a script run: its name first (no option before it), only the few options above before `--`; the words after `--`
    // go to the script
    const dash = args.indexOf('--')
    const before = dash < 0 ? args : args.slice(0, dash)
    const named = a0 === 'run' || a0 === 'run-script' ? SCRIPT.test(args[1] ?? '') : ['test', 'start'].includes(a0) || (prog !== 'npm' && SCRIPT.test(a0))
    return named && before.filter((x) => x.startsWith('-')).every((x) => SCRIPT_FLAGS.has(x))
  }
  if (prog === 'uv') return lockfileInstall(prog, args)
  if (prog === 'git') {
    const { sub, rest, global } = gitSub(args)
    if (global) return false
    if (!['status', 'diff', 'log', 'add', 'commit', 'show', 'branch'].includes(sub)) return false
    if (sub === 'branch' && rest.some((x) => /^-[a-zA-Z]*[dDmMcC]|^--(?:delete|move|copy|force)/.test(x))) return false
    return !rest.some((x) => /^--(?:ext-diff|output|exec|upload-pack|receive-pack|textconv)/.test(x))
  }
  return false
}

function stageHarmless(st: Stage, o: CheckInput): boolean {
  // only output thrown away or copied to another output
  if (!st.redirs.every((r) => (/^\d?>{1,2}$|^&>{1,2}$/.test(r.op) && r.target === '/dev/null') || (/[<>]&$/.test(r.op) && /^\d$/.test(r.target)))) return false
  let i = 0
  while (i < st.words.length && ASSIGN.test(st.words[i]!)) {
    if (!SAFE_ENV.test(st.words[i]!)) return false
    i++
  }
  const words = st.words.slice(i)
  if (!words.length) return false
  if (knownHarmless(words)) return true
  if (!o.folder || !o.platform) return false
  const shell: TermShell = o.shell ?? 'posix'
  // the rules' read-only set (and an exact rule the person saved), for this part alone
  try {
    return decide({ command: st.raw, folder: o.folder, home: o.home, platform: o.platform, shell, rules: (o.rules ?? []).filter((r) => !r.pattern.includes('*')) }).kind === 'allow'
  } catch { return false }
}

export interface CheckInput {
  home: string
  folderIsHome: boolean
  /** the rules found a path or a flag that leaves the folder */
  outside?: boolean
  shell?: TermShell
  folder?: string
  platform?: NodeJS.Platform
  /** the person's saved Always-allow rules: only exact ones count toward "checked" */
  rules?: readonly TermRule[]
}

export interface RunCheck {
  risks: RiskLine[]
  /** every part of the line is a kind the app knows is harmless */
  checked: boolean
}

/** The app's own reading of a line for the run card: the dangers it saw (most serious first) and whether it could
 * check the whole line. */
export function runCheck(command: string, o: CheckInput): RunCheck {
  const found = new Map<RiskKind, Set<string>>()
  const add = (k: RiskKind, ...what: (string | null | undefined)[]) => {
    const s = found.get(k) ?? new Set<string>()
    for (const w of what) if (w) s.add(cleanValue(w))
    found.set(k, s)
  }
  const c4 = command.slice(0, 4000)
  const cmds: Cmd[] = []
  const stages: Stage[] = []
  const read = command.length <= 4000 && readLine(c4, o.shell ?? 'posix', cmds, 0, false, stages)

  if (homeWalk(c4, o)) add('home')

  // downloads run straight away: a web stage piped into an interpreter; a file downloaded earlier in the line then run;
  // a repository cloned and then built or installed; bash -c "$(curl …)"
  const downloaded: string[] = []
  const webHosts: string[] = []
  let cloned: string | null = null
  const byPipe = new Map<number, Cmd[]>()
  for (const c of cmds) byPipe.set(c.pipe, [...(byPipe.get(c.pipe) ?? []), c])
  for (const c of cmds) {
    if (WEB.has(c.prog)) {
      const h = hostsIn(c.args)
      webHosts.push(...h)
      const later = (byPipe.get(c.pipe) ?? []).filter((x) => x.stage > c.stage)
      if (later.some((x) => INTERPRETERS.has(x.prog) || ((x.prog === 'tee' || x.prog === 'xargs') && later.some((y) => y.stage > x.stage && INTERPRETERS.has(y.prog))))) add('downloaded', ...h)
      downloaded.push(...downloads(c), ...c.into)
      if (webSends(c)) add('network', ...h)
    }
    if (c.prog === 'git' && gitSub(c.args).sub === 'clone') cloned = hostsIn(c.args)[0] ?? c.args.map(remoteSpec).find(Boolean) ?? ''
    // a file downloaded earlier, run now (bash x.sh, ./x.sh, python x.py, source x)
    const runsFile = (f: string) => c.prog === base(f) || (INTERPRETERS.has(c.prog) && nonFlags(c.args)[0]?.replace(/^\.\//, '') === f)
    if (!WEB.has(c.prog) && downloaded.some((f) => runsFile(f.replace(/^\.\//, '')))) add('downloaded', ...webHosts)
    // after a clone: a build or an install, or a script run (make, npm install, ./install.sh, sh run.sh)
    if (cloned !== null && (INTERPRETERS.has(c.prog) || /\.(?:sh|bash|zsh|py|js|mjs|ts|pl|rb|command|ps1)$/.test(c.prog) || ['make', 'cmake', 'just', 'task', 'ninja', 'meson'].includes(c.prog) || (['npm', 'pnpm', 'yarn', 'bun'].includes(c.prog) && c.args.some((a) => ['i', 'install', 'ci', 'run', 'start', 'test'].includes(a))) || /^(?:install|setup|configure|bootstrap|run)$/.test(c.prog))) add('downloaded', cloned)
  }
  // inside $(…) or <(…), which the readers refuse: bash -c "$(curl …)", sh <(curl …), . <(curl …), iex (iwr …)
  if (/(?:\$\(|<\(|`)\s*(?:curl|wget)\b/.test(c4) || /\b(?:iex|invoke-expression)\b[^;|]*\(\s*(?:iwr|irm|invoke-webrequest|invoke-restmethod|new-object\s+(?:system\.)?net\.webclient)/i.test(c4)) {
    add('downloaded', ...hostsIn(c4.split(/[\s"'()]+/)))
  }

  for (const c of cmds) {
    if (c.sudo || SUDOS.has(c.prog) || (c.prog === 'start-process' && c.args.some((a, i) => psParam(a, 'verb', 1) && /^runas$/i.test(c.args[i + 1] ?? '')))) add('sudo')
    // deletes
    if (DELETERS.has(c.prog)) add('deletes', ...nonFlags(c.args))
    if (c.prog === 'find' && c.args.includes('-delete')) add('deletes', nonFlags(c.args)[0])
    if (c.prog === 'rsync' && c.args.some((a) => a.startsWith('--delete') || a === '--remove-source-files')) add('deletes')
    if (c.prog === 'git') {
      const { sub, rest } = gitSub(c.args)
      if (sub === 'clean' || (sub === 'reset' && rest.includes('--hard')) || (sub === 'checkout' && rest.includes('--')) || sub === 'restore' || sub === 'rm' || (sub === 'stash' && ['drop', 'clear'].includes(rest[0] ?? '')) || (sub === 'branch' && rest.some((x) => /^-[a-zA-Z]*D|^--delete/.test(x)))) add('deletes')
      if (sub === 'push') {
        const target = nonFlags(rest)[0] ?? ''
        add('network', hostOf(target) ?? remoteSpec(target))
        if (rest.some((x) => /^(?:-f|--force(?:-with-lease)?|--mirror|--delete|-d)$/.test(x) || /^\+/.test(x))) add('deletes')
      }
      if (sub === 'send-email' || sub === 'archive' && c.args.includes('--remote')) add('network')
    }
    // sends: file transfer to another computer, web uploads, git push, a file fed to ssh or nc
    if (c.prog === 'scp' || c.prog === 'rsync') {
      const specs = nonFlags(c.args)
      // the last word is where the files go: a remote target sends, a remote source only fetches
      const to = remoteSpec(specs[specs.length - 1] ?? '')
      if (to) add('network', to)
      else if (specs.some((x) => remoteSpec(x))) add('remote', ...specs.map(remoteSpec))
    } else if (SENDERS.has(c.prog)) {
      const host = c.prog === 'socat' ? c.args.map((a) => /^(?:TCP|UDP|SSL|OPENSSL)[46]?(?:-CONNECT)?:([^:,]+)/i.exec(a)?.[1]).find(Boolean) : nonFlags(c.args).map((a) => hostOf(a) ?? (/^[\w.-]+\.[a-z]{2,}$/i.test(a) ? a : null)).find(Boolean)
      add('network', host ? hostValue(host) : null)
    }
    if ((c.prog === 'aws' && c.args[0] === 's3' && /^(?:cp|sync|mv)$/.test(c.args[1] ?? '')) || (c.prog === 'gsutil' && /^(?:cp|rsync|mv)$/.test(c.args[0] ?? '')) || (c.prog === 'rclone' && /^(?:copy|sync|move|copyto)$/.test(c.args[0] ?? '')) || (c.prog === 'gh' && ((c.args[0] === 'gist' && c.args[1] === 'create') || (c.args[0] === 'release' && c.args[1] === 'upload')))) add('network')
    if (c.prog === 'openssl' && c.args[0] === 's_client') add('network', c.args.map((a, i) => (c.args[i - 1] === '-connect' ? hostValue(a.replace(/:\d+$/, '')) : null)).find(Boolean))
    if (c.into.some((f) => /^\/dev\/(?:tcp|udp)\//.test(f))) add('network', ...c.into.filter((f) => /^\/dev\/(?:tcp|udp)\//.test(f)).map((f) => hostValue(f.split('/')[3] ?? '')))
    if (REMOTES.has(c.prog) || (c.prog === 'invoke-command' && c.args.some((a) => psParam(a, 'computername', 1)))) {
      const h = c.prog === 'ssh' || c.prog === 'mosh' ? sshHost(c.args) : null
      add('remote', h)
      // a file, or what the stage before gives, fed to the other computer
      if (c.from.length || c.stage > 0) add('network', h)
    }
    if (installs(c)) add('installs')
  }
  // outside the folder, always looked for (not only when the rules said so); a walk through the whole home folder says
  // more, and in the home folder itself nothing is "outside"
  const outside = outsidePaths(cmds, o)
  if ((o.outside || outside.length) && !o.folderIsHome && !found.has('home')) add('outside', ...outside)
  // a delete's values: the ones outside the folder first
  const del = found.get('deletes')
  if (del && outside.length) found.set('deletes', new Set([...del].sort((a, b) => Number(outside.some((x) => b.includes(x.replace(/^~\//, '')))) - Number(outside.some((x) => a.includes(x.replace(/^~\//, '')))))))
  // "changes files in the folder" only when nothing more serious is said (a push or a copy out says more)
  if (!found.size && shellKind(c4) === 'change') add('changes')

  // checked: no danger seen beyond "changes files in the folder", and every part a kind the app knows (git add and
  // commit change files in the folder and are still everyday work: no line for them then)
  const checked = read && [...found.keys()].every((k) => k === 'changes') && stages.length > 0 && stages.every((st) => stageHarmless(st, o))
  if (checked) found.delete('changes')
  const risks = RISK_ORDER.filter((k) => found.has(k)).map((k) => {
    const what = [...found.get(k)!].filter(Boolean)
    return what.length ? { kind: k, what } : { kind: k }
  })
  return { risks, checked }
}

/** the risk lines alone */
export function runRisks(command: string, o: CheckInput): RiskLine[] {
  return runCheck(command, o).risks
}
