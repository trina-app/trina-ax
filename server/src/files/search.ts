// A durable empty-ledger lease preserves live search for never-used tenants.
// Once quarantine exists, content passes see only admitted immutable snapshots.
import fs from 'node:fs'
import path from 'node:path'
import { SearchAdmission } from './search-admission'
import { safeText, SAFE_OPS_TEXT } from '../safe-ops/strings'
import { atLeast, type Principal, type RuleSet } from '../policy/access'
import { visiblePath, type FsCtx } from '../policy/authorize'
import { ToolError } from '../policy/errors'
import { walk } from '../policy/resolve'
import { projectZoneFolders } from '../policy/zone'
import { BackgroundTurn, ConverterStopped, extractText, isOffice, OFFICE_EXT, officeWorkersRecheck, type Tools } from './extract'
import { inBackground } from '../tools/isolate'
import { openToRead, readRegular, sha256 } from './store'
import { readMaxBytes, rgThreads } from '../system/limits'
import { cp949Text, isLegacyKorean, isUtf8 } from '@mycel/shared/text-encoding'
import { isFileListName, type SourceLoc } from '@mycel/shared/api'
import { locLabel, locsOfLines, structureOf } from './locations'
import { makePlaceIndex, placesOfLines, readPlaceIndex, writePlaceIndex, type PlaceIndex } from './place-index'
import { textTokens } from './vision'
import type { OutputBudget } from './tool-budget'
import { openDirPinned, openPinned, pinnedMode, readdirPinned, teamPathOf } from '../policy/pinned'
import { Denied } from '../policy/errors'

type Lang = 'ko' | 'en' | 'id' | 'ja' | 'es' | 'zh'

export const RG_BASE = ['--no-config', '--no-ignore', '--hidden', '--no-follow', '--one-file-system', '--max-filesize', '50M',
  '--regex-size-limit', '20M', '--dfa-size-limit', '50M', '--max-columns', '2000', '--max-columns-preview', '--no-messages']
const OFFICE_GLOB = `*.{${OFFICE_EXT.join(',')}}`

const under = (anc: string[], p: string[]) => p.length > anc.length && anc.every((s, i) => s === p[i])
const join = (s: string[]) => (s.length ? s.join('/') : '.')

/** Allowed search roots under `base` for this user, plus the sub-folders inside them that must be skipped. */
export function allowedRoots(fx: FsCtx, rules: RuleSet, user: Principal, base: string[]): { roots: string[]; excludes: string[] } {
  const acc = (s: string[]) => atLeast(rules.access(user, s), 'read')
  // access can only change at a rule folder, at users/<x>, at .system, or (for the owner and admins) at each
  // projects/<name> (the members-only zone, policy/zone.ts) — collect those under base
  const pts = new Map<string, string[]>()
  const add = (s: string[]) => { if (under(base, s)) pts.set(s.join('/'), s) }
  for (const f of rules.boundaryFolders()) if (f !== '') add(f.split('/'))
  add(['users', user.id])
  add(['.system'])
  try { for (const n of readdirPinned(path.join(fx.root, 'users'))) add(['users', n]) } catch {}
  for (const z of projectZoneFolders(fx.root)) add(z)
  const sorted = [...pts.values()].sort((a, b) => a.length - b.length)
  const nearest = (p: string[]) => { let best = base; for (const q of sorted) if (under(q, p) && q.length > best.length) best = q; return best }
  const exists = (s: string[]) => { const w = walk(fx.root, s, false); return !w.problem && w.missing.length === 0 && w.actual.every((n, i) => n === s[i]) }
  const roots: string[] = []
  const excludes: string[] = []
  if (acc(base) && exists(base)) roots.push(join(base))
  for (const p of sorted) {
    const ra = acc(nearest(p)), rp = acc(p)
    if (rp && !ra && exists(p)) roots.push(join(p))
    if (!rp && ra) excludes.push(p.join('/'))
  }
  return { roots, excludes }
}

/** escape glob metacharacters in a literal path (names never contain backslashes) */
export const globEscape = (s: string) => s.replace(/[*?[\]{}!]/g, (c) => '\\' + c)
/** slash-containing globs are anchored at ripgrep's working directory (the team root), checked in tests */
export const excludeArgs = (excludes: string[]) => excludes.flatMap((x) => ['--glob', '!' + globEscape(x), '--glob', '!' + globEscape(x) + '/**'])

interface RgResult { code: number | null; killed: null | 'cap' | 'timeout' | 'abort'; err: string; skipped: number }
/** ripgrep's argv: --threads where the resource limits apply (system/limits.ts rgThreads; else ripgrep's own choice) */
export function rgArgv(rg: string, args: string[]): string[] {
  const t = rgThreads()
  return t ? [rg, '--threads', String(t), ...args] : [rg, ...args]
}

export interface RgRunOpts {
  /** a record longer than this (UTF-16 units) is dropped, also while it arrives, so one long line (a minified file)
   * never fills the memory. ripgrep's --json ignores --max-columns, so content mode needs this cap. */
  maxRecordChars?: number
  /** a --json record over maxRecordChars: its type, path, line number, byte offset and match offsets (the line text
   * itself is never held); without it, or when they cannot be read, the record is skipped (`skipped`) */
  onLong?: (l: LongRecord) => boolean | void
  /** kill ripgrep when this signal aborts (the person started a newer search) */
  signal?: AbortSignal
}

/** What is kept of a --json record over the cap: from its head the type and path, from the part after the line text
 * the line number, the byte offset of the line in the file and the first matches' byte offsets in the line. */
export interface LongRecord { type: 'match' | 'context'; path: { text?: string; bytes?: string }; line: number; offset: number; subs: { start: number; end: number }[] }
/** characters kept of an over-long record's head (type and path: paths are at most 4096 characters, escaped) */
const LONG_HEAD = 16 * 1024
/** characters kept after the line text (line number, byte offset, the first matches) */
const LONG_META = 8 * 1024
/** what follows the line text in a ripgrep --json record. Inside a JSON string a quote is always escaped, so `,"`
 * never occurs in the line text and this marks the end of it */
const LONG_MARK = '},"line_number":'
const LONG_HEAD_RE = /^\{"type":"(match|context)","data":\{"path":(\{"(?:text|bytes)":"(?:[^"\\]|\\.)*"\})/
/** The kept parts of an over-long record, or null when they do not read as one (it is then skipped). */
export function longRecordOf(head: string, meta: string | null): LongRecord | null {
  const h = LONG_HEAD_RE.exec(head)
  if (!h || meta === null) return null
  const m = /^\},"line_number":(\d+),"absolute_offset":(\d+),"submatches":\[/.exec(meta)
  if (!m) return null
  let path: LongRecord['path']
  try { path = JSON.parse(h[2]!) } catch { return null }
  const subs: LongRecord['subs'] = []
  for (const s of meta.matchAll(/\},"start":(\d+),"end":(\d+)\}/g)) { subs.push({ start: Number(s[1]), end: Number(s[2]) }); if (subs.length >= 20) break }
  return { type: h[1] as LongRecord['type'], path, line: Number(m[1]), offset: Number(m[2]), subs }
}

/**
 * Run rg; `onRecord` gets each NUL- or newline-terminated record; return false to stop (result cap).
 *
 * In the team folder on Linux, ripgrep never names a folder it was given from the team root: a folder on the way could
 * be swapped for a link to another group's folder between the permission check and the search (policy/pinned.ts). Each
 * root is opened without a link at any step and searched from there (its working folder `/proc/<pid>/fd/<n>`, `.`; a
 * root that is a file: `/proc/<pid>/fd/<n>` of the file opened), one ripgrep per root, and the paths it reports are
 * put back as team paths. ripgrep follows no link inside (RG_BASE --no-follow).
 */
export async function runRg(rg: string, args: string[], cwd: string, sep: '\n' | '\0', onRecord: (r: string) => boolean | void, timeoutMs: number, o: RgRunOpts = {}): Promise<RgResult> {
  const split = pinnedMode() === 'linux' ? splitRoots(cwd, args) : null
  if (!split) return runRgOnce(rg, args, cwd, sep, onRecord, timeoutMs, o)
  // an option this module does not know (it could take a value and hide the separator): never guessed
  if ('unknown' in split) return { code: 2, killed: null, err: `ripgrep option not known to the team-folder search: ${split.unknown}`, skipped: 0 }
  const until = Date.now() + timeoutMs
  const all: RgResult = { code: 0, killed: null, err: '', skipped: 0 }
  const codes: (number | null)[] = []
  /** a root that could not be searched (anything but "not there"): said in `err` and as exit code 2, never silent */
  const failed = (root: string, why: string) => { codes.push(2); all.err = (all.err + `root not searched: ${root}: ${why}\n`).slice(0, 2000) }
  for (const root of split.roots) {
    const left = until - Date.now()
    if (left <= 0) { all.killed = 'timeout'; break }
    if (o.signal?.aborted) { all.killed = 'abort'; break }
    const rootArgs = rebaseGlobs(split.opts, root)
    if (rootArgs === 'excluded') continue
    let fd: number
    const abs = path.join(cwd, ...(root === '.' ? [] : root.split('/')))
    let file = false
    try {
      // a folder (or the team root itself); a root that is a file is opened as that file
      try { fd = openDirPinned(abs) } catch (e: any) {
        if (e?.code !== 'ENOTDIR') throw e
        fd = openPinned(abs, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK)
        if (!fs.fstatSync(fd).isFile()) { fs.closeSync(fd); failed(root, 'not a folder or a regular file'); continue }
        file = true
      }
    } catch (e: any) {
      // gone: as ripgrep says nothing of a root that is not there (--no-messages); anything else (a link now, no
      // access, too many open files) is a failure the caller sees
      if (e?.code !== 'ENOENT') failed(root, e instanceof Denied ? e.message : String(e?.code ?? e?.message ?? e))
      continue
    }
    try {
      const fdPath = `/proc/${process.pid}/fd/${fd}`
      const back = recordRewriter(file ? { from: fdPath, to: root } : { from: '.', to: root === '.' ? '.' : root })
      const r = await runRgOnce(rg, [...rootArgs, '--', file ? fdPath : '.'], file ? cwd : fdPath, sep, (rec) => {
        const x = back.record(rec)
        return x === null ? undefined : onRecord(x)
      }, left, o.onLong ? { ...o, onLong: (l) => { const x = back.long(l); return x ? o.onLong!(x) : undefined } } : o)
      all.skipped += r.skipped
      if (r.err) all.err = (all.err + r.err).slice(0, 2000)
      codes.push(r.code)
      if (r.killed) { all.killed = r.killed; break }
    } finally { fs.closeSync(fd) }
  }
  // as one ripgrep: 2 an error in any, 0 a match in any, else 1 (nothing matched); null: killed
  all.code = codes.includes(2) ? 2 : codes.includes(0) ? 0 : codes.includes(null) ? null : 1
  return all
}

