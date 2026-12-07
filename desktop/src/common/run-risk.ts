// The run card's risk lines (docs/decisions/20261207-run-card-follows-claude-code.md; plan
// docs/AGENTS/plan/20261207-0239-run-card-plain-words.md). The card's headline is the AI's own description of the
// line, as Claude Code's and Codex's approval prompts show it; the description comes from the model, so the app adds
// its own reading of the exact line: one line per risk category, most serious first. Nothing here decides what runs
// (that is terminal-rules.ts); this only says what a line can do.
//
// The line is read with the rules' own quote-aware readers (tokenize for POSIX shells, psLine for PowerShell), every
// stage of a pipe on its own, wrappers (sudo, env, xargs, timeout, …) unwrapped, `sh -c '…'` and `find -exec` read
// inside. A line the readers refuse is read roughly instead (split at separators, quotes taken off the ends of words),
// so a risk is never lost because a line could not be read for certain.
// Main process only (it imports the rules, which use node:fs); the card gets the result as data.
import { isAbsolute, relative, resolve, win32 } from 'node:path'
import { shellKind } from '@mycel/shared/shell-words'
import { homeWalk, type RiskLine, type RunRisk } from './terminal'
import { tokenize, type TermShell } from './terminal-rules'
import { PS_ALIASES, psLine } from './terminal-rules-ps'

export type RiskKind = Exclude<RunRisk, null>

export type { RiskLine }

export { RISK_LINES_MAX, RISK_WHAT_MAX } from './terminal'

/** most serious first: the order the card shows them in, and the one `risk` (the first) */
export const RISK_ORDER: RiskKind[] = ['home', 'downloaded', 'unreadable', 'sudo', 'deletes', 'network', 'remote', 'installs', 'outside', 'changes']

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

