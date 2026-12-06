// Moved from web/src/lib/codexToml.ts (which re-exports it) so the paste parser (./paste.ts) reads the same file.
// 내 스킬 가져오기 with Codex (docs/DECISIONS.md "W5"): the remote MCP servers of a picked .codex folder's config.toml
// (`[mcp_servers.<name>]`, https://learn.chatgpt.com/docs/extend/mcp), read in the browser as connection templates
// without a key: { name, url, auth, header? }. Nothing else of the file is kept, and no value that could be a secret
// ever leaves codexTools: env values, header values, bearer token variable names, OAuth settings and every other table
// are read only to stay in step and then dropped.
//
// It is an ALLOWLISTED reader, not a TOML parser: it understands enough of TOML (table headers, dotted and quoted
// keys, basic and literal strings with escapes, multi-line strings, arrays, inline tables, bare numbers, dates and
// booleans, comments, CRLF, a BOM) to walk any file without getting out of step, and keeps only these paths:
//   mcp_servers.<name>.url                      a string: the address (streamable HTTP servers only; shareableUrl:
//                                               https, no user, query, fragment or key, in a path segment or a host
//                                               label too)
//   mcp_servers.<name>.command                  any value: a local (stdio) server, which cannot be shared
//   mcp_servers.<name>.bearer_token_env_var     a string: auth "bearer" (the variable's name is not kept)
//   mcp_servers.<name>.http_headers.<header>    (also env_http_headers, and both as inline tables): the header NAME,
//                                               for auth "header"; its value is never kept
//   mcp_servers.<name>.http_headers_helper      any value: a helper makes the headers (auth "bearer")
//   mcp_servers.<name>.enabled                  false: left out
// The auth: bearer_token_env_var, or an Authorization header in either header list, is "bearer"; else the header is
// env_http_headers' first name (a variable holds its value: the key) before http_headers' first (a fixed value, often
// a client or org name), whatever their order in the file; a helper alone is "bearer"; nothing is "oauth".
// Hostile input never hangs or throws: at most CODEX_TOML_MAX_BYTES (1 MB) are read, every loop step consumes input,
// nesting stops at MAX_DEPTH, strings and keys have a length cap, at most MAX_SERVERS servers are looked at and
// SKILL_SHARE_LIMITS.tools come out. A syntax error drops the server it was in (an unterminated multi-line string ends
// the reading: the rest of the file would be inside it), and the reading goes on at the next line, or at the line the
// error is on when a value ran past its own line (the lines inside a broken value are not read again: each line is
// read about once, so 1 MB of broken lines still takes milliseconds).
//
// codexServers is the paste parser's mode (docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md D1): the same
// reader, but each server's command, args, cwd, env and header values come back too, so a pasted [mcp_servers.x] table
// can fill the connect card's sealed fields. The skills-share path (codexTools) keeps dropping every value, as before.
import { findSecrets, keyInAddress } from '../secrets'
import { SKILL_SHARE_LIMITS, type ShareToolIn } from '../api/skill-shares'

/** How much of config.toml is read. A real one is a few KB, but Codex adds a [projects."<path>"] table for every folder
 * it was trusted in, so a long-used one can pass 64 KB (the earlier cap, which dropped the servers after it without a
 * word); a 1 MB config still reads in about 10 ms. */
export const CODEX_TOML_MAX_BYTES = 1024 * 1024
/** Arrays and inline tables nested deeper than this are a syntax error. */
const MAX_DEPTH = 16
/** A string or a key longer than this is a syntax error (an address is at most 500). */
const MAX_STRING = 4096
/** Parts of one dotted key or table name. */
const MAX_KEY_PARTS = 8
/** Distinct servers looked at. */
const MAX_SERVERS = 200
/** The server's own rule for a header name (server/src/skills/share-check.ts cleanTools). */
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/

/** A syntax error; `fatal`: nothing after it can be read (an unterminated multi-line string). */
class TomlError { constructor(readonly fatal = false) {} }

/** A value as this reader keeps it: a one-line string, a boolean, or "something else" (numbers, dates, arrays,
 * multi-line strings: read past, never kept). Inline tables are flattened into their leaves. */