/** ripgrep options that take a value (the next argument, or `--name=value`) */
const RG_VALUE_OPTS = new Set(['-e', '--regexp', '-f', '--file', '-g', '--glob', '--iglob', '-t', '--type', '-T', '--type-not', '--type-add',
  '-E', '--encoding', '-m', '--max-count', '-A', '--after-context', '-B', '--before-context', '-C', '--context', '--max-filesize',
  '--regex-size-limit', '--dfa-size-limit', '-M', '--max-columns', '--sort', '--sortr', '-j', '--threads', '-d', '--max-depth',
  '--engine', '--path-separator', '-r', '--replace'])
/** ripgrep options without a value that the callers use */
const RG_FLAGS = new Set(['--no-config', '--no-ignore', '--hidden', '--no-follow', '--one-file-system', '--max-columns-preview',
  '--no-messages', '--files', '--null', '-i', '--ignore-case', '-s', '--case-sensitive', '-S', '--smart-case', '-F', '--fixed-strings',
  '-U', '--multiline', '--multiline-dotall', '--json', '--count-matches', '-c', '--count', '--with-filename', '-H', '--no-filename',
  '-l', '--files-with-matches', '--glob-case-insensitive', '-n', '--line-number', '-N', '--no-line-number', '--no-heading',
  '-a', '--text', '-0', '-w', '--word-regexp', '-x', '--line-regexp', '-v', '--invert-match', '--pcre2', '-P', '-o', '--only-matching',
  '--crlf', '--color=never', '--column', '--trim', '-q', '--quiet', '--stats'])

type RgOpt = { name: string; value?: string; joined?: boolean }

/**
 * A ripgrep run in the team root, parsed: its options (each with its value: a pattern after -e is a value, never an
 * option or the separator, whatever it reads) and the roots after the first `--` that is not a value. null: not the
 * team root, or no roots (one plain run, from the team root itself). `unknown`: an option not known here.
 */
function splitRoots(cwd: string, args: string[]): { opts: RgOpt[]; roots: string[] } | { unknown: string } | null {
  const t = teamPathOf(cwd)
  if (!t || t.segs.length) return null
  const opts: RgOpt[] = []
  let i = 0
  for (; i < args.length; i++) {
    const a = args[i]!
    if (a === '--') break
    const eq = a.startsWith('--') ? a.indexOf('=') : -1
    const name = eq > 0 ? a.slice(0, eq) : a
    if (RG_VALUE_OPTS.has(name)) {
      if (eq > 0) { opts.push({ name, value: a.slice(eq + 1), joined: true }); continue }
      if (i + 1 >= args.length) return { unknown: `${a} without its value` }
      opts.push({ name, value: args[++i]! })
      continue
    }
    if (RG_FLAGS.has(a)) { opts.push({ name: a }); continue }
    return { unknown: a }
  }
  if (i >= args.length - 1) return null
  const roots = args.slice(i + 1).map((r) => r.replace(/^\.\//, '').replace(/\/+$/, '') || '.')
  if (roots.some((r) => r.startsWith('/') || r.split('/').includes('..'))) return { unknown: 'a root outside the team folder' }
  return { opts, roots }
}

/**
 * The options of a run in the team root, for a run from `root`: an exclusion glob anchored at the team root (excludeArgs:
 * `!<path>`, `!<path>/**`) is kept below `root` (its path made relative to it) and left out elsewhere; a glob without
 * a slash (a name) stays; every other option goes as it was given. 'excluded': `root` itself is excluded.
 */
function rebaseGlobs(opts: readonly RgOpt[], root: string): string[] | 'excluded' {
  const out: string[] = []
  const pre = root === '.' ? '' : globEscape(root) + '/'
  const emit = (o: RgOpt, value = o.value) => { if (value === undefined) out.push(o.name); else if (o.joined) out.push(`${o.name}=${value}`); else out.push(o.name, value) }
  for (const o of opts) {
    if (o.name !== '--glob' && o.name !== '-g' && o.name !== '--iglob') { emit(o); continue }
    const g = o.value!
    const neg = g.startsWith('!'), body = neg ? g.slice(1) : g
    if (!body.includes('/') || !pre) { emit(o); continue }
    // a path glob that is not an exclusion: matched against the path from the team root, so given as it was would
    // match nothing below a root; the callers never make one (a person's path glob is matched in search.ts itself)
    if (!neg) { emit(o, body.startsWith(pre) ? body.slice(pre.length) : g); continue }
    const dir = body.replace(/\/\*\*$/, '')
    if (pre.startsWith(dir + '/')) return 'excluded'
    if (body.startsWith(pre)) emit(o, '!' + body.slice(pre.length))
  }
  return out
}

/** ripgrep's output from a run in a root, its paths put back as team paths (`from`: what ripgrep printed for the
 * root, `.` or the descriptor's path; `to`: the root's team path). A record whose path is not text is dropped. */
function recordRewriter(m: { from: string; to: string }) {
  const json = (s: string) => JSON.stringify(s).slice(1, -1)
  const fix = (p: string): string | null => {
    if (m.from === '.') {
      if (m.to === '.') return p
      if (p.startsWith('./')) return `${m.to}/${p.slice(2)}`
      return p === '.' ? m.to : null
    }
    return p === m.from ? m.to : p.startsWith(m.from + '/') ? m.to + p.slice(m.from.length) : null
  }
  const textKey = '"path":{"text":"'
  return {
    record(rec: string): string | null {
      if (rec.startsWith('{')) {
        // --json: the path is the first one in the record; a quote in the line text is always escaped
        if (rec.includes('"path":{"bytes":"')) return null
        const at = rec.indexOf(textKey)
        if (at < 0) return rec
        const start = at + textKey.length
        const end = rec.indexOf('"', start)
        const p = (() => { try { return JSON.parse(rec.slice(start - 1, end + 1)) as string } catch { return null } })()
        const q = p === null ? null : fix(p)
        return q === null ? null : rec.slice(0, start) + json(q) + rec.slice(end)
      }
      // a path first (--files, --files-with-matches, --null with a count after it), maybe after a newline
      const nl = rec.startsWith('\n') ? '\n' : ''
      const body = nl ? rec.slice(1) : rec
      const z = body.indexOf('\0')
      const p = z >= 0 ? body.slice(0, z) : body
      const q = fix(p)
      return q === null ? null : nl + q + (z >= 0 ? body.slice(z) : '')
    },
    long(l: LongRecord): LongRecord | null {
      if (l.path.text === undefined) return null
      const q = fix(l.path.text)
      return q === null ? null : { ...l, path: { text: q } }
    },
  }
}

async function runRgOnce(rg: string, args: string[], cwd: string, sep: '\n' | '\0', onRecord: (r: string) => boolean | void, timeoutMs: number, o: RgRunOpts = {}): Promise<RgResult> {
  if (o.signal?.aborted) return { code: null, killed: 'abort', err: '', skipped: 0 }
  const p = Bun.spawn(rgArgv(rg, args), { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { PATH: '/usr/bin:/bin' } })
  let killed: RgResult['killed'] = null
  const t = setTimeout(() => { killed = 'timeout'; p.kill('SIGKILL') }, timeoutMs)
  const onAbort = () => { if (!killed) killed = 'abort'; p.kill('SIGKILL') }
  o.signal?.addEventListener('abort', onAbort, { once: true })
  const errP = new Response(p.stderr).text()
  const dec = new TextDecoder()
  const cap = o.maxRecordChars ?? Infinity
  let buf = ''
  /** while the rest of an over-long record arrives: its head, the part after its line text (once seen), and the last
   * characters before (the mark can span two chunks); the line text itself is dropped up to the next separator */
  let long: { head: string; meta: string | null; tail: string } | null = null
  let skipped = 0
  /** an over-long record is done: to onLong (false: stop), or skipped */
  const endLong = (l: { head: string; meta: string | null }) => {
    const r = o.onLong ? longRecordOf(l.head, l.meta) : null
    if (!r) { skipped++; return true }
    return o.onLong!(r) !== false
  }
  /** more text of the over-long record (the separator not in it) */
  const feedLong = (l: NonNullable<typeof long>, part: string) => {
    if (l.meta !== null) { if (l.meta.length < LONG_META) l.meta += part.slice(0, LONG_META - l.meta.length); return }
    const both = l.tail + part
    const at = both.indexOf(LONG_MARK)
    if (at >= 0) l.meta = both.slice(at, at + LONG_META)
    else l.tail = both.slice(-LONG_MARK.length)
  }
  const startLong = (text: string) => { const l = { head: text.slice(0, LONG_HEAD), meta: null as string | null, tail: '' }; feedLong(l, text); return l }
  try {
    outer: for await (const chunk of p.stdout) {
      let s = dec.decode(chunk, { stream: true })
      if (long) {
        const i = s.indexOf(sep)
        feedLong(long, i < 0 ? s : s.slice(0, i))
        if (i < 0) continue
        s = s.slice(i + 1)
        const l = long; long = null
        if (!endLong(l)) { killed = 'cap'; p.kill('SIGKILL'); break outer }
      }
      buf += s
      let i
      while ((i = buf.indexOf(sep)) >= 0) {
        const rec = buf.slice(0, i); buf = buf.slice(i + 1)
        if (rec.length > cap) { if (!endLong(startLong(rec))) { killed = 'cap'; p.kill('SIGKILL'); break outer } continue }
        if (rec && onRecord(rec) === false) { killed = 'cap'; p.kill('SIGKILL'); break outer }
      }
      if (buf.length > cap) { long = startLong(buf); buf = '' }
    }
  } catch {}
  if (!killed && long) endLong(long)
  else if (!killed && buf) onRecord(buf)
  const code = await p.exited
  clearTimeout(t)
  o.signal?.removeEventListener('abort', onAbort)
  return { code, killed, err: (await errP).slice(0, 2000), skipped }
}

const strip = (p: string) => p.replace(/^\.\//, '')

/** bytes of a file that grep reads to see if it is valid UTF-8 */
const UTF8_PROBE = 64 * 1024
/** the largest file ripgrep searches (RG_BASE --max-filesize) */
const RG_MAX_FILE = 50 * 1024 * 1024

/**
 * True when a file is legacy Korean text by the shared rule (CP949, as `read` decodes it). Only a file whose first
 * 64 KB are not valid UTF-8 is read in full, so a grep with many hits does not read every file. A file that is valid
 * UTF-8 in its first 64 KB but not after is thus taken as UTF-8.
 */
export function legacyKoreanFile(abs: string): boolean {
  let fd: number
  // as store.ts readRegular: O_NONBLOCK, so a FIFO put in place of a file cannot block the server; regular files with
  // one link only
  try { fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | (fs.constants.O_NONBLOCK ?? 0)) } catch { return false }
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.nlink > 1 || st.size > RG_MAX_FILE) return false
    const read = (n: number) => {
      const b = Buffer.alloc(n)
      let off = 0
      while (off < n) { const k = fs.readSync(fd, b, off, n - off, off); if (k <= 0) break; off += k }
      return b.subarray(0, off)
    }
    return legacyKoreanHead(read(Math.min(st.size, UTF8_PROBE)), st.size, () => read(st.size))
  } catch { return false } finally { fs.closeSync(fd) }
}

