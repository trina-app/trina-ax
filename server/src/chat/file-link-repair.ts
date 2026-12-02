// File links in an answer whose path the AI typed wrong (AI flow check 2026-11-17, FL-01 and FL-28). The instructions
// ask for links to team files as [name](/files/view?path=<team path, URL-encoded>) (prompt.ts SOURCE_LINK_RULE), and the
// model writes the percent-encoding of a Korean path byte by byte itself. It slips: "단가표" came out as "단기표"
// (%EA%B0%80 → %EA%B8%B0) and "2026-11-15-일요일-회의록.md" as "2026-11-15-일요일-을요일-회의록.md", while the label
// it wrote was right. The link then opened nothing. A link whose path is no file or folder the person may open is
// pointed at the one its label (or its own last part) names: in the folder the link names, else among this turn's own
// files; matched by NFC, so a name stored decomposed (a Mac upload) matches too. Anything else stays as written.
//
// The answer streams: push() gives back the text that is safe to show now and holds back a Markdown link that is not
// complete yet; flush() gives back the rest. A link is only ever re-pointed at a path the person may read.
import fs from 'node:fs'
import path from 'node:path'
import { FILE_VIEW_PATH } from '@mycel/shared/api'
import type { FileService } from '../files/service'
import type { Principal } from '../policy/access'
import { authorize } from '../policy/authorize'
import { badSegment, hiddenEntry } from '../policy/names'
import { readdirPinned } from '../policy/pinned'

/** The team path a link of `path` (as decoded) labelled `label` should open, or null to leave the link as it is. */
export type FileLinkResolve = (path: string, label: string) => string | null