type Leaf = { t: 'str'; v: string } | { t: 'bool'; v: boolean } | { t: 'strs'; v: string[] } | { t: 'other' }

interface Server {
  url?: string
  stdio?: boolean
  bearer?: boolean
  helper?: boolean
  disabled?: boolean
  /** header names in the order written: env_http_headers' (a variable holds the value: the key) apart from
   * http_headers' (a fixed value, often not the key) */
  envHeaders: string[]
  headers: string[]
  broken?: boolean
  /** the values, for codexServers only (codexTools never reads them) */
  full: CodexServerValues
}

/** One [mcp_servers.<name>] table with its values, as codexServers gives it. Pairs keep the file's order. */
export interface CodexServerValues {
  /** `command` when it is a string */
  command?: string
  /** `args` when it is an array of one-line strings */
  args?: string[]
  cwd?: string
  url?: string
  /** env: [name, value] */
  env: [string, string][]
  /** http_headers: [header, value] (a fixed value) */
  httpHeaders: [string, string][]
  /** env_http_headers: [header, the variable that holds its value] */
  envHttpHeaders: [string, string][]
  /** bearer_token_env_var: the variable that holds the bearer token */
  bearerVar?: string
  /** `command` was there but not a string, or `args` was not an array of strings */
  odd?: boolean
}

const BARE = /[A-Za-z0-9_-]/
const BARE_VALUE = /[A-Za-z0-9_+\-.:]/

class Reader {
  private i = 0
  private readonly n: number
  /** servers by name, in the order they first appear (a Map: a name like "__proto__" is only a key) */
  readonly servers = new Map<string, Server>()
  /** the table the keys below a header go to; null: one this reader does not keep */
  private table: string[] | null = []

  constructor(private readonly s: string) { this.n = s.length }

  read(): void {
    while (this.i < this.n) {
      this.skipBlank()
      if (this.i >= this.n) break
      const start = this.i
      try {
        if (this.s[this.i] === '[') this.header()
        else this.keyValue()
      } catch (e) {
        if (!(e instanceof TomlError)) throw e
        this.breakCurrent()
        if (e.fatal) return
        // on at the next line, or at the line the error is on when a value ran past its own line: the lines inside a
        // broken value are not read again. Read again from each of its lines, an unclosed "k = { a = 1," repeated on
        // every line made each line read the next 17 (MAX_DEPTH + 1): 1 MB took seconds. So every line is read about
        // once, and every step consumes input: nothing can loop.
        const nl = this.s.indexOf('\n', start)
        const next = nl === -1 ? this.n : nl + 1
        const errorLine = this.s.lastIndexOf('\n', Math.min(this.i, this.n) - 1) + 1
        this.i = Math.max(next, errorLine)
      }
    }
  }

  // ---- what is kept

  private server(name: string): Server | null {
    const had = this.servers.get(name)
    if (had) return had
    if (this.servers.size >= MAX_SERVERS) return null
    const s: Server = { envHeaders: [], headers: [], full: { env: [], httpHeaders: [], envHttpHeaders: [] } }
    this.servers.set(name, s)
    return s
  }

  /** the server of the current table, when it is one: a syntax error there drops it */
  private breakCurrent(): void {
    const t = this.table
    if (t && t[0] === 'mcp_servers' && t.length >= 2) {
      const s = this.servers.get(t[1]!)
      if (s) s.broken = true
    }
  }