/** Classify admitted buffers directly: no extra filesystem probe of each snapshot. */
function legacyKoreanHead(head: Buffer, size: number, wholeFile: () => Buffer): boolean {
  const whole = head.length >= size
  // A character cut at the end of the probe is not an error.
  for (let drop = 0; drop <= (whole ? 0 : 3) && drop < head.length; drop++) if (isUtf8(head.subarray(0, head.length - drop))) return false
  return isLegacyKorean(whole ? head : wholeFile())
}

// ---------------- office text sidecar cache ----------------
/** Extracted text of .docx/.pptx/.xlsx/.pdf files, mirrored under <dataDir>/textcache/<path>.txt (server-only). */
/** The text format of the cache. Change it when extractText gives other text for the same file (2: docx headers,
 * footers and comments, pptx notes and charts; 3: body lines that start like a section label are indented; 6: slide
 * labels, Word / Hangul headings, sheet ranges and `# row N` lines, OCR page breaks, files/locations.ts; 7: a Word
 * title, subtitle, author and date, and spreadsheet formulas next to their values; 8: Word tracked changes and Excel
 * charts, ooxml.ts), so the old text is made again. */
export const TEXT_CACHE_VERSION = '8'
/** older formats whose text is still right, only without the newer labels: kept at the update (grep goes on using it)
 * and made again in the background (OfficeCache.upgradeOld); any other older format is removed at start */
const UPGRADABLE_VERSIONS = new Set(['5', '6', '7'])
/** the formats whose text format 7 changed (a Word or OpenDocument title; spreadsheet formulas) */
const V7_CHANGED = new Set(['docx', 'odt', 'xlsx', 'xls', 'ods'])
/** format 8 changed only the text of .docx and .xlsx files (tracked changes, charts): another file of format 7 is still
 * current, so a PDF, deck or Hangul file is not made again */
const CHANGED_IN_8 = /\.(?:docx|xlsx)$/i
const VERSION_FILE = '.format-version' // cache files all end in .txt, so no file of the team folder has this name
/** What the folder's version file says: the oldest format whose server may use the folder's text as its own. Format 6
 * text only adds label lines that a format-5 server reads as plain text (it parses none of them), so the file keeps
 * saying 5 and 0.2.16 keeps the cache after a rollback instead of emptying it; each file's own sidecar says its format
 * (current()), and what 0.2.16 writes meanwhile has none, so it is made again after the next update. A later format
 * that a format-5 server must not use raises this too. '6' was written by test builds before the rollback fix. */
const FOLDER_VERSION = '5'
const KEPT_FOLDER_VERSIONS = new Set([FOLDER_VERSION, ...UPGRADABLE_VERSIONS, TEXT_CACHE_VERSION])

/** office files extracted at the same time by one server (foreground and background together) */
export const OFFICE_EXTRACT_PARALLEL = 4
/** the most office files that wait in the background queue; more are left to a later search */
const OFFICE_QUEUE_MAX = 10_000
/** the most office files that wait in the background queue for one owner; more are left to a later search */
export const OFFICE_QUEUE_PER_OWNER = 200
/** the owner of the files that the AI grep (and other callers without a person) adds to the background queue; a
 * person's owner key is 'user:' + id, so no user id can be the same key */
export const OFFICE_SYSTEM_OWNER = 'system'

/**
 * A file whose converters were stopped (files/extract.ts ConverterStopped: the wall clock, a SIGKILL from the
 * converter cgroup's memory.max) gets no text: on a busy server that can pass (a background converter waits for the
 * CPU behind people's work), and an empty text would stand for "no text" until the file changes. Its version is left
 * stale and tried again after OFFICE_RETRY_FIRST_MS, then OFFICE_RETRY_FACTOR times as long after each stop; until
 * then no search tries it (grep counts it in `retryLater`). Until the last try a part a converter was stopped on
 * fails the whole text (Tools.stoppedPartFails), and a retry runs at the caller's priority; the last try runs its
 * converters at normal priority with the normal limits (as a foreground extraction), so the final word comes from such
 * a run, and keeps a stopped part's labelled line. After OFFICE_RETRY_MAX stopped tries an empty text is kept for that
 * version, as for any file that has no text. Kept in memory: a restart tries such a file again.
 */
export const OFFICE_RETRY_MAX = 3
export const OFFICE_RETRY_FIRST_MS = 2 * 60_000
const OFFICE_RETRY_FACTOR = 4
/** the most files whose retry is remembered; the oldest is forgotten (it is then tried as a new file) */
const OFFICE_RETRY_TRACKED_MAX = 10_000
/** the version of a file a retry is for: a changed file is a new file */
const retryVersion = (st: fs.Stats) => `${st.dev}:${st.ino}:${Math.floor(st.mtimeMs)}:${st.size}`

/** one extraction job: it waits with low priority until a foreground caller needs the same file */
interface ExtractTicket { low: boolean; wake?: () => void }

export interface OfficeRefreshOpts {
  /** office files extracted before the answer (default 40); the rest go to the background queue */
  budget?: number
  /** the time limit of the listing (default 60 s) */
  listTimeoutMs?: number
  /** a time (Date.now()) after which refresh stops waiting: files not extracted by then go on in the background */
  deadline?: number
  /** stop waiting when this signal aborts */
  signal?: AbortSignal
  /** the person whose search adds files to the background queue (default OFFICE_SYSTEM_OWNER). The worker takes
   * files from each owner in turn, and one owner has at most OFFICE_QUEUE_PER_OWNER files in the queue. */
  owner?: string
}