// a Markdown link (not an image): [label](url "title"); the url may hold balanced parentheses ('Report (final).pptx')
const LINK_RE = /(!?)\[([^\]\n]*)\]\(\s*(<?)((?:[^\s()<>]|\([^\s()<>]*\))+)(>?)(\s+"[^"\n]*")?\s*\)/g
// the start of a Markdown link that is not complete yet: '[label', '[label]', '[label](url'
const OPEN_LINK = /^\[[^\]\n]*(?:\](?:\((?:[^()\n]|\([^()\n]*\))*(?:\([^()\n]*)?)?)?$/
const HOLD_MAX = 2000
const ROUTES = [FILE_VIEW_PATH, '/api/files/download']

/** The `path` query value of a relative team-file link, decoded (null: not such a link). A slip in the encoding can make
 * bytes that are no UTF-8: then the value does not decode at all (''), and only the label is left to go by. */
export function linkPath(url: string): string | null {
  if (!url.startsWith('/') || url.startsWith('//')) return null
  const q = url.indexOf('?')
  const route = (q < 0 ? url : url.slice(0, q)).replace(/#.*$/, '')
  if (!ROUTES.includes(route) || q < 0) return null
  const part = url.slice(q + 1).replace(/#.*$/, '').split('&').find((p) => p.startsWith('path='))
  if (part === undefined) return null
  try { return decodeURIComponent(part.slice(5).replace(/\+/g, ' ')) } catch { return '' }
}

/** `url` with its `path` value set to `rel` (encoded); the rest of the link (&sheet=, &page=, a #) as it was. */
export function withLinkPath(url: string, rel: string): string {
  const q = url.indexOf('?')
  const hash = url.indexOf('#', q)
  const query = hash < 0 ? url.slice(q + 1) : url.slice(q + 1, hash)
  const parts = query.split('&').map((p) => p.startsWith('path=') ? `path=${encodeURIComponent(rel)}` : p)
  return `${url.slice(0, q)}?${parts.join('&')}${hash < 0 ? '' : url.slice(hash)}`
}

/** Complete text: each team-file link `resolve` re-points gets the right path; everything else stays. */
export function repairFileLinks(text: string, resolve: FileLinkResolve): string {
  if (!text.includes('](')) return text
  return text.replace(LINK_RE, (all, img: string, label: string, lt: string, url: string, gt: string, title: string | undefined) => {
    if (img) return all
    const p = linkPath(url)
    if (p === null) return all
    let fixed: string | null = null
    try { fixed = resolve(p, label) } catch { fixed = null }
    if (!fixed || fixed === p) return all
    return `[${label}](${lt}${withLinkPath(url, fixed)}${gt}${title ?? ''})`
  })
}

// ---------------- team paths written as text (demo rehearsal 12-02: "`groups/마케팅팀/브랜드/`에 저장했어요") ----------------
// SOURCE_LINK_RULE asks for a link labelled with the name the Files screen shows; the model still slips and writes the
// disk path, in inline code or as a bare folder path ending in "/". Such a path, when it is a team file or folder the
// person may open, becomes that link here, for every engine and every tool that put the path in front of it. Code
// blocks (fenced, or indented four spaces outside a list) and Markdown links stay as written. When the person asked
// for a path (`keepPath`), the path stays visible next to the link.

/** A team path's label for the person (the name the Files screen shows: place-words.ts), or null when it is no team
 * file or folder they may open: then the text stays as written */
export type PathLabel = (rel: string) => string | null

const TOP = '(?:shared|groups|projects|skills|users)'
const TOPS = ['shared/', 'groups/', 'projects/', 'skills/', 'users/']
// a bare path at the start or after a space or an opening mark (not after a straight quote: a JSON value or a quoted
// string an answer repeats stays as it is)
const LEAD = '\\s(（「『“‘:：,，'
const PATH_CHARS = '[^\\s`<>()\\[\\]"“”‘’,，。、]'
const BARE_PATH = new RegExp(`([${LEAD}])(${TOP}/${PATH_CHARS}*)`, 'gu')
const IS_PATH = new RegExp(`^${TOP}/`)
const STILL_PATH = new RegExp(`^${TOP}/${PATH_CHARS}*$`, 'u')
const LEAD_CHAR = new RegExp(`[${LEAD}]`, 'u')
// a word's end that is no part of a path: a sentence mark, or (Korean, Japanese) a particle written right after it,
// at most this many letters
const PARTICLE_MAX = 3
const FENCE = /^ {0,3}(```|~~~)/
const INDENTED = /^( {4}|\t)/
const LIST_ITEM = /^\s{0,3}([-*+]|\d{1,9}[.)])(\s|$)/
const LINK_AT = /!?\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/y

/** the app's file link for `rel`, its label with Markdown's marks escaped and the path's parentheses encoded (a name
 * like "보고서 (최종)" must not end the link early) */
const linkOf = (rel: string, label: string) =>
  `[${label.replace(/([[\]\\])/g, '\\$1')}](${FILE_VIEW_PATH}?path=${encodeURIComponent(rel).replace(/\(/g, '%28').replace(/\)/g, '%29')})`

/** `text` (a whole path, maybe with what follows it in a sentence) as a link and the rest, or null. `shown`: the path
 * as written stays next to the link (the person asked for it) */
function pathLink(text: string, label: PathLabel, bare: boolean, shown: boolean): string | null {
  const t = text.trim()
  if (!IS_PATH.test(t) || t.includes('..')) return null
  const ends = bare ? Math.min(PARTICLE_MAX, t.length - 1) : 0
  if (bare) {
    // a bare word: a folder below a top folder, written with its slash ("groups/마케팅팀/브랜드/에"). A top folder alone
    // ("in skills/") or a place written without its slash ("in shared/주간보고, or …") is how a tool's own line says
    // it, and a name's last letters are never taken for a particle when the whole word is a place
    const whole = t.replace(/[.,;:!?。、]+$/, '').replace(/\/+$/, '').normalize('NFC')
    if (whole.split('/').length < 2) return null
    if (!/\/[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]{0,3}[.,;:!?。、]*$/u.test(t)) return null
    if (!t.replace(/[.,;:!?。、]+$/, '').endsWith('/')) { let w: string | null = null; try { w = label(whole) } catch { w = null } if (w) return null }
  }
  for (let cut = 0; cut <= ends; cut++) {
    const head = t.slice(0, t.length - cut)
    const tail = t.slice(t.length - cut)
    // the cut part is a sentence mark or a particle (Hangul or kana), never part of a name like ".pdf"
    if (cut && !/^[.,;:!?。、]*[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]*[.,;:!?。、]*$/u.test(tail)) continue
    const [, core = '', marks = ''] = /^(.*?)([.,;:!?。、]*)$/u.exec(head) ?? []
    // a bare word: only a folder written with its slash (a file's path in a sentence is what a tool's own line repeats)
    if (bare && !core.endsWith('/')) continue
    const rel = core.replace(/\/+$/, '').normalize('NFC')
    if (bare && rel.split('/').length < 2) continue
    if (!rel.includes('/') && !IS_PATH.test(core)) continue
    let name: string | null = null
    try { name = label(rel) } catch { name = null }
    if (name) return linkOf(rel, name) + (shown ? ` (\`${core}\`)` : '') + marks + tail
  }
  return null
}

/** the end of the backtick run of exactly `n` that closes a code span opened before `from`, or -1 */
function closingRun(line: string, from: number, n: number): number {
  for (let j = from; j < line.length;) {
    if (line[j] !== '`') { j++; continue }
    let k = j
    while (line[k] === '`') k++
    if (k - j === n) return j
    j = k
  }
  return -1
}

/** One line's text outside code blocks: inline code (a span closed by a backtick run of the same length) and bare
 * folder paths that are team places as links; Markdown links stay */
function linkLine(line: string, label: PathLabel, shown: boolean, before = '\n'): string {
  if (!line.includes('/')) return line
  let out = ''
  let text = ''
  // what comes before the text in hand (a line break at a line's start): a bare path counts only after a space or an
  // opening mark, never right after a quote, a link or a code span, nor at a piece's cut in the middle of a line
  let prev = before
  const bare = (t: string) => (prev + t).replace(BARE_PATH, (_all, lead: string, p: string) => lead + (pathLink(p, label, true, shown) ?? p)).slice(prev.length)
  for (let i = 0; i < line.length;) {
    if (line[i] === '`') {
      let k = i
      while (line[k] === '`') k++
      const end = closingRun(line, k, k - i)
      if (end < 0) { text += line.slice(i, k); i = k; continue }
      // a span's content: one space on each side taken off when both are there (CommonMark)
      let code = line.slice(k, end)
      if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1)
      out += bare(text) + (pathLink(code, label, false, shown) ?? line.slice(i, end + (k - i)))
      text = ''
      i = end + (k - i)
      prev = '`'
      continue
    }
    if (line[i] === '[' || (line[i] === '!' && line[i + 1] === '[')) {
      LINK_AT.lastIndex = i
      const m = LINK_AT.exec(line)
      if (m) { out += bare(text) + m[0]; text = ''; i += m[0].length; prev = ')'; continue }
    }
    text += line[i]
    i++
  }
  return out + bare(text)
}

/** Where the stream stands: in a fenced code block; at a line's start; what the line now going on is (`kind`) and
 * whether it is blank so far; what the line before was; whether a list goes on (an indented line there is the list's,
 * not code) */
export interface PathState { fence: boolean; lineStart: boolean; lastChar: string; kind: 'text' | 'code' | 'fence'; blank: boolean; prevBlank: boolean; prevCode: boolean; inList: boolean }
export const pathStart = (): PathState => ({ fence: false, lineStart: true, lastChar: '', kind: 'text', blank: true, prevBlank: true, prevCode: false, inList: false })

/** Complete text: team paths written as text become links (`label`; null: nothing changes, only `state` follows the
 * text); code blocks and links stay. `state` carries a stream's place from one piece to the next. */
export function linkTeamPaths(text: string, label: PathLabel | null, state: PathState = pathStart(), shown = false): string {
  if (!text) return text
  const lines = text.split('\n')
  const out = lines.map((line, i) => {
    const last = i === lines.length - 1
    if (i > 0 || state.lineStart) {
      // a new line: what it is, by its start
      if (FENCE.test(line)) { state.fence = !state.fence; state.kind = 'fence' }
      else if (state.fence) state.kind = 'fence'
      else if (INDENTED.test(line) && line.trim() && !state.inList && (state.prevBlank || state.prevCode)) state.kind = 'code'
      else {
        state.kind = 'text'
        if (LIST_ITEM.test(line)) state.inList = true
        else if (line.trim() && !/^\s/.test(line) && state.prevBlank) state.inList = false
      }
      state.blank = !line.trim()
    } else state.blank &&= !line.trim()
    const done = state.kind !== 'text' || !label ? line : linkLine(line, label, shown, i > 0 || state.lineStart ? '\n' : state.lastChar || '\n')
    if (!last) {
      // the line ends here: what the next one follows
      // indented code goes on over blank lines; a fence's lines are no indented code
      state.prevCode = state.kind === 'code' || (state.kind === 'text' && state.blank && state.prevCode)
      state.prevBlank = state.blank
    }
    return done
  })
  state.lineStart = text.endsWith('\n')
  state.lastChar = text.at(-1) ?? ''
  return out.join('\n')
}

/** Where the piece's end must be held back because a team path or a code span may still be coming (an unclosed
 * backtick run, a word that is the start of a team path, a new line of white space only), or -1. Text with no such
 * start (any Japanese or Chinese sentence without spaces) is never held. */
function pathHoldAt(text: string): number {
  const line = text.lastIndexOf('\n') + 1
  let at = -1
  // a new line of white space only: its kind (indented code) is not known yet
  if (line < text.length && !text.slice(line).trim()) return line
  // the first backtick run of the line no run of its length closes yet
  for (let i = line; i < text.length;) {
    if (text[i] !== '`') { i++; continue }
    let k = i
    while (text[k] === '`') k++
    const end = closingRun(text, k, k - i)
    if (end < 0 || end >= text.length) { at = i; break }
    i = end + (k - i)
  }
  // the last word, when it could still be a team path: after a space or an opening mark, a start of "shared/" … or a
  // team path that has not ended
  let w = text.length
  while (w > line && !LEAD_CHAR.test(text[w - 1]!)) w--
  const word = text.slice(w)
  if (word && (TOPS.some((t) => t.startsWith(word)) || STILL_PATH.test(word))) at = at < 0 ? w : Math.min(at, w)
  return at
}

/** The streaming side: holds a link that is not complete yet, repairs complete ones; with `paths`, also holds what may
 * still be a team path or a code span, and turns complete ones into links (linkTeamPaths). Every piece moves the code
 * block state on, with or without `paths`, so a block opened before the first tool call is still known. */
export class FileLinkRepair {
  private pending = ''
  private state: PathState = pathStart()
  constructor(private readonly resolve: FileLinkResolve, private readonly paths: () => PathLabel | null = () => null,
    private readonly keepPath: () => boolean = () => false) {}
  get held(): string { return this.pending }
  /** drop what is held; `kept`: the answer as it now stands (the code block state is taken from it) */
  clear(kept = '') { this.pending = ''; this.state = pathStart(); linkTeamPaths(kept, null, this.state) }

  push(piece: string): string {
    this.pending += piece
    let cut = this.pending.length
    const b = this.pending.lastIndexOf('[')
    if (b >= 0 && this.pending.length - b <= HOLD_MAX && OPEN_LINK.test(this.pending.slice(b))) cut = b
    const label = this.paths()
    if (label) {
      const h = pathHoldAt(this.pending)
      if (h >= 0 && this.pending.length - h <= HOLD_MAX) cut = Math.min(cut, h)
    }
    const out = this.pending.slice(0, cut)
    this.pending = this.pending.slice(cut)
    return this.fix(out, label)
  }

  flush(): string {
    const out = this.pending
    this.pending = ''
    return this.fix(out, this.paths())
  }

  private fix(text: string, label: PathLabel | null): string {
    const fixed = repairFileLinks(text, this.resolve)
    return linkTeamPaths(fixed, label, this.state, label ? this.keepPath() : false)
  }
}

const nfc = (s: string) => s.normalize('NFC')
/** a link label as a file name: without code marks or surrounding space */
const labelName = (label: string) => nfc(label.replace(/`/g, '').trim())

/**
 * The resolver for one person: a link whose path they may open stays; else the entry of the link's folder whose name
 * is the label (or the link's own last part, NFC), else the one file of `known` (this turn's own files) of that name.
 * Only a path the person may read.
 */
export function fileLinkResolver(files: FileService, user: () => Principal, known: () => readonly string[] = () => []): FileLinkResolve {
  const readable = (rel: string): boolean => {
    if (!rel) return false
    try { authorize(files.fx, files.rules(), user(), rel, 'read'); return true } catch { return false }
  }
  return (raw, label) => {
    const p = raw.replace(/^\/+|\/+$/g, '')
    if (p && !p.includes('\uFFFD') && readable(p)) return null
    const names = [...new Set([labelName(label), nfc(p.slice(p.lastIndexOf('/') + 1))])].filter((n) => n && !n.includes('\uFFFD') && !n.includes('/'))
    if (!names.length) return null
    // the folder the link names (its folder part is usually right): an entry of that name
    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
    const segs = dir.split('/')
    // a folder of the team only: no '..', hidden or odd name is listed (the model wrote it)
    if (dir && !dir.includes('\uFFFD') && segs.every((g, i) => g && !badSegment(g) && !hiddenEntry(g, i))) {
      let ents: string[] = []
      try { ents = readdirPinned(path.join(files.fx.root, ...segs)) } catch { ents = [] }
      for (const n of names) {
        const hit = ents.find((e) => nfc(e) === n && !hiddenEntry(e, segs.length) && !badSegment(e))
        if (hit && readable(`${dir}/${hit}`)) return `${dir}/${hit}`
      }
    }
    // this turn's own files of that name: only one, never a guess between two
    for (const n of names) {
      const hits = [...new Set(known().filter((k) => nfc(k.slice(k.lastIndexOf('/') + 1)) === n))]
      if (hits.length === 1 && readable(hits[0]!)) return hits[0]!
    }
    return null
  }
}