  private assign(path: readonly string[], leaf: Leaf): void {
    if (path[0] !== 'mcp_servers' || path.length < 3) return
    const s = this.server(path[1]!)
    if (!s) return
    const [key, ...rest] = path.slice(2)
    this.keep(s.full, key!, rest, leaf)
    if (key === 'url' && !rest.length) {
      if (leaf.t !== 'str') s.broken = true
      else if (s.url === undefined) s.url = leaf.v
    } else if (key === 'command' && !rest.length) s.stdio = true
    else if (key === 'bearer_token_env_var' && !rest.length) { if (leaf.t === 'str' && leaf.v.trim()) s.bearer = true }
    else if (key === 'http_headers_helper' && !rest.length) s.helper = true
    else if (key === 'enabled' && !rest.length) { if (leaf.t === 'bool' && !leaf.v) s.disabled = true }
    else if ((key === 'http_headers' || key === 'env_http_headers') && rest.length === 1) {
      // the header's name only; its value (or the variable holding it) stays here
      const list = key === 'env_http_headers' ? s.envHeaders : s.headers
      if (leaf.t === 'str' && HEADER_NAME.test(rest[0]!) && !list.includes(rest[0]!)) list.push(rest[0]!)
    }
  }

  /** codexServers' values; the first value of a key wins, as for url */
  private keep(f: CodexServerValues, key: string, rest: readonly string[], leaf: Leaf): void {
    const str = leaf.t === 'str' ? leaf.v : null
    if (!rest.length) {
      if (key === 'command') { if (str !== null) f.command ??= str; else f.odd = true }
      else if (key === 'args') { if (leaf.t === 'strs') f.args ??= leaf.v; else f.odd = true }
      else if (key === 'cwd' && str !== null) f.cwd ??= str
      else if (key === 'url' && str !== null) f.url ??= str
      else if (key === 'bearer_token_env_var' && str !== null) f.bearerVar ??= str
      return
    }
    if (rest.length !== 1 || str === null) return
    const list = key === 'env' ? f.env : key === 'http_headers' ? f.httpHeaders : key === 'env_http_headers' ? f.envHttpHeaders : null
    if (list && !list.some(([k]) => k === rest[0])) list.push([rest[0]!, str])
  }

  // ---- statements

  private header(): void {
    // [[array of tables]]: nothing of an MCP server is one; its keys are read past
    const array = this.s.startsWith('[[', this.i)
    this.i += array ? 2 : 1
    this.table = null
    this.spaces()
    const path = this.key()
    this.spaces()
    if (!this.s.startsWith(array ? ']]' : ']', this.i)) throw new TomlError()
    this.i += array ? 2 : 1
    this.lineEnd()
    if (array) return
    this.table = path
    // a server's table shows it in the order of the file, even before its keys
    if (path[0] === 'mcp_servers' && path.length >= 2) this.server(path[1]!)
  }

  private keyValue(): void {
    const key = this.key()
    this.spaces()
    if (this.s[this.i] !== '=') throw new TomlError()
    this.i++
    this.spaces()
    const base = this.table
    const leaves: [string[], Leaf][] = []
    this.value(key, leaves, 0)
    this.lineEnd()
    if (!base) return
    for (const [p, leaf] of leaves) this.assign([...base, ...p], leaf)
  }

  // ---- pieces

  /** A dotted key: bare or quoted parts, at most MAX_KEY_PARTS. */
  private key(): string[] {
    const parts: string[] = []
    for (;;) {
      if (parts.length >= MAX_KEY_PARTS) throw new TomlError()
      const c = this.s[this.i]
      if (c === '"') parts.push(this.basic())
      else if (c === "'") parts.push(this.literal())
      else {
        const from = this.i
        while (this.i < this.n && BARE.test(this.s[this.i]!) && this.i - from <= MAX_STRING) this.i++
        if (this.i === from || this.i - from > MAX_STRING) throw new TomlError()
        parts.push(this.s.slice(from, this.i))
      }
      this.spaces()
      if (this.s[this.i] !== '.') return parts
      this.i++
      this.spaces()
    }
  }

  /** A value; its kept leaves go into `out` under `at` (inline tables are flattened). */
  private value(at: string[], out: [string[], Leaf][], depth: number): void {
    if (depth > MAX_DEPTH) throw new TomlError()
    const c = this.s[this.i]
    if (c === '"' || c === "'") {
      if (this.s.startsWith(c.repeat(3), this.i)) { this.multiline(c); out.push([at, { t: 'other' }]); return }
      out.push([at, { t: 'str', v: c === '"' ? this.basic() : this.literal() }])
      return
    }
    if (c === '[') { const strs = this.array(depth); out.push([at, strs ? { t: 'strs', v: strs } : { t: 'other' }]); return }
    if (c === '{') { this.inlineTable(at, out, depth); return }
    const from = this.i
    while (this.i < this.n && BARE_VALUE.test(this.s[this.i]!) && this.i - from <= MAX_STRING) this.i++
    const word = this.s.slice(from, this.i)
    if (!word || word.length > MAX_STRING) throw new TomlError()
    out.push([at, word === 'true' || word === 'false' ? { t: 'bool', v: word === 'true' } : { t: 'other' }])
  }