export class OfficeCache {
  private inflight = new Map<string, { job: Promise<void>; ticket: ExtractTicket }>()
  private marked = false
  /** extraction slots in use, and the jobs that wait for one: a foreground job (the AI grep, an upload) gets a free
   * slot before a background job, until that job's turn (extract.ts BackgroundTurn) */
  private active = 0
  private waitingHigh: (() => void)[] = []
  private waitingLow: (() => void)[] = []
  private turn = new BackgroundTurn(() => this.now())
  /** the background queue: per owner (in turn order) the files in order, each with the mtime it had when it was
   * added; `owners` gives the owner of each queued path (each path is queued once). One worker. */
  private queue = new Map<string, Map<string, number>>()
  private owners = new Map<string, string>()
  private worker: Promise<void> | null = null
  /** files whose converters a limit stopped (OFFICE_RETRY_MAX): the version, the stopped tries, the next try's time */
  private retries = new Map<string, { version: string; tries: number; next: number }>()
  constructor(readonly dir: string, private fx: FsCtx, private tools: Tools) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    // text of an older format is removed; an empty cache gets the version file only with its first text (a fresh
    // server leaves the folder empty)
    let version: string | null = null
    try { version = fs.readFileSync(path.join(dir, VERSION_FILE), 'utf8').trim() } catch {}
    if (version && KEPT_FOLDER_VERSIONS.has(version)) {
      // each file's own sidecar says its format (current()): text of an upgradable older format is kept and made
      // again in the background (upgradeOld)
      if (version !== FOLDER_VERSION) fs.writeFileSync(path.join(dir, VERSION_FILE), FOLDER_VERSION + '\n', { mode: 0o600 })
      this.marked = true
      return
    }
    for (const e of fs.readdirSync(dir)) fs.rmSync(path.join(dir, e), { recursive: true, force: true })
  }
  /** the file's cached text is of the current format (text kept from an upgradable older format is fresh, not current) */
  current(rel: string): boolean {
    const format = (this.provenance(rel) as { format?: string } | null)?.format
    // format 7 changed only Word and spreadsheet text, format 8 only .docx and .xlsx text: a PDF's or a deck's format-6
    // or format-7 text (OCR included) is not made again
    if (format === TEXT_CACHE_VERSION) return true
    if (format === '7') return !CHANGED_IN_8.test(rel)
    return format === '6' && !V7_CHANGED.has(rel.slice(rel.lastIndexOf('.') + 1).toLowerCase())
  }
  cachePath(rel: string) { return path.join(this.dir, rel + '.txt') }
  /** the place index of a large text (files/place-index.ts) */
  placesPath(rel: string) { return this.cachePath(rel) + '.places.json' }
  private provenance(rel: string): { source: string; text: string } | null {
    try { return JSON.parse(readRegular(this.cachePath(rel) + '.source.json', 1024).bytes.toString('utf8')) } catch { return null }
  }
  /** Bind cached text to its actual extraction source, including across path
   * replacement and concurrent cache writers. A pathname/mtime is not provenance. */
  admittedText(rel: string, source: Buffer, admission: SearchAdmission) {
    const meta = this.provenance(rel)
    if (!meta || meta.source !== sha256(source) || this.fx.quarantine?.hasHash(meta.source)) return null
    const abs = this.cachePath(rel)
    const text = admission.read(abs, () => fs.lstatSync(abs), undefined, { serverOwned: true })
    return text && meta.text === sha256(text.bytes) ? { ...text, hash: meta.text } : null
  }
  fresh(rel: string, st: fs.Stats) {
    if (this.fx.quarantine?.hasFile(path.join(this.fx.root, rel))) return false
    if (this.fx.quarantine) {
      const meta = this.provenance(rel)
      if (!meta || this.fx.quarantine.hasHash(meta.source)) return false
      // Once quarantine exists, same-mtime replacements also need a source hash
      // check so an old sidecar is re-extracted instead of silently reused.
      if (this.fx.quarantine.db.query('SELECT 1 FROM safe_ops_artifacts LIMIT 1').get()) {
        try { if (meta.source !== sha256(readRegular(path.join(this.fx.root, rel), RG_MAX_FILE).bytes)) return false } catch { return false }
      }
    }
    try { return Math.floor(fs.statSync(this.cachePath(rel)).mtimeMs) === Math.floor(st.mtimeMs) } catch { return false }
  }
  /** the text of one file (a test can replace it); `lastTry`: a part a converter was stopped on gives a labelled line
   * (as for a read) instead of failing the text */
  protected extract(rel: string, bytes: Buffer, o: { lastTry?: boolean } = {}): Promise<string> {
    return extractText(rel, bytes, { ...this.tools, stoppedPartFails: !o.lastTry })
  }
  /** the clock of the retries (a test can replace it) */
  protected now(): number { return Date.now() }
  /** the retry of this version of rel, if its converters were stopped (OFFICE_RETRY_MAX) */
  private retryOf(rel: string, st: fs.Stats) {
    const r = this.retries.get(rel)
    return r && r.version === retryVersion(st) ? r : undefined
  }
  /** this version of rel waits for its retry: its converters were stopped by a limit a short while ago */
  waitsForRetry(rel: string, st: fs.Stats): boolean {
    const r = this.retryOf(rel, st)
    return !!r && this.now() < r.next
  }
  private noteStopped(rel: string, st: fs.Stats, tries: number) {
    this.retries.delete(rel)
    if (this.retries.size >= OFFICE_RETRY_TRACKED_MAX) this.retries.delete(this.retries.keys().next().value!)
    this.retries.set(rel, { version: retryVersion(st), tries, next: this.now() + OFFICE_RETRY_FIRST_MS * OFFICE_RETRY_FACTOR ** (tries - 1) })
  }
  private async slot<T>(f: () => Promise<T>, t: ExtractTicket): Promise<T> {
    // a low job also waits while a foreground job waits, so a freed slot goes to the foreground first, until its turn
    while (this.active >= OFFICE_EXTRACT_PARALLEL || (t.low && this.waitingHigh.length && !this.turn.due())) {
      if (t.low) {
        this.turn.wait()
        // woken for a slot it may not take after all (two ended at once): it goes to the first foreground job in line
        if (this.active < OFFICE_EXTRACT_PARALLEL) this.waitingHigh.shift()?.()
      }
      await new Promise<void>((r) => { t.wake = r; (t.low ? this.waitingLow : this.waitingHigh).push(r) })
      t.wake = undefined
    }
    this.active++
    if (t.low) this.turn.restart(this.waitingLow.length > 0)
    else this.turn.pass()
    try { return await f() } finally {
      this.active--
      const next = (this.turn.due() ? this.waitingLow.shift() : undefined) ?? this.waitingHigh.shift() ?? this.waitingLow.shift()
      next?.()
    }
  }
  /** a foreground caller joins a low job: the job gets high priority (it moves to the foreground waiters) */
  private raise(t: ExtractTicket) {
    if (!t.low) return
    t.low = false
    // past this queue its converter may be waiting for an office worker as background work
    officeWorkersRecheck()
    const wake = t.wake
    if (!wake) return
    const i = this.waitingLow.indexOf(wake)
    if (i < 0) return
    this.waitingLow.splice(i, 1)
    if (!this.waitingLow.length) this.turn.restart(false)
    // a free slot: the job checks again at once; else it waits with the foreground jobs
    if (this.active < OFFICE_EXTRACT_PARALLEL) wake(); else this.waitingHigh.push(wake)
  }
  private write(rel: string, text: string, st: fs.Stats, source = '') {
    const dst = this.cachePath(rel)
    if (!this.marked) { fs.writeFileSync(path.join(this.dir, VERSION_FILE), FOLDER_VERSION + '\n', { mode: 0o600 }); this.marked = true }
    fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 })
    const bytes = Buffer.from(text)
    const hash = sha256(bytes)
    // a large text gets its place index (grep's labels, files/place-index.ts), made from the very file written
    let places: PlaceIndex | null = null
    // the old index goes first, so it is never left next to a text it was not made from (a failed write below)
    try { fs.rmSync(this.placesPath(rel), { force: true }) } catch {}
    const fd = fs.openSync(dst, 'w+', 0o600)
    try {
      fs.writeFileSync(fd, bytes)
      fs.futimesSync(fd, st.atime, st.mtime)
      try { places = makePlaceIndex(fd, structureOf(rel), hash) } catch {}
    } finally { fs.closeSync(fd) }
    fs.writeFileSync(dst + '.source.json', JSON.stringify({ source, text: hash, format: TEXT_CACHE_VERSION }), { mode: 0o600 })
    writePlaceIndex(this.placesPath(rel), places)
  }
  /**
   * The places of some lines of rel's cached text at `abs` (files/locations.ts locsOfLines), read in pieces up to the
   * last line asked for, from the last point of its place index before each line where it has a usable one. `abs`
   * is the cache itself (a live search), or an admitted copy of it whose sha256 is `admitted`. Null when the text
   * cannot be read.
   */
  linePlaces(abs: string, rel: string, lines: number[], admitted?: string): Map<number, SourceLoc> | null {
    let fd: number
    try { fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | (fs.constants.O_NONBLOCK ?? 0)) } catch { return null }
    try {
      const st = fs.fstatSync(fd)
      if (!st.isFile() || st.nlink > 1 || st.size > RG_MAX_FILE) return null
      const kind = structureOf(rel)
      return placesOfLines(fd, st.size, kind, lines, kind ? readPlaceIndex(this.placesPath(rel), kind, st, admitted) : null)
    } catch { return null } finally { fs.closeSync(fd) }
  }
  /**
   * (Re)extract one file unless its text is fresh; content is read through the checked fd. When the file cannot be
   * read (too large, no access, not a regular file), its old text is removed: an empty text with the file's mtime
   * stands for "no text for this version", so the next search does not try it again until the file changes. When the
   * file is gone, its text is deleted. A converter that a limit stopped leaves the file stale for a later retry
   * (OFFICE_RETRY_MAX).
   */
  update(rel: string, o: { background?: boolean; upgrade?: boolean } = {}): Promise<void> {
    const running = this.inflight.get(rel)
    if (running) { if (!o.background) this.raise(running.ticket); return running.job }
    const ticket: ExtractTicket = { low: !!o.background }
    const job = this.slot(async () => {
      const abs = path.join(this.fx.root, ...rel.split('/'))
      let lst: fs.Stats
      try { lst = fs.lstatSync(abs) } catch { this.retries.delete(rel); fs.rmSync(this.cachePath(rel), { force: true }); return }
      if (this.fx.quarantine?.hasFile(abs)) { this.retries.delete(rel); fs.rmSync(this.cachePath(rel), {force:true}); return }
      // `upgrade`: text kept from an older format is made again too
      const kept = this.fresh(rel, lst)
      if (kept && (!o.upgrade || this.current(rel))) return
      // converters stopped by a limit a short while ago: not again before the retry's time
      const retry = this.retryOf(rel, lst)
      if (retry && this.now() < retry.next) return
      const lastTry = (retry?.tries ?? 0) + 1 >= OFFICE_RETRY_MAX
      let got: { bytes: Buffer; st: fs.Stats }
      try { got = readRegular(abs, Math.min(50 * 1024 * 1024, readMaxBytes()), lst) } catch (e) {
        try { if (lst.isFile()) this.write(rel, '', lst); else fs.rmSync(this.cachePath(rel), { force: true }) } catch { fs.rmSync(this.cachePath(rel), { force: true }) }
        throw e
      }
      const admission = new SearchAdmission(this.fx.quarantine)
      try {
        // Re-read by identity and lease the exact bytes across async extraction.
        const input = admission.read(abs, () => {
          if (this.fx.quarantine?.hasFile(abs)) return false
          return fs.lstatSync(abs)
        }, Math.min(50 * 1024 * 1024, readMaxBytes()))
        if (!input) { fs.rmSync(this.cachePath(rel), { force: true }); return }
        let text: string
        // a background job's converters run below interactive work (tools/isolate.ts backgroundPrefix) while no
        // foreground caller has joined it; those of the last try at normal priority, and they still wait behind
        // people's work for an office worker
        try { text = await inBackground(() => ticket.low && !lastTry, () => this.extract(rel, input.bytes, { lastTry }), () => ticket.low) } catch (e) {
          // an upgrade that fails (a timeout on a busy server, the converters' memory limit) keeps the older text of
          // these very bytes: grep goes on with it, and the next start tries again
          if (kept && this.provenance(rel)?.source === sha256(input.bytes)) return
          // stopped by a limit: no text yet, tried again later (up to OFFICE_RETRY_MAX tries)
          if (e instanceof ConverterStopped && !lastTry) { this.noteStopped(rel, input.st, (retry?.tries ?? 0) + 1); return }
          text = ''
        }
        this.retries.delete(rel)
        this.write(rel, text, input.st, sha256(input.bytes))
      } finally { admission.close() }
    }, ticket).finally(() => this.inflight.delete(rel))
    this.inflight.set(rel, { job, ticket })
    return job
  }
  /**
   * Make again, in the background, the text kept from an older format at the update (UPGRADABLE_VERSIONS): newest
   * first, one file at a time with background priority (a person's grep or upload goes first), and after each file a
   * pause as long as it took, so it takes at most half of one extraction slot. Until a file is done, grep uses its old
   * text. Each file's sidecar says its format, so after a restart it goes on with what is left. Returns the files done.
   */
  async upgradeOld(o: { signal?: AbortSignal; minPauseMs?: number } = {}): Promise<number> {
    const old: { rel: string; mtime: number }[] = []
    // the scan reads every sidecar: it lets the server's other work (chats) in every few hundred files, so tens of
    // thousands of documents on a small server do not hold up the event loop at once
    let seen = 0
    const visit = async (sub: string): Promise<void> => {
      let names: fs.Dirent[]
      try { names = fs.readdirSync(path.join(this.dir, sub), { withFileTypes: true }) } catch { return }
      for (const e of names) {
        if (o.signal?.aborted) return
        if (++seen % 256 === 0) await new Promise<void>((r) => setImmediate(r))
        const rel = sub ? `${sub}/${e.name}` : e.name
        if (e.isDirectory()) await visit(rel)
        else if (e.isFile() && e.name.endsWith('.txt.source.json')) {
          const src = rel.slice(0, -'.txt.source.json'.length)
          if (this.current(src)) continue
          try { old.push({ rel: src, mtime: fs.statSync(this.cachePath(src)).mtimeMs }) } catch {}
        }
      }
    }
    await visit('')
    old.sort((a, b) => b.mtime - a.mtime)
    let done = 0
    for (const { rel } of old) {
      if (o.signal?.aborted) break
      const t0 = Date.now()
      await this.update(rel, { background: true, upgrade: true }).catch(() => {})
      done++
      const pause = Math.max(o.minPauseMs ?? 100, Date.now() - t0)
      await new Promise<void>((r) => { const t = setTimeout(r, pause); o.signal?.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) })
    }
    return done
  }
  /** for tests and tools: resolves when no extraction runs and the background queue is empty */
  async idle() { while (this.worker || this.inflight.size) await Promise.all([this.worker, ...[...this.inflight.values()].map((x) => x.job)].map((p) => p?.catch(() => {}))) }
  /** for tests: files in the background queue (also the one the worker extracts now) */
  queued() { return this.owners.size + (this.worker ? 1 : 0) }
  /**
   * Add stale files to the one background queue of the server, for `owner`. A file that waits (any owner) or is being
   * extracted is not added again. One owner has at most OFFICE_QUEUE_PER_OWNER files in the queue. When the whole
   * queue is full, an owner with fewer files takes the place of the last file of the owner with the most files, so a
   * new owner can always add files. Files that are not added are left to a later search. Returns the number of the
   * items that wait or are being extracted after the call.
   */
  private enqueue(items: { rel: string; mtime: number }[], owner: string): number {
    let accepted = 0
    for (const { rel, mtime } of items) {
      if (this.inflight.has(rel)) { accepted++; continue }
      const had = this.owners.get(rel)
      if (had !== undefined) { this.queue.get(had)!.set(rel, mtime); accepted++; continue }
      const mine = this.queue.get(owner)
      if ((mine?.size ?? 0) >= OFFICE_QUEUE_PER_OWNER) continue
      if (this.owners.size >= OFFICE_QUEUE_MAX && !this.dropFromLargest(mine?.size ?? 0)) continue
      if (mine) mine.set(rel, mtime); else this.queue.set(owner, new Map([[rel, mtime]]))
      this.owners.set(rel, owner)
      accepted++
    }
    this.startWorker()
    return accepted
  }
  /** remove the last file of the owner with the most files, when that owner has more than `than` files */
  private dropFromLargest(than: number): boolean {
    let big: Map<string, number> | undefined
    for (const m of this.queue.values()) if (!big || m.size > big.size) big = m
    if (!big || big.size <= than + 1) return false
    const last = [...big.keys()].pop()!
    big.delete(last); this.owners.delete(last)
    return true
  }
  /** the next file of the background queue: the first file of the first owner; that owner then goes to the end */
  private takeNext(): string | undefined {
    for (const [owner, files] of this.queue) {
      this.queue.delete(owner)
      const [first] = files.keys()
      if (first === undefined) continue
      files.delete(first); this.owners.delete(first)
      if (files.size) this.queue.set(owner, files)
      return first
    }
    return undefined
  }
  private startWorker() {
    if (this.worker || !this.owners.size) return
    this.worker = (async () => {
      // one worker with low priority: it holds at most one extraction slot, and a foreground job gets a free slot first
      for (let r = this.takeNext(); r !== undefined; r = this.takeNext()) await this.update(r, { background: true }).catch(() => {})
    })().finally(() => { this.worker = null; this.startWorker() })
  }
  /**
   * Make sure cached text exists for the office files under the roots. Extracts at most `budget` now and waits for
   * them until `deadline`; the rest (and those still running at the deadline) go on in the background. `pending` is
   * the number of files whose text was not ready at the answer and that wait or are being extracted; `notQueued` is
   * the number of the other stale files (the queue did not take them; a later search adds them); `retryLater` the
   * number of those whose converters a limit stopped (OFFICE_RETRY_MAX): they are not tried before their retry time.
   */
  async refresh(rg: string, roots: string[], excludes: string[], filter: (rel: string) => fs.Stats | null, o: OfficeRefreshOpts = {}): Promise<{ pending: number; notQueued: number; retryLater: number; timedOut: boolean }> {
    if (!roots.length) return { pending: 0, notQueued: 0, retryLater: 0, timedOut: false }
    const budget = o.budget ?? 40
    const stale: string[] = []
    const stats = new Map<string, fs.Stats>()
    let retryLater = 0
    const listTimeout = Math.max(1, Math.min(o.listTimeoutMs ?? 60000, o.deadline ? o.deadline - Date.now() : Infinity))
    const listed = await runRg(rg, ['--files', '--null', ...RG_BASE, '--glob-case-insensitive', '--glob', OFFICE_GLOB, ...excludeArgs(excludes), '--', ...roots], this.fx.root, '\0', (r) => {
      const rel = strip(r); if (!isOffice(rel)) return
      const st = filter(rel); if (!st || this.fresh(rel, st)) return
      if (this.waitsForRetry(rel, st)) { retryLater++; return }
      stale.push(rel); stats.set(rel, st)
    }, listTimeout, { signal: o.signal })
    let timedOut = listed.killed === 'timeout'
    const now = stale.slice(0, budget)
    let later = stale.slice(budget)
    let unfinished = 0
    for (let i = 0; i < now.length; i += 4) {
      const left = o.deadline ? o.deadline - Date.now() : Infinity
      if (left <= 0 || o.signal?.aborted) { timedOut ||= left <= 0; later = [...now.slice(i), ...later]; break }
      const batch = now.slice(i, i + 4)
      const all = Promise.all(batch.map((r) => this.update(r).catch(() => {}))).then(() => true)
      const stops: Promise<boolean>[] = [all]
      let timer: ReturnType<typeof setTimeout> | undefined
      let onAbort: (() => void) | undefined
      if (left !== Infinity) stops.push(new Promise((r) => { timer = setTimeout(() => r(false), left) }))
      if (o.signal) stops.push(new Promise((r) => { onAbort = () => r(false); o.signal!.addEventListener('abort', onAbort, { once: true }) }))
      const finished = await Promise.race(stops)
      clearTimeout(timer); if (onAbort) o.signal!.removeEventListener('abort', onAbort)
      if (!finished) {
        // the batch goes on (update() is shared); its files and the rest are not ready for this answer
        timedOut ||= !o.signal?.aborted
        later = [...now.slice(i + 4), ...later]
        unfinished = batch.length
        break
      }
      // a file of the batch whose converters a limit stopped waits for its retry
      for (const r of batch) if (this.waitsForRetry(r, stats.get(r)!)) retryLater++
    }
    const queued = later.length ? this.enqueue(later.map((rel) => ({ rel, mtime: Math.floor(stats.get(rel)!.mtimeMs) })), o.owner !== undefined ? 'user:' + o.owner : OFFICE_SYSTEM_OWNER) : 0
    return { pending: queued + unfinished, notQueued: later.length - queued, retryLater, timedOut }
  }
}