/** the host of a URL-like word, as ASCII (punycode for an international name), or null */
export function hostOf(word: string): string | null {
  const w = word.replace(/^['"]|['"]$/g, '')
  const tryUrl = (s: string) => {
    try {
      const u = new URL(s)
      return /^(?:https?|ftp|wss?):$/.test(u.protocol) && u.hostname ? u.hostname : null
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
  xargs: { valued: ['-I', '-i', '-n', '-P', '-L', '-l', '-s', '-d', '-E', '-a', '--max-args', '--max-procs', '--delimiter', '--arg-file'] },
  parallel: { valued: ['-j', '--jobs'] },
  watch: { valued: ['-n', '--interval', '-d'] },
}
const SUDOS = new Set(['sudo', 'doas', 'pkexec', 'su', 'runas', 'gsudo'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish'])
/** programs that run what they read (from a pipe or a file) */
const INTERPRETERS = new Set([...SHELLS, 'python', 'python2', 'python3', 'node', 'nodejs', 'bun', 'deno', 'perl', 'ruby', 'php', 'osascript', 'pwsh', 'powershell', 'cmd', 'iex', 'invoke-expression', 'source', '.', 'tclsh', 'lua', 'r', 'rscript'])
const WEB = new Set(['curl', 'wget', 'invoke-webrequest', 'invoke-restmethod', 'aria2c', 'http', 'https', 'xh'])
const DELETERS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'srm', 'trash', 'del', 'erase', 'rd', 'remove-item', 'clear-content'])
const SENDERS = new Set(['sftp', 'ftp', 'nc', 'ncat', 'netcat', 'telnet', 'socat', 'lftp'])
const REMOTES = new Set(['ssh', 'mosh', 'enter-pssession', 'new-pssession'])
const SSH_VALUED = new Set(['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w', '-B', '-P'])
/** curl / wget / PowerShell flags that send something from this computer */
const SENDS = /^(?:-T|--upload-file|-d|-F|--form|--form-string|--json|--post-data|--post-file|--body-data|--body-file)$|^--data/
const CURL_METHOD = /^(?:-X|--request|--method)$/

const base = (w: string) => (w.split(/[\\/]/).pop() || w).toLowerCase().replace(/\.exe$/, '')

/** Unwrap a stage's words into the program it runs (and the programs a wrapper or `sh -c` runs). */
function unwrap(words: string[], at: { stage: number; pipe: number; into: string[]; from: string[] }, out: Cmd[], depth: number, sudo = false): void {
  let i = 0
  while (i < words.length && ASSIGN.test(words[i]!)) i++
  if (i >= words.length) return
  // a program named by a glob (/bin/r?) is one the app cannot name: read as unknown
  const prog = /[*?[]/.test(words[i]!) ? `$${words[i]}` : base(words[i]!)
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
  // su -c 'line', bash -c 'line': the line inside
  if ((prog === 'su' || SHELLS.has(prog)) && depth < 6) {
    const c = rest.findIndex((x) => /^-[a-z]*c[a-z]*$/i.test(x) && !x.startsWith('--'))
    if (c >= 0 && rest[c + 1] !== undefined) {
      out.push({ prog, args: rest, sudo: isSudo || prog === 'su', ...at })
      readLine(rest[c + 1]!, 'posix', out, depth + 1, isSudo || prog === 'su')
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

/** POSIX: the rules' tokenizer; null when it refuses the line */
function readPosix(line: string, out: Cmd[], depth: number, sudo: boolean): boolean {
  const toks = tokenize(line)
  if (!toks) return false
  // a line inside another (sh -c '…') gets pipe numbers of its own
  let pipe = depth ? depth * 100_000 + out.length * 100 : 0
  let stage = 0
  let words: string[] = []
  let into: string[] = []
  let from: string[] = []
  let redir: string | null = null
  const flush = () => {
    if (words.length) unwrap(words, { stage, pipe, into, from }, out, depth, sudo)
    words = []
    into = []
    from = []
  }
  for (const t of toks) {
    if (t.t === 'redir') { redir = t.op; continue }
    if (t.t === 'w') {
      if (redir) {
        if (/^>|^<>|^&>/.test(redir) && !/^>&|^<&/.test(redir)) into.push(t.w.value)
        else if (redir === '<') from.push(t.w.value)
        redir = null
        continue
      }
      words.push(t.w.value)
      continue
    }
    flush()
    if (t.op === '|' || t.op === '|&') stage++
    else { pipe++; stage = 0 }
  }
  flush()
  return true
}

/** PowerShell: the rules' reader; null when it refuses the line */
function readPs(line: string, out: Cmd[], sudo: boolean): boolean {
  const statements = psLine(line, { discard: true })
  if (!statements) return false
  statements.forEach((pipe, p) => pipe.forEach((words, s) => {
    if (!words.length) return
    const name = words[0]!.value
    const prog = (PS_ALIASES[name.toLowerCase()] ?? name)
    out.push({ prog: base(prog), args: words.slice(1).map((w) => w.value), sudo, stage: s, pipe: p, into: [], from: [] })
  }))
  return true
}

/** The rough reading of a line the readers refuse: split at separators, a stage per `|`, quotes off the ends of words
 * (the run card's reading before this file). Wrappers are still unwrapped. */
function readRough(line: string, out: Cmd[], depth: number, sudo: boolean): void {
  line.split(/&&|\|\||[;\n]/).forEach((part, p) => {
    part.split(/\|(?!\|)/).forEach((stagePart, s) => {
      const words = stagePart.trim().split(/\s+/).map((w) => w.replace(/^[('"]+|[)'"]+$/g, '')).filter(Boolean)
      const into = [...stagePart.matchAll(/(?<![0-9&])>{1,2}\s*([^\s;|&>]+)/g)].map((m) => m[1]!).filter((x) => x !== '/dev/null' && !x.startsWith('&'))
      const from = [...stagePart.matchAll(/<\s*([^\s;|&<(]+)/g)].map((m) => m[1]!)
      const clean = words.filter((w, k) => !/^\d?>{1,2}|^</.test(w) && !(k > 0 && /^\d?>{1,2}$|^<$/.test(words[k - 1]!)))
      if (clean.length) unwrap(clean, { stage: s, pipe: depth * 100_000 + 50_000 + p, into, from }, out, depth, sudo)
    })
  })
}

function readLine(line: string, shell: TermShell, out: Cmd[], depth: number, sudo: boolean): boolean {
  if (shell === 'powershell') return readPs(line, out, sudo) || (readRough(line, out, depth, sudo), false)
  return readPosix(line, out, depth, sudo) || (readRough(line, out, depth, sudo), false)
}

// ------------------------------------------------------------------ the risks

/** The paths a line names outside the folder, for the outside risk line: under the home folder as `~/…` (the card
 * names the home folder in words), else as written. Only paths written out (`~/x`, `/x`, `../x`, `C:\x`). */
function outsidePaths(cmds: Cmd[], o: { home: string; folder?: string }): string[] {
  if (!o.folder) return []
  const win = /^[A-Za-z]:[\\/]/.test(o.folder)
  const p = win ? win32 : { isAbsolute, relative, resolve }
  const inside = (abs: string) => { const r = p.relative(o.folder!, abs); return r === '' || (!r.startsWith('..') && !p.isAbsolute(r)) }
  const out: string[] = []
  for (const c of cmds) {
    for (const raw of [...c.args, ...c.into, ...c.from]) {
      const a = raw.replace(/^--?[\w-]+=/, '')
      if (!/^(?:~(?:[\\/]|$)|\$HOME(?:[\\/]|$)|\$env:USERPROFILE|\/|\.\.(?:[\\/]|$)|[A-Za-z]:[\\/]|\\\\)/.test(a) || /^\/dev\/(?:null|stdin|stdout|stderr)$/.test(a)) continue
      const abs = /^~|^\$HOME|^\$env:USERPROFILE/i.test(a) ? p.resolve(o.home, '.' + a.replace(/^(?:~|\$HOME|\$env:USERPROFILE)/i, '')) : p.resolve(o.folder, a)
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
    return a.replace(/^[^@]*@/, '')
  }
  return null
}
/** the host of `host:path` (scp, rsync) */
const remoteSpec = (a: string) => /^(?:[^@/\s:]+@)?([A-Za-z0-9._-]+):(?!\/\/)/.exec(a)?.[1] ?? null
/** a PowerShell parameter by its unique prefix (`-Rec` is -Recurse) */
const psParam = (a: string, name: string, min = 2) => a.startsWith('-') && a.length - 1 >= min && name.startsWith(a.slice(1).toLowerCase())

function hostsIn(args: string[]): string[] {
  return args.map(hostOf).filter((h): h is string => !!h)
}

function webSends(c: Cmd): boolean {
  if (c.prog === 'invoke-webrequest' || c.prog === 'invoke-restmethod') {
    return c.args.some((a, i) => psParam(a, 'body', 2) || psParam(a, 'infile', 3) || (psParam(a, 'method', 1) && /^(?:post|put|patch)$/i.test(c.args[i + 1] ?? '')))
  }
  return c.args.some((a, i) => SENDS.test(a) || (CURL_METHOD.test(a) && /^(?:post|put|patch)$/i.test(c.args[i + 1] ?? '')) || /^--?(?:request|method)=(?:post|put|patch)$/i.test(a) || /^-X(?:post|put|patch)$/i.test(a))
}

/** the files a web download writes (curl -o F, wget -O F, -OutFile F) */
function downloads(c: Cmd): string[] {
  const out: string[] = []
  c.args.forEach((a, i) => {
    if (/^(?:-o|-O|--output|--output-document)$/.test(a) && c.args[i + 1] && c.args[i + 1] !== '-') out.push(c.args[i + 1]!)
    else if (/^--output(?:-document)?=/.test(a)) out.push(a.replace(/^[^=]*=/, ''))
    else if (psParam(a, 'outfile', 1)) { if (c.args[i + 1]) out.push(c.args[i + 1]!) }
  })
  return out.map((f) => f.replace(/^\.\//, ''))
}

function installs(c: Cmd): boolean {
  const a0 = (c.args[0] ?? '').toLowerCase()
  const a1 = (c.args[1] ?? '').toLowerCase()
  if (['npm', 'pnpm', 'yarn', 'bun', 'deno'].includes(c.prog) && ['i', 'install', 'add', 'ci', 'dlx', 'x'].includes(a0)) return true
  if (['npx', 'bunx', 'uvx', 'pnpx'].includes(c.prog)) return true
  if (['pip', 'pip3', 'uv', 'pipx', 'poetry', 'conda', 'mamba'].includes(c.prog) && ['install', 'add', 'sync', 'run'].includes(a0)) return true
  if (/^python[\d.]*$/.test(c.prog) && a0 === '-m' && a1 === 'pip' && c.args.includes('install')) return true
  if (c.prog === 'uv' && a0 === 'pip' && a1 === 'install') return true
  if (['apt', 'apt-get', 'brew', 'apk', 'dnf', 'yum', 'pacman', 'zypper', 'port', 'snap', 'flatpak', 'cargo', 'gem', 'go', 'winget', 'choco', 'scoop', 'mas'].includes(c.prog) && ['install', 'add', 'get', 'reinstall', '-s', '-sy', '-syu'].includes(a0)) return true
  if (['install-module', 'install-package', 'install-script'].includes(c.prog)) return true
  return false
}

/** what a line can do, by the app's own reading: one line per category, most serious first (the card shows
 * RISK_LINES_MAX). `outside`: the rules found a path or a flag that leaves the folder. */
export function runRisks(command: string, o: { home: string; folderIsHome: boolean; outside?: boolean; shell?: TermShell; folder?: string }): RiskLine[] {
  const found = new Map<RiskKind, Set<string>>()
  const add = (k: RiskKind, ...what: (string | null | undefined)[]) => {
    const s = found.get(k) ?? new Set<string>()
    for (const w of what) if (w) s.add(cleanValue(w))
    found.set(k, s)
  }
  const c4 = command.slice(0, 4000)
  const cmds: Cmd[] = []
  const read = readLine(c4, o.shell ?? 'posix', cmds, 0, false)

  if (homeWalk(c4, o)) add('home')

  // what a line can run that the app cannot see: eval, a decoded blob, a program named by a variable or $(…)
  if (cmds.some((c) => c.prog === 'eval' || c.prog.startsWith('$') || c.prog.startsWith('`')) || /(?:^|[;&|(]\s*)(?:\$[\w{(]|`)/.test(c4)) add('unreadable')
  if (/\bbase64\b[^|;&]*\s(?:-d|-D|--decode)\b[^;&]*\|/.test(c4) || /\[(?:System\.)?Convert\]::FromBase64String/i.test(c4)) add('unreadable')
  if (cmds.some((c) => (c.prog === 'powershell' || c.prog === 'pwsh') && c.args.some((a) => /^[-/]e(?:c|n(?:c(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?$/i.test(a)))) add('unreadable')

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
      if (later.some((x) => INTERPRETERS.has(x.prog) || (x.prog === 'sudo' && INTERPRETERS.has(base(x.args[0] ?? ''))))) add('downloaded', ...(h.length ? h : ['?']).filter((x) => x !== '?'))
      downloaded.push(...downloads(c))
      if (webSends(c)) add('network', ...h)
    }
    if (c.prog === 'git' && c.args[0] === 'clone') cloned = hostsIn(c.args)[0] ?? remoteSpec(c.args.find((a) => remoteSpec(a)) ?? '') ?? ''
    // a file downloaded earlier, run now (bash x.sh, ./x.sh, python x.py, source x)
    const runsFile = (f: string) => c.prog === base(f) || (INTERPRETERS.has(c.prog) && nonFlags(c.args)[0]?.replace(/^\.\//, '') === f)
    if (downloaded.some((f) => runsFile(f.replace(/^\.\//, '')))) add('downloaded', ...webHosts)
    if (cloned !== null && (c.prog === 'make' || c.prog === 'cmake' || /^\.\/(?:install|setup|configure|build|bootstrap)/i.test(c.prog) || /^(?:install|setup|configure|bootstrap)(?:\.sh)?$/.test(c.prog) || (SHELLS.has(c.prog) && /install|setup|bootstrap/i.test(nonFlags(c.args)[0] ?? '')))) add('downloaded', cloned)
  }
  // inside $(…), which the readers refuse: bash -c "$(curl …)", sh <(curl …), iex (iwr …)
  if (/\b(?:ba|z|da|k)?sh\b[^|;&]*(?:-c\s*["']?\$\(|<\()\s*(?:curl|wget)\b/.test(c4) || /\b(?:iex|invoke-expression)\b[^;|]*\(\s*(?:iwr|irm|invoke-webrequest|invoke-restmethod|new-object\s+(?:system\.)?net\.webclient)/i.test(c4)
    || (!read && /\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^;&]*\|\s*(?:sudo\s+)?(?:\S*[\\/])?(?:ba|z|da|k)?sh|\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^;&]*\|\s*(?:python[\d.]*|node|perl|ruby|php|osascript|pwsh|powershell|cmd|iex|invoke-expression|source)\b/i.test(c4))) {
    add('downloaded', ...hostsIn(c4.split(/[\s"'()]+/)))
  }
  // Invoke-Expression of anything but a download: what it runs is a string the app cannot see
  if (!found.has('downloaded') && cmds.some((c) => c.prog === 'invoke-expression' || c.prog === 'iex')) add('unreadable')

  for (const c of cmds) {
    if (c.sudo || SUDOS.has(c.prog) || (c.prog === 'start-process' && c.args.some((a, i) => psParam(a, 'verb', 1) && /^runas$/i.test(c.args[i + 1] ?? '')))) add('sudo')
    // deletes
    if (DELETERS.has(c.prog)) add('deletes', ...nonFlags(c.args).filter((a) => !/^-/.test(a)))
    if (c.prog === 'find' && c.args.includes('-delete')) add('deletes', nonFlags(c.args)[0])
    if (c.prog === 'git' && (c.args[0] === 'clean' || (c.args[0] === 'reset' && c.args.includes('--hard')))) add('deletes')
    if (c.prog === 'rsync' && c.args.some((a) => a.startsWith('--delete') || a === '--remove-source-files')) add('deletes')
    // sends: file transfer to another computer, web uploads, git push, a file fed to ssh
    if (c.prog === 'scp') {
      const specs = nonFlags(c.args)
      // the last word is where the files go: a remote target sends, a remote source only fetches
      if (remoteSpec(specs[specs.length - 1] ?? '')) add('network', remoteSpec(specs[specs.length - 1]!))
      else add('remote', ...specs.map(remoteSpec))
    } else if (SENDERS.has(c.prog)) add('network', ...c.args.map(remoteSpec), ...hostsIn(c.args))
    if (c.prog === 'rsync' && c.args.some((a) => remoteSpec(a))) {
      const specs = nonFlags(c.args)
      // only the last word is where it goes: a remote target sends, a remote source fetches
      if (remoteSpec(specs[specs.length - 1] ?? '')) add('network', remoteSpec(specs[specs.length - 1]!))
    }
    if (c.prog === 'git' && c.args[0] === 'push') add('network')
    if (REMOTES.has(c.prog) || (c.prog === 'invoke-command' && c.args.some((a) => psParam(a, 'computername', 1)))) {
      const h = c.prog === 'ssh' || c.prog === 'mosh' ? sshHost(c.args) : null
      add('remote', h)
      if (c.from.length) add('network', h)
    }
    if (installs(c)) add('installs')
  }
  // (a walk through the whole home folder says more than "outside the folder")
  if (o.outside && !o.folderIsHome && !found.has('home')) add('outside', ...outsidePaths(cmds, o))
  // "changes files in the folder" only when nothing more serious is said (a push or a copy out says more)
  if (!found.size && shellKind(c4) === 'change') add('changes')
  return RISK_ORDER.filter((k) => found.has(k)).map((k) => {
    const what = [...found.get(k)!].filter(Boolean)
    return what.length ? { kind: k, what } : { kind: k }
  })
}