  /** An array, read past; its items when every one is a one-line string, else null. */
  private array(depth: number): string[] | null {
    this.i++ // [
    const items: [string[], Leaf][] = []
    let strs: string[] | null = []
    for (;;) {
      this.skipBlank()
      if (this.i >= this.n) throw new TomlError()
      if (this.s[this.i] === ']') { this.i++; return strs }
      this.value([], items, depth + 1)
      // an inline table gives no leaf or several: not a list of strings
      const one = items.length === 1 && items[0]![0].length === 0 ? items[0]![1] : null
      if (strs && one?.t === 'str') strs.push(one.v)
      else strs = null
      items.length = 0
      this.skipBlank()
      const c = this.s[this.i]
      if (c === ',') { this.i++; continue }
      if (c === ']') { this.i++; return strs }
      throw new TomlError()
    }
  }

  private inlineTable(at: string[], out: [string[], Leaf][], depth: number): void {
    this.i++ // {
    this.skipBlank()
    if (this.s[this.i] === '}') { this.i++; return }
    for (;;) {
      this.skipBlank()
      if (this.i >= this.n) throw new TomlError()
      const key = this.key()
      if (at.length + key.length > MAX_KEY_PARTS * 2) throw new TomlError()
      this.spaces()
      if (this.s[this.i] !== '=') throw new TomlError()
      this.i++
      this.spaces()
      this.value([...at, ...key], out, depth + 1)
      this.skipBlank()
      const c = this.s[this.i]
      if (c === ',') { this.i++; continue }
      if (c === '}') { this.i++; return }
      throw new TomlError()
    }
  }

  /** "…" on one line, with TOML's escapes. */
  private basic(): string {
    this.i++
    let out = ''
    for (;;) {
      if (this.i >= this.n || out.length > MAX_STRING) throw new TomlError()
      const c = this.s[this.i]!
      if (c === '\n' || c === '\r') throw new TomlError()
      this.i++
      if (c === '"') return out
      if (c !== '\\') { out += c; continue }
      const e = this.s[this.i++]
      const simple: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\u001b', '"': '"', '\\': '\\' }
      if (e !== undefined && Object.hasOwn(simple, e)) { out += simple[e]; continue }
      const len = e === 'u' ? 4 : e === 'U' ? 8 : e === 'x' ? 2 : 0
      const hex = this.s.slice(this.i, this.i + len)
      if (!len || !/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== len) throw new TomlError()
      const cp = parseInt(hex, 16)
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new TomlError()
      out += String.fromCodePoint(cp)
      this.i += len
    }
  }

  /** '…' on one line, as written. */
  private literal(): string {
    const from = ++this.i
    for (;;) {
      if (this.i >= this.n || this.i - from > MAX_STRING) throw new TomlError()
      const c = this.s[this.i]!
      if (c === '\n' || c === '\r') throw new TomlError()
      if (c === "'") { const v = this.s.slice(from, this.i); this.i++; return v }
      this.i++
    }
  }

  /** """…""" or '''…''': read past (never kept). Unterminated: nothing after it can be read. */
  private multiline(q: string): void {
    this.i += 3
    for (;;) {
      if (this.i >= this.n) throw new TomlError(true)
      const c = this.s[this.i]!
      if (q === '"' && c === '\\') { this.i += 2; continue }
      if (this.s.startsWith(q.repeat(3), this.i)) {
        this.i += 3
        // up to two more quotes belong to the string ("""a"""" ends with one quote in it)
        for (let k = 0; k < 2 && this.s[this.i] === q; k++) this.i++
        return
      }
      this.i++
    }
  }