export interface SearchDeps {
  fx: FsCtx; rules: RuleSet; user: Principal; rg: string; timeoutMs: number; office: OfficeCache
  /** files that are not on disk, already rendered for this person (the file list's _FILES.md, files/virtual.ts): team
   * path -> text. grep searches them first, with the same ripgrep and output; a real file at such a path is left out */
  virtual?: ReadonlyMap<string, string>
  /** search only `virtual` (the path named one of them) */
  virtualOnly?: boolean
  /** folders left out of this search, with everything below them (a shared project chat's "/" leaves out the person's
   * own folder: chat/search-path.ts SKIP_OWN) */
  skip?: readonly string[]
}

function rootsFor(d: SearchDeps, baseSegs: string[], baseIsFile: boolean) {
  const skipped = (p: string) => !!d.skip?.some((s) => p === s || p.startsWith(s + '/'))
  if (baseIsFile) { const f = baseSegs.join('/'); return { roots: visiblePath(d.fx, d.rules, d.user, f) && !skipped(f) ? [f] : [], excludes: [] } }
  const r = allowedRoots(d.fx, d.rules, d.user, baseSegs)
  if (!d.skip?.length) return r
  return { roots: r.roots.filter((x) => !skipped(x)), excludes: [...r.excludes, ...d.skip] }
}

/** files over the size limit named in a grep result (the count says how many there are) */
const BIG_NAMED_MAX = 5
/**
 * The files under `roots` that this person can see and that ripgrep skipped for size (over RG_MAX_FILE): a listing
 * without --max-filesize, with the search's own name glob, path glob, type and exclusions. At most BIG_NAMED_MAX names;
 * `count` is all of them (the listing stops at 20,000 files).
 */
async function bigFiles(d: SearchDeps, roots: string[], excludes: string[], f: { nameGlob: string | null; pathGlob: InstanceType<typeof Bun.Glob> | null; type?: string }, timeoutMs: number): Promise<{ names: string[]; count: number }> {
  const names: string[] = []
  let count = 0, seen = 0
  const real = roots.filter((r) => fs.existsSync(path.join(d.fx.root, r)))
  if (!real.length) return { names, count }
  const base = RG_BASE.filter((_, i) => RG_BASE[i] !== '--max-filesize' && RG_BASE[i - 1] !== '--max-filesize')
  const args = ['--files', '--null', ...base, ...(f.type ? ['--type', f.type] : []), '--glob-case-insensitive', ...(f.nameGlob ? ['--glob', f.nameGlob] : []), ...excludeArgs(excludes), '--', ...real]
  await runRg(d.rg, args, d.fx.root, '\0', (rec) => {
    if (++seen > 20_000) return false
    const rel = strip(rec)
    let st: fs.Stats
    try { st = fs.lstatSync(path.join(d.fx.root, rel)) } catch { return }
    if (!st.isFile() || st.size <= RG_MAX_FILE) return
    if (f.pathGlob && !f.pathGlob.match(rel)) return
    if (!visiblePath(d.fx, d.rules, d.user, rel)) return
    count++
    if (names.length < BIG_NAMED_MAX) names.push(rel)
  }, timeoutMs)
  return { names: names.sort(), count }
}

// ---------------- glob ----------------
export async function globFiles(d: SearchDeps, baseSegs: string[], baseIsFile: boolean, pattern: string, limit = 100) {
  const { roots, excludes } = rootsFor(d, baseSegs, baseIsFile)
  if (!roots.length) return { files: [] as string[], truncated: false, filtered: 0 }
  const fold = (s: string) => (d.fx.caseInsensitive ? s.toLowerCase() : s)
  const g = new Bun.Glob(fold(pattern))
  const prefix = baseSegs.length ? baseSegs.join('/') + '/' : ''
  const hits: { rel: string; mtime: number }[] = []
  let filtered = 0
  const r = await runRg(d.rg, ['--files', '--null', ...RG_BASE, ...excludeArgs(excludes), '--', ...roots], d.fx.root, '\0', (rec) => {
    const rel = strip(rec)
    const relToBase = rel.startsWith(prefix) ? rel.slice(prefix.length) : rel
    if (!g.match(fold(relToBase)) && !g.match(fold(rel))) return
    const st = visiblePath(d.fx, d.rules, d.user, rel)
    if (st) hits.push({ rel, mtime: st.mtimeMs }); else filtered++
    if (hits.length >= 20000) return false
  }, d.timeoutMs)
  hits.sort((a, b) => b.mtime - a.mtime || a.rel.localeCompare(b.rel))
  return { files: hits.slice(0, limit).map((h) => h.rel), truncated: hits.length > limit || r.killed !== null, filtered }
}

// ---------------- grep ----------------
export interface GrepOpts {
  pattern: string; glob?: string; type?: string; mode: 'content' | 'files_with_matches' | 'count'
  ignoreCase?: boolean; lineNumbers: boolean; before: number; after: number; limit: number; multiline?: boolean
  /** the pattern is literal text, not a regular expression (ripgrep -F; the file screen's content search) */
  fixed?: boolean
  /** at most this many matching lines from one file (ripgrep -m) */
  maxPerFile?: number
  /** the whole search, office text included, stays in d.timeoutMs; office files that are not extracted in time are
   * left to the background (stats.officePending). Without it, the office listing has its own 60 s and the last pass
   * its own d.timeoutMs (the AI tool). */
  strictTime?: boolean
  /** sheet dashboards (.tboard, any case) left out of the search itself (the Files content search: their bytes on disk may
   * hold a sheet's values; artifacts/sheet-reseal.ts) */
  noTboard?: boolean
  /** office files extracted before the answer (default 40); the rest are extracted in the background. 0: no
   * extraction before the answer (the content search); then stats.officePending counts the stale office files that
   * the background queue holds, and stats.officeNotQueued the stale office files that it did not take */
  officeBudget?: number
  /** the person who adds stale office files to the background queue (OfficeRefreshOpts.owner) */
  officeOwner?: string
  /** stop the search (kill ripgrep, stop waiting for office text) when this signal aborts */
  signal?: AbortSignal
  /** place labels for the lines of documents ("p.12", "sheet '매출' A12:F12"; files/locations.ts) in this language;
   * without it, no labels (the file screen's content search) */
  lang?: Lang
  /** the AI's grep: skip this many output lines first (to read on after a result stopped at its budget) */
  offset?: number
  /** the AI's grep: stop the output at this budget (Claude Code cuts a tool result over 25,000 tokens), with the
   * offset that reads on */
  budget?: OutputBudget
  /** the AI's grep: name the files that were not searched because they are over RG_MAX_FILE (stats.big) */
  reportBig?: boolean
}

/** the longest ripgrep --json record that grep holds (UTF-16 units): --json gives the whole line and ignores
 * --max-columns. A longer record is never held: its line is shown as the text around its matches, read from the file
 * (longLineText, QA TC-4901; before, the line was skipped). Only a record whose parts cannot be read, or a line that no
 * longer fits the file, is skipped (stats.longSkipped). The limit is on the record, not on the line: each match and
 * each JSON escape make the record longer. */
export const RG_MAX_RECORD_CHARS = 64 * 1024

/** characters shown on each side of a match in a line over the record cap, and the most matches shown of one line */
const LONG_WINDOW = 200
const LONG_WINDOWS = 3
/** characters shown of a context line (-A/-B/-C) over the record cap */
const LONG_CONTEXT_HEAD = 300
/** at most this many bytes of one match are shown in a long line */
const LONG_MATCH_BYTES = 400
const numEn = (n: number) => n.toLocaleString('en-US')
/** bytes read at a time while a long line is measured */
const LONG_CHUNK = 1024 * 1024

/** The bytes ripgrep searched, by position: the file itself (ripgrep's offsets start after a UTF-8 BOM, which it
 * strips, as read does), or text decoded first (legacy Korean, UTF-16) as a buffer. */
/** `read` may reuse its buffer: a piece is used before the next read */
export interface LongSource { size: number; read(pos: number, len: number): Buffer }
export const bufferSource = (b: Buffer): LongSource => ({ size: b.length, read: (pos, len) => b.subarray(pos, Math.min(b.length, pos + len)) })
/** a file read in pieces through `fd` (never whole) into one reused buffer, so each piece is valid until the next
 * read; `base` bytes of a BOM are skipped */
export function fdSource(fd: number, size: number, base: number): LongSource {
  let scratch: Buffer | null = null
  return {
    size: size - base,
    read(pos, len) {
      const n = Math.max(0, Math.min(len, size - base - pos))
      if (!scratch || scratch.length < n) scratch = Buffer.allocUnsafe(Math.max(n, 64 * 1024))
      const buf = scratch
      let got = 0
      while (got < n) { const k = fs.readSync(fd, buf, got, n - got, base + pos + got); if (k <= 0) break; got += k }
      return buf.subarray(0, got)
    },
  }
}
/** back to the start of a UTF-8 character inside `b` (relative positions) */
const charStart = (b: Buffer, i: number) => { while (i > 0 && i < b.length && (b[i]! & 0xc0) === 0x80) i--; return i }
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff
/** the last `n` UTF-16 units of `s`, never starting inside a surrogate pair */
const lastUnits = (s: string, n: number) => { let t = s.slice(-n); if (t && isLow(t.charCodeAt(0)) && t.length < s.length) t = t.slice(1); return t }
/** the first `n` UTF-16 units of `s`, never ending inside a surrogate pair */
const firstUnits = (s: string, n: number) => { let t = s.slice(0, n); if (t.length < s.length && t && isHigh(t.charCodeAt(t.length - 1))) t = t.slice(0, -1); return t }

/**
 * A line over the record cap (LongRecord) as grep shows it, from the very bytes ripgrep searched: the text around the
 * first matches with their character positions in the line (UTF-16 units, as read's char_offset counts them) and the
 * read call that shows more, or the head of a context line. The line is measured in pieces from its UTF-8 bytes
 * (never decoded whole), so memory stays at one piece. Null when the record does not fit the file (it changed).
 */
export function longLineText(src: LongSource, l: LongRecord): { note: string; text: string } | null {
  const ls = l.offset
  if (ls >= src.size) return null
  // one pass over the line: its end and the UTF-16 position of each match start (a 4-byte character is 2 units)
  const starts = l.type === 'match' ? [...new Set(l.subs.map((s) => ls + s.start))].sort((x, y) => x - y) : []
  const unitsAt = new Map<number, number>()
  let units = 0, le = -1, si = 0
  for (let pos = ls; le < 0 && pos < src.size; pos += LONG_CHUNK) {
    const b = src.read(pos, LONG_CHUNK)
    if (!b.length) break
    for (let i = 0; i < b.length; i++) {
      while (si < starts.length && starts[si] === pos + i) unitsAt.set(starts[si++]!, units)
      const c = b[i]!
      if (c === 10) { le = pos + i; break }
      if ((c & 0xc0) !== 0x80) units += c >= 0xf0 ? 2 : 1
    }
  }
  if (le < 0) le = src.size
  let chars = units
  if (le > ls && src.read(le - 1, 1)[0] === 13) { le--; chars-- }
  if (l.type === 'context' || !starts.length) {
    const piece = src.read(ls, Math.min(le - ls, LONG_CONTEXT_HEAD * 4))
    const text = piece.toString('utf8')
    const head = firstUnits(piece.length === le - ls ? text : text.replace(/\uFFFD+$/, ''), LONG_CONTEXT_HEAD)
    return { note: `[line of ${numEn(chars)} characters, its start shown; read offset=${l.line} char_offset=${head.length} for the rest] `, text: head + (head.length < chars ? '…' : '') }
  }
  const parts: string[] = []
  const at: number[] = []
  let first = -1
  let shownTo = -1
  for (const sub of l.subs) {
    if (parts.length >= LONG_WINDOWS) break
    const ms = ls + sub.start
    const u = unitsAt.get(ms)
    if (u === undefined || ms > le || ms < shownTo) continue
    const from = Math.max(ls, ms - LONG_WINDOW * 4)
    const to = Math.min(le, ls + sub.end + LONG_WINDOW * 4, ms + LONG_MATCH_BYTES + LONG_WINDOW * 4)
    const w = src.read(from, to - from)
    const mStart = ms - from
    const mEnd = charStart(w, Math.min(ls + sub.end, ms + LONG_MATCH_BYTES, to) - from)
    // the window may start inside a character: from its next character on
    let b0 = 0
    while (b0 < mStart && (w[b0]! & 0xc0) === 0x80) b0++
    const before = lastUnits(w.subarray(b0, mStart).toString('utf8'), LONG_WINDOW)
    const match = w.subarray(mStart, mEnd).toString('utf8')
    // ... and end inside one: a cut character decodes as U+FFFD, left out
    const tail = to === le ? w.subarray(mEnd).toString('utf8') : w.subarray(mEnd).toString('utf8').replace(/\uFFFD+$/, '')
    const after = firstUnits(tail, LONG_WINDOW)
    const startsAt = u - before.length
    const endsAt = u + match.length + after.length
    if (first < 0) first = startsAt
    at.push(u)
    parts.push(`${startsAt > 0 ? '…' : ''}${before}${match}${after}${endsAt < chars ? '…' : ''}`)
    shownTo = to
  }
  if (!parts.length) return null
  const where = at.length === 1 ? `match at character ${numEn(at[0]!)}` : `matches at characters ${at.map(numEn).join(', ')}`
  return { note: `[line of ${numEn(chars)} characters; ${where}; read offset=${l.line} char_offset=${first} to see more of it] `, text: parts.join(' … ') }
}

/** One matching line (content mode): the shown path, its 1-based line number and the line text; for a document line,
 * its page, sheet row, slide or section when known (files/locations.ts). */
/** an over-long line for grep's handler: what ripgrep kept of it, the folder it searched and whether it decoded CP949 */
interface LongHit { long: LongRecord; cwd: string; legacy: boolean }

export interface GrepHit { path: string; line: number; text: string; loc?: SourceLoc }