  private spaces(): void {
    while (this.i < this.n && (this.s[this.i] === ' ' || this.s[this.i] === '\t')) this.i++
  }

  /** spaces, line ends and comments */
  private skipBlank(): void {
    while (this.i < this.n) {
      const c = this.s[this.i]
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') this.i++
      else if (c === '#') { const nl = this.s.indexOf('\n', this.i); this.i = nl === -1 ? this.n : nl + 1 }
      else return
    }
  }

  /** the end of a statement: spaces, maybe a comment, then a line end or the end of the file */
  private lineEnd(): void {
    this.spaces()
    if (this.s[this.i] === '#') { const nl = this.s.indexOf('\n', this.i); this.i = nl === -1 ? this.n : nl + 1; return }
    if (this.i >= this.n) return
    if (this.s[this.i] === '\n') { this.i++; return }
    if (this.s.startsWith('\r\n', this.i)) { this.i += 2; return }
    throw new TomlError()
  }
}

/** One line of text people can read: no control or text-direction characters, at most `max` characters. */
const plainName = (v: string, max: number): string | null => {
  const t = v.trim()
  if (!t || [...t].length > max || /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(t)) return null
  return t
}

/** An https address without a user, password, query, fragment, anything findSecrets flags or a key in a path segment
 * or a host label (keyInAddress: the server's own test, server/src/skills/share-check.ts cleanTools); null otherwise. */
export function shareableUrl(raw: string): string | null {
  const v = raw.trim()
  if (!v || v.length > 500 || v.includes('?') || v.includes('#') || /\s/.test(v) || findSecrets(v).length || keyInAddress(v)) return null
  let u: URL
  try { u = new URL(v) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || !u.hostname) return null
  return u.href.length <= 500 && !findSecrets(u.href).length ? u.href : null
}

/**
 * The remote MCP servers of a Codex config.toml as share tools (see the top of this file): https streamable HTTP
 * servers only, each name once, at most SKILL_SHARE_LIMITS.tools. Never throws.
 */
export function codexTools(text: string): ShareToolIn[] {
  const r = readCodexToml(text)
  const out: ShareToolIn[] = []
  const seen = new Set<string>()
  for (const [rawName, s] of r.servers) {
    if (out.length >= SKILL_SHARE_LIMITS.tools) break
    if (s.broken || s.stdio || s.disabled || s.url === undefined) continue
    const name = plainName(rawName, 80)
    const url = shareableUrl(s.url)
    if (!name || !url || findSecrets(name).length) continue
    const key = name.normalize('NFC').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    // Authorization in either list is a bearer token wherever it was written; else the key's header: a variable's
    // (env_http_headers) before a fixed value's (http_headers, often a client or org name), each list in file order
    const auth = [...s.envHeaders, ...s.headers].some((h) => h.toLowerCase() === 'authorization')
    const header = s.envHeaders[0] ?? s.headers[0]
    if (s.bearer || auth || (!header && s.helper)) out.push({ name, url, auth: 'bearer' })
    else if (header) out.push({ name, url, auth: 'header', header })
    else out.push({ name, url, auth: 'oauth' })
  }
  return out
}

function readCodexToml(text: string): Reader {
  const r = new Reader(text.slice(0, CODEX_TOML_MAX_BYTES).replace(/^\uFEFF/, ''))
  try { r.read() } catch { /* a reader bug: what was read before stays, nothing else */ }
  return r
}

/** One server of codexServers: its name as written and its values. */
export interface CodexServer extends CodexServerValues { name: string }

/**
 * The paste parser's mode: every [mcp_servers.<name>] table that reads cleanly and is not `enabled = false`, with its
 * values (secrets included: the caller seals them), in file order, at most MAX_SERVERS. Never throws.
 */
export function codexServers(text: string): CodexServer[] {
  const out: CodexServer[] = []
  for (const [name, s] of readCodexToml(text).servers) {
    if (s.broken || s.disabled) continue
    out.push({ name, ...s.full })
  }
  return out
}