export async function grepFiles(d: SearchDeps, baseSegs: string[], baseIsFile: boolean, o: GrepOpts) {
  const { roots, excludes } = rootsFor(d, baseSegs, baseIsFile)
  const stats = { roots: roots.length, excludes: excludes.length, filtered: 0, officePending: 0, officeNotQueued: 0, officeRetryLater: 0, longSkipped: 0, big: 0 }
  const hits: GrepHit[] = []
  if (!roots.length && !d.virtual?.size) return { text: 'No matches', truncated: false, timedOut: false, stats, files: new Set<string>(), hits, big: [] as string[] }
  // user glob: basename-only globs go to ripgrep; globs with "/" are matched here against the result path
  if (o.glob?.startsWith('!')) throw new ToolError('negated globs are not supported')
  const pathGlob = o.glob && o.glob.includes('/') ? new Bun.Glob(o.glob) : null
  const nameGlob = o.glob && !o.glob.includes('/') ? o.glob : null
  const common: string[] = [...RG_BASE]
  // paged results (the AI's grep: offset and budget) must come in the same order every call: ripgrep's threads give
  // files in any order, so offset=N would skip some and repeat others
  if (o.offset !== undefined || o.budget) common.push('--sort', 'path')
  if (o.type) common.push('--type', o.type)
  common.push(o.ignoreCase ? '-i' : '-s')
  if (o.fixed) common.push('-F')
  if (o.maxPerFile) common.push('-m', String(o.maxPerFile))
  if (o.multiline) common.push('-U', '--multiline-dotall')
  if (o.mode === 'content') { common.push('--json'); if (o.before) common.push('-B', String(o.before)); if (o.after) common.push('-A', String(o.after)) }
  else if (o.mode === 'count') common.push('--count-matches', '--with-filename', '--null')
  else common.push('--files-with-matches', '--null')

  const out: string[] = []
  /** files whose content (or the fact that they match) went into the result */
  const files = new Set<string>()
  const seen = new Map<string, boolean>()
  const listFolders = new Set([...(d.virtual?.keys() ?? [])].map((k) => k.slice(0, Math.max(0, k.lastIndexOf('/')))))
  const shadowed = (rel: string) => !!d.virtual?.size && isFileListName(rel.slice(rel.lastIndexOf('/') + 1)) && listFolders.has(rel.slice(0, Math.max(0, rel.lastIndexOf('/'))))
  const ok = (shown: string, real: string) => {
    if (!seen.has(real)) {
      // a virtual file was rendered for this person: every line of it passed visiblePath already
      let v = d.virtual?.has(real) || !!visiblePath(d.fx, d.rules, d.user, real)
      if (!v) stats.filtered++
      if (v && pathGlob && !pathGlob.match(shown)) v = false
      seen.set(real, v)
    }
    return seen.get(real)!
  }
  let truncated = false
  /** output lines left out for `offset`; the result stopped at its budget (`budget`) */
  let offsetSkipped = 0
  let budgetCut = false
  let usedChars = 0, usedTokens = 0
  /** for each line of `out`: its file and its index in `hits` (-1: none), so a cut after the place labels keeps both right */
  const meta: { real: string | null; hit: number }[] = []
  /** true: shown; 'cut': shown cut, and the result is full (record it, then stop); false: the result is full (stop);
   * null: left out for `offset` (go on) */
  const push = (s: string, real: string | null = null): boolean | 'cut' | null => {
    if (o.offset && offsetSkipped < o.offset) { offsetSkipped++; return null }
    if (out.length >= o.limit) { truncated = true; return false }
    if (o.budget) {
      const t = textTokens(s) + 1
      if (usedChars + s.length + 1 > o.budget.chars || usedTokens + t > o.budget.tokens) {
        // one line longer than the whole budget: its start, so the result is never empty
        truncated = true; budgetCut = true
        // the start of it is shown: its file is read (files, hits) like any shown line
        if (!out.length) { out.push(s.slice(0, Math.min(o.budget.chars, o.budget.tokens)).replace(/[\uD800-\uDBFF]$/, '') + ' … (line cut: read the file at this line for all of it)'); meta.push({ real, hit: -1 }); usedChars = o.budget.chars; return 'cut' }
        return false
      }
      usedChars += s.length + 1; usedTokens += t
    }
    out.push(s); meta.push({ real, hit: -1 }); return true
  }
  /** The place labels (added after ripgrep) make lines longer: the lines past the budget are dropped again, with their
   * files and hits, and the result says the offset that reads on from there. */
  const reCut = () => {
    if (!o.budget) return
    let chars = 0, tokens = 0, keep = 0
    for (; keep < out.length; keep++) {
      const l = out[keep]!, c = l.length + 1, t = textTokens(l) + 1
      if (keep > 0 && (chars + c > o.budget.chars || tokens + t > o.budget.tokens)) break
      chars += c; tokens += t
    }
    if (keep >= out.length) return
    out.length = keep; meta.length = keep; truncated = true; budgetCut = true
    files.clear(); for (const x of meta) if (x.real) files.add(x.real)
    hits.length = meta.reduce((n, x) => Math.max(n, x.hit + 1), 0)
  }
  /** what the end of a cut result says: the next call (budget), or narrow the search (head_limit) */
  const cutNote = () => budgetCut
    ? `\n... (this result stopped at its size limit after ${out.length} lines; for the next lines call grep again with the same arguments and offset=${(o.offset ?? 0) + out.length}, or narrow the path, glob or pattern)`
    : `\n... (results cut at ${o.limit}; narrow the search${o.offset !== undefined || o.budget ? `, or call grep again with offset=${(o.offset ?? 0) + out.length}` : ''})`
  let last: { file: string; line: number } | null = null
  /** document lines of the result whose place label is added once ripgrep is done: index in `out` (and in `hits`) */
  const placed: { out: number; hit: number; real: string; line: number; sep: string; text: string }[] = []
  let placing: string | null = null
  /** files that are legacy Korean text (decided once per file, only for files with results) */
  const legacy = new Map<string, boolean>()
  const isLegacy = (real: string) => {
    if (live && !legacy.has(real)) legacy.set(real, legacyKoreanFile(path.join(d.fx.root, real)))
    return legacy.get(real) ?? false
  }
  // `keep` runs after the access check, so grep reads only files that this user can see
  /** the bytes ripgrep searched in one file, for an over-long line: read in pieces through the file (closed once
   * grep is done), or decoded text (legacy Korean as pass 2 searched it, UTF-16) */
  let longFile: { abs: string; legacy: boolean; src: LongSource | null; fd: number | null } | null = null
  const closeLong = () => { if (longFile?.fd != null) try { fs.closeSync(longFile.fd) } catch {} longFile = null }
  const longSource = (abs: string, legacy: boolean): LongSource | null => {
    if (longFile?.abs === abs && longFile.legacy === legacy) return longFile.src
    closeLong()
    let src: LongSource | null = null, fd: number | null = null
    try {
      const o = openToRead(abs)
      fd = o.fd
      const size = o.st.size
      const head = Buffer.alloc(Math.min(4, size)); fs.readSync(fd, head, 0, head.length, 0)
      const utf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)
      if (legacy || utf16) {
        // ripgrep searched these as transcoded UTF-8 text: its offsets are of that text (at most RG_MAX_FILE bytes)
        const bytes = readRegular(abs, RG_MAX_FILE).bytes
        const t = legacy ? cp949Text(bytes) : new TextDecoder(head[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes)
        src = t === null ? null : bufferSource(Buffer.from(t, 'utf8'))
      } else src = fdSource(fd, size, head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0)
    } catch { src = null }
    longFile = { abs, legacy, src, fd }
    return src
  }
  const handler = (map: (p: string) => { shown: string; real: string } | null, keep: (real: string) => boolean = () => true, virtualPass = false) => (rec: string | LongHit) => {
    // a real file where this person has a virtual one (its name in any letter case): the virtual one stands in for it
    const real = (m: { real: string } | null) => m && (virtualPass || !shadowed(m.real))
    if (o.mode === 'content') {
      let j: any
      if (typeof rec === 'string') { try { j = JSON.parse(rec) } catch { return } } else j = { type: rec.long.type, data: { path: rec.long.path, line_number: rec.long.line } }
      if (j.type !== 'match' && j.type !== 'context') return
      const raw = j.data.path.text ?? Buffer.from(j.data.path.bytes, 'base64').toString('utf8')
      const m = map(raw); if (!m || !real(m) || !ok(m.shown, m.real) || !keep(m.real)) return
      const ln: number = j.data.line_number
      let text: string, note = ''
      if (typeof rec === 'string') text = (j.data.lines.text ?? Buffer.from(j.data.lines.bytes ?? '', 'base64').toString('utf8')).replace(/\r?\n$/, '')
      else {
        // a line over the record cap: the text around the match, read from the file ripgrep searched (after the checks)
        const src = longSource(path.join(rec.cwd, raw), rec.legacy)
        let w: ReturnType<typeof longLineText> = null
        try { w = src ? longLineText(src, rec.long) : null } catch { w = null }
        if (!w) { stats.longSkipped++; return }
        text = w.text; note = w.note
      }
      if (last && (last.file !== m.shown || ln > last.line + 1) && (o.before || o.after)) { const sp = push('--'); if (sp === false || sp === 'cut') return false }
      last = { file: m.shown, line: ln }
      const sep = j.type === 'match' ? ':' : '-'
      const pushed = push(o.lineNumbers ? `${m.shown}${sep}${ln}${sep}${note}${text}` : `${m.shown}${sep}${note}${text}`, m.real)
      if (pushed) {
        files.add(m.real)
        if (j.type === 'match') { hits.push({ path: m.shown, line: ln, text }); meta[out.length - 1]!.hit = hits.length - 1 }
        if (placing && structureOf(m.real)) placed.push({ out: out.length - 1, hit: j.type === 'match' ? hits.length - 1 : -1, real: m.real, line: ln, sep, text })
      }
      return pushed === true || pushed === null
    }
    if (typeof rec !== 'string') return
    const parts = rec.split('\0')
    const m = map(parts[0].replace(/^\n/, '')); if (!m || !real(m) || !ok(m.shown, m.real) || !keep(m.real)) return
    const pushed = push(o.mode === 'count' ? `${m.shown}:${(parts[1] ?? '').trim()}` : m.shown, m.real)
    if (pushed) files.add(m.real)
    return pushed === true || pushed === null
  }
  const recSep: '\n' | '\0' = o.mode === 'files_with_matches' ? '\0' : '\n'
  // literal text is searched in NFC and NFD, so Korean text written in either form matches (macOS can write NFD)
  const patterns = o.fixed ? [...new Set([o.pattern, o.pattern.normalize('NFC'), o.pattern.normalize('NFD')])] : [o.pattern]
  const patArgs = patterns.flatMap((p) => ['-e', p])
  const rgOpts: RgRunOpts = { signal: o.signal, ...(o.mode === 'content' ? { maxRecordChars: RG_MAX_RECORD_CHARS } : {}) }
  /** countSkips: false for pass 2, which reads the same files as pass 1 again (a long line would count twice) */
  const admission = new SearchAdmission(d.fx.quarantine)
  const snapshots = new Map<string, string>()
  /** the sha256 of each office text admitted into the snapshot (its place index is matched by it) */
  const admittedTexts = new Map<string, string>()
  let admissionLimited = false
  let live = false
  /** ripgrep's options for one pass in `cwd`: an over-long line goes to the handler with the folder it was found in */
  const passOpts = (cwd: string, args: string[], h: (rec: string | LongHit) => boolean | void): RgRunOpts =>
    o.mode === 'content' ? { ...rgOpts, onLong: (long) => h({ long, cwd, legacy: args.includes('--encoding') }) } : rgOpts
  const run = async (args: string[], cwd: string, h: (rec: string | LongHit) => boolean | void, timeoutMs: number, countSkips = true) => {
    if (live) {
      const r = await runRg(d.rg, args, cwd, recSep, h, timeoutMs, passOpts(cwd, args, h))
      if (countSkips) stats.longSkipped += r.skipped
      return r
    }
    let frozen = snapshots.get(cwd)
    const until = Date.now() + timeoutMs
    if (!frozen) {
      const staging = path.join(path.dirname(d.office.dir), 'search-inputs')
      fs.mkdirSync(staging, { recursive: true, mode: 0o700 })
      frozen = fs.mkdtempSync(path.join(staging, admission.id + '-'))
      snapshots.set(cwd, frozen)
      // Listing cannot consume content. Preserve rg's type/glob semantics and
      // original directory exclusions; never give content rg a live team path.
      const listArgs = ['--files', '--null', ...RG_BASE]
      const end = args.indexOf('--')
      for (let i = 0; i < end; i++) {
        if (args[i] === '--glob' || args[i] === '--type') listArgs.push(args[i]!, args[++i]!)
        else if (args[i] === '--glob-case-insensitive') listArgs.push(args[i]!)
      }
      const candidates: string[] = []
      const listed = args.length === end + 1 ? { killed: null, code: 0, err: '' } : await runRg(d.rg, [...listArgs, '--', ...args.slice(end + 1)], cwd, '\0', (r) => {
        candidates.push(strip(r)); return candidates.length <= 20_000
      }, timeoutMs, { signal: o.signal })
      if (listed.code === 2 && /type.*(unrecognized|unknown)/i.test(listed.err)) throw new ToolError(listed.err)
      admissionLimited ||= listed.killed !== null
      if (candidates.length > 20_000) candidates.length = 20_000
      let bytes = 0
      const directories = new Set<string>()
      admission.transaction(() => {
        for (const rel of candidates) {
          if (o.signal?.aborted || Date.now() >= until) { admissionLimited = true; break }
          const office = cwd === d.office.dir
          const real = office ? rel.replace(/\.txt$/, '') : rel
          const validate = () => visiblePath(d.fx, d.rules, d.user, real)
          let input: { bytes: Buffer; st: fs.Stats } | null
          if (office) {
            // A sidecar is derived from this source: lease it before admitting
            // the cache too. Stale/redacted or quarantined originals never enter rg.
            const source = admission.read(path.join(d.fx.root, real), validate)
            if (!source || !d.office.fresh(real, source.st)) continue
            const text = d.office.admittedText(real, source.bytes, admission)
            if (text) admittedTexts.set(real, text.hash)
            input = text
          } else input = admission.read(path.join(cwd, rel), validate)
          if (!input) { stats.filtered++; continue }
          if (bytes + input.bytes.length > 256 * 1024 ** 2) { admissionLimited = true; break }
          bytes += input.bytes.length
          const dst = path.join(frozen!, rel)
          const parent = path.dirname(dst)
          if (!directories.has(parent)) { fs.mkdirSync(parent, { recursive: true, mode: 0o700 }); directories.add(parent) }
          fs.writeFileSync(dst, input.bytes, { mode: 0o400, flag: 'wx' })
          if (!office) legacy.set(real, legacyKoreanHead(input.bytes.subarray(0, UTF8_PROBE), input.bytes.length, () => input.bytes))
        }
      })
    }
    const left = until - Date.now()
    if (left <= 0) return { code: null, killed: 'timeout' as const, err: '', skipped: 0 }
    const r = await runRg(d.rg, [...args.slice(0, args.indexOf('--')), '--', '.'], frozen, recSep, h, left, passOpts(frozen, args, h))
    if (countSkips) stats.longSkipped += r.skipped
    return r
  }
  // later globs win in ripgrep: user glob first, then the exclusions
  const mainArgs = [...common, '--glob-case-insensitive', ...(nameGlob ? ['--glob', nameGlob] : []), ...(o.noTboard ? ['--glob', '!*.tboard'] : []), '--glob', '!' + OFFICE_GLOB, ...excludeArgs(excludes), ...patArgs, '--', ...roots.filter((r) => !isOffice(r))]
  // pass 1 searches the raw bytes; a legacy Korean (CP949) file is left to pass 2, which reads it as Korean text
  const id = (p: string) => { const r = strip(p); return { shown: r, real: r } }
  const started = Date.now()
  // strictTime: one deadline for the whole search; a pass that has no time left is not run (timedOut)
  const deadline = started + d.timeoutMs
  const stoppedNote = '\n... (search stopped after the time limit)'
  const stopped = () => ({ text: (out.join('\n') || 'No matches') + stoppedNote, truncated: true, timedOut: true, stats, files, hits, big: [] as string[] })
  let virtualDir: string | null = null
  try {
  // pass 0: the virtual files (file lists) first, so their lines lead the result: written for this one search into a
  // private folder of the server's data, searched with the same ripgrep, paths shown as the team paths they stand for
  if (d.virtual?.size) {
    const staging = path.join(path.dirname(d.office.dir), 'search-inputs')
    fs.mkdirSync(staging, { recursive: true, mode: 0o700 })
    virtualDir = fs.mkdtempSync(path.join(staging, 'virtual-'))
    for (const [rel, text] of d.virtual) {
      const dst = path.join(virtualDir, ...rel.split('/'))
      fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 })
      fs.writeFileSync(dst, text, { mode: 0o400, flag: 'wx' })
    }
    const vmap = (p: string) => { const r = strip(p); return d.virtual!.has(r) ? { shown: r, real: r } : null }
    const vh = handler(vmap, () => true, true)
    // a share of the time: the lists are small next to the team folder, and pass 1 gets its own
    const r0 = await runRg(d.rg, [...common, '--glob-case-insensitive', ...(nameGlob ? ['--glob', nameGlob] : []), ...patArgs, '--', '.'], virtualDir, recSep, vh, Math.min(d.timeoutMs, 10_000), passOpts(virtualDir, [], vh))
    if (r0.code === 2 && !r0.killed && !out.length && /regex|parse|error/i.test(r0.err)) throw new ToolError('invalid pattern: ' + r0.err.trim().split('\n').filter((l) => !/pcre2/i.test(l)).slice(-3).join(' ') + (/look-?around|backreference/i.test(r0.err) ? ' (look-around and backreferences are not supported)' : ''))
    if (r0.killed === 'timeout') return stopped()
  }
  // nothing on disk to search (the path named a file list, or no folder of it is readable): never a ripgrep without roots
  if (d.virtualOnly || !roots.length) return { text: (out.join('\n') || 'No matches') + (truncated ? cutNote() : ''), truncated, timedOut: false, stats, files, hits, big: [] as string[] }
  live = admission.emptyLedger()
  // The lease rules out quarantine on every DB connection until finally below.
  // Avoid per-result quarantine probes on the default, never-used product path.
  if (live) d = { ...d, fx: { ...d.fx, quarantine: undefined } }
  const r1 = await run(mainArgs, d.fx.root, handler(id, (r) => !isLegacy(r)), d.timeoutMs)
  if (r1.code === 2 && !r1.killed && !out.length && /regex|parse|error/i.test(r1.err)) throw new ToolError('invalid pattern: ' + r1.err.trim().split('\n').filter((l) => !/pcre2/i.test(l)).slice(-3).join(' ') + (/look-?around|backreference/i.test(r1.err) ? ' (look-around and backreferences are not supported)' : ''))
  if (r1.killed === 'timeout') return stopped()

  // pass 2: the same search with ripgrep's CP949 decoder (--encoding euc-kr); only legacy Korean files count, so a
  // Korean pattern matches the text that `read` shows, and the lines come back as Korean (QA R2-FMT-08)
  if (!truncated) {
    const left = o.strictTime ? deadline - Date.now() : Math.max(1000, deadline - Date.now())
    if (left <= 0) return stopped()
    const r2 = await run(['--encoding', 'euc-kr', ...mainArgs], d.fx.root, handler(id, isLegacy), left, false)
    if (r2.killed === 'timeout') return stopped()
  }

  let timedOut = false
  // office documents: the same ripgrep over the extracted-text cache, paths mapped back to the originals
  if (!truncated && !o.type) {
    // strictTime: extraction that is not done at the deadline goes on in the background
    if (o.strictTime && deadline - Date.now() <= 0) return stopped()
    // a later page (offset) extracts nothing before its answer: it reads the same office text as the page before it,
    // so the order the offset counts in stays the same
    const ref = await d.office.refresh(d.rg, roots, excludes, (rel) => visiblePath(d.fx, d.rules, d.user, rel),
      { budget: o.offset ? 0 : o.officeBudget ?? 40, signal: o.signal, owner: o.officeOwner, ...(o.strictTime ? { deadline } : {}) })
    stats.officePending = ref.pending
    stats.officeNotQueued = ref.notQueued
    stats.officeRetryLater = ref.retryLater
    if (ref.timedOut && o.strictTime) timedOut = true
    const croots = roots.map((r) => (isOffice(r) ? r + '.txt' : r)).filter((r) => fs.existsSync(path.join(d.office.dir, r)))
    const lastLeft = o.strictTime ? deadline - Date.now() : d.timeoutMs
    if (lastLeft <= 0 && croots.length) timedOut = true
    else if (croots.length) {
      const nameG = nameGlob ? new Bun.Glob(nameGlob) : null
      const map = (p: string) => {
        const real = strip(p).replace(/\.txt$/, '')
        if (!isOffice(real)) return null
        if (nameG && !nameG.match(real.split('/').pop()!)) return null
        return { shown: real, real }
      }
      // only text of the current version of a document: a document that changed after its extraction (a redaction)
      // waits for new text, and its old text is not shown
      const current = new Map<string, boolean>()
      const isCurrent = (real: string) => {
        if (!current.has(real)) { const st = visiblePath(d.fx, d.rules, d.user, real); current.set(real, !!st && d.office.fresh(real, st)) }
        return current.get(real)!
      }
      // the AI's grep only (it gives the language): the file screen's content search shows its own snippets
      placing = o.mode === 'content' && o.lang ? d.office.dir : null
      const r3 = await run([...common, '--glob', '*.txt', ...excludeArgs(excludes), ...patArgs, '--', ...croots], d.office.dir, handler(map, isCurrent), lastLeft)
      placing = null
      if (r3.killed === 'timeout') timedOut = true
      // the place of each document line, from the very text ripgrep searched (the admitted copy, or the cache itself),
      // read only up to the last matching line, from the nearest point of its place index (files/place-index.ts)
      if (placed.length) {
        const dir = live ? d.office.dir : (snapshots.get(d.office.dir) ?? null)
        const byFile = new Map<string, typeof placed>()
        for (const p of placed) byFile.set(p.real, [...(byFile.get(p.real) ?? []), p])
        for (const [real, ps] of byFile) {
          const lines = ps.map((p) => p.line)
          const locs = dir ? d.office.linePlaces(path.join(dir, real + '.txt'), real, lines, live ? undefined : admittedTexts.get(real) ?? '') : locsOfLines('', real, lines)
          if (!locs) continue
          for (const p of ps) {
            const loc = locs.get(p.line)
            if (!loc) continue
            const tag = `${p.real} [${locLabel(loc, o.lang)}]`
            out[p.out] = o.lineNumbers ? `${tag}${p.sep}${p.line}${p.sep}${p.text}` : `${tag}${p.sep}${p.text}`
            if (p.hit >= 0) hits[p.hit]!.loc = loc
          }
        }
      }
    }
  }
  reCut()
  truncated ||= admissionLimited
  let text = out.join('\n') || 'No matches'
  if (admissionLimited) text += '\n' + (d.fx.quarantine ? safeText(d.fx.quarantine.db, d.user.id, 'searchLimit') : SAFE_OPS_TEXT.searchLimit.en)
  else if (truncated) text += cutNote()
  // the pass over the document text ran out of time: said as in the passes before it, or the AI reads "No matches" as complete
  if (timedOut) text += stoppedNote
  if (stats.officePending) text += `\n(${stats.officePending} office documents are still being indexed; search again in a minute for complete results)`
  if (stats.officeNotQueued) text += `\n(${stats.officeNotQueued} office documents were not searched; they are not in the index queue yet; search again later)`
  if (stats.officeRetryLater) text += `\n(${stats.officeRetryLater} office documents were not searched: reading their text took too long (a busy server or a very complex file); search again in a few minutes)`
  if (stats.longSkipped) text += `\n(${stats.longSkipped} very long matching lines could not be shown here (the file changed while it was searched); read those files with offset and char_offset)`
  // files over the size limit were not searched: said with their names, and that read opens them (QA TC-4921)
  // once per search (its first page): a later page does not list the folders again
  const big = o.reportBig && !o.offset && !o.signal?.aborted ? await bigFiles(d, roots, excludes, { nameGlob, pathGlob, type: o.type }, Math.min(5_000, Math.max(1_000, deadline - Date.now()))) : { names: [], count: 0 }
  stats.big = big.count
  if (big.count) text += `\n(${big.count} file${big.count === 1 ? ' was' : 's were'} not searched because ${big.count === 1 ? 'it is' : 'they are'} over ${RG_MAX_FILE / 1024 / 1024} MB: ${big.names.join(', ')}${big.count > big.names.length ? ` and ${big.count - big.names.length} more` : ''}. Read ${big.count === 1 ? 'it' : 'them'} directly with read (offset and limit) to look inside.)`
  return { text, truncated, timedOut, stats, files, hits, big: big.names }
  } finally {
    // runRg has reaped the consumer before release, including timeout/abort.
    // Failed cleanup retains the durable lease (fail closed).
    for (const dir of snapshots.values()) fs.rmSync(dir, { recursive: true, force: true })
    if (virtualDir) fs.rmSync(virtualDir, { recursive: true, force: true })
    admission.close()
    closeLong()
  }
}
