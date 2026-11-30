// The side panel's Markdown: the answers' common forms (paragraphs, headings, lists, quotes, code, tables, bold, italics,
// inline code, links) as a small tree the panel turns into DOM nodes with textContent only, never innerHTML: an answer can carry
// a page's words, and nothing in it may become markup or a script. Links only to http(s). Pure (unit-tested).
import { stepPlace } from '../../shared/src/step-labels'

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong' | 'em'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  | { t: 'quote'; c: Inline[] }
  | { t: 'pre'; v: string }
  | { t: 'hr' }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }

/** a table column's alignment from its separator cell (`:--`, `:-:`, `--:`), null: the default */
export type Align = 'left' | 'center' | 'right' | null

/** An http(s) address as a link may open it, or null. */
export function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch {
    return null
  }
}

export function inline(src: string): Inline[] {
  const out: Inline[] = []
  let buf = ''
  const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = '' } }
  let i = 0
  while (i < src.length) {
    const ch = src[i]!
    if (ch === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i) { flush(); out.push({ t: 'code', v: src.slice(i + 1, end) }); i = end + 1; continue }
    }
    if ((ch === '*' || ch === '_') && src[i + 1] === ch) {
      const end = src.indexOf(ch + ch, i + 2)
      if (end > i + 2) { flush(); out.push({ t: 'strong', c: inline(src.slice(i + 2, end)) }); i = end + 2; continue }
    }
    if ((ch === '*' || ch === '_') && src[i + 1] !== ch && src[i + 1] !== ' ') {
      const end = src.indexOf(ch, i + 1)
      // _ only between word boundaries (snake_case words stay as they are)
      if (end > i + 1 && (ch === '*' || ((i === 0 || /\W/.test(src[i - 1]!)) && (end + 1 >= src.length || /\W/.test(src[end + 1]!))))) {
        flush(); out.push({ t: 'em', c: inline(src.slice(i + 1, end)) }); i = end + 1; continue
      }
    }
    if (ch === '[') {
      const close = src.indexOf('](', i + 1)
      const end = close > i ? src.indexOf(')', close + 2) : -1
      if (close > i && end > close) {
        const href = safeHref(src.slice(close + 2, end))
        if (href) { flush(); out.push({ t: 'link', href, c: inline(src.slice(i + 1, close)) }); i = end + 1; continue }
      }
    }
    // a bare address
    if ((ch === 'h') && /^https?:\/\//.test(src.slice(i, i + 8))) {
      const m = /^https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/.exec(src.slice(i))
      const href = m ? safeHref(m[0]) : null
      if (m && href) { flush(); out.push({ t: 'link', href, c: [{ t: 'text', v: m[0] }] }); i += m[0].length; continue }
    }
    buf += ch
    i++
  }
  flush()
  return out
}

/** A local engine's answer (the person's own Claude Code or Codex) can carry anything a page or a tool printed: no image
 * is ever shown for it, `![alt](url)` becomes its alt text (an image address would be a request to any server). Links
 * stay http(s) only (safeHref). */
export function withoutImages(md: string): string {
  return md.replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, (_m, alt: string) => alt)
}

/** The cells of a table row (GFM): the outer pipes are optional, `\|` is a pipe inside a cell, a pipe inside `code`
 * does not split. */
export function tableCells(line: string): string[] {
  let src = line.trim()
  if (src.startsWith('|')) src = src.slice(1)
  if (src.endsWith('|') && !src.endsWith('\\|')) src = src.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  let inCode = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (ch === '\\' && src[i + 1] === '|') { cur += '|'; i++; continue }
    if (ch === '`') inCode = !inCode
    if (ch === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue }
    cur += ch
  }
  cells.push(cur.trim())
  return cells
}

/** a table's second line: dashes per column, colons for alignment, at least one pipe (`---|---`, `| :-- | --: |`) */
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$|^\s*\|\s*:?-+:?\s*\|\s*$/

/** A table starts at `i`: a row with a pipe, then the separator with as many columns. */
function tableAt(lines: string[], i: number): boolean {
  const head = lines[i]!
  const sep = lines[i + 1]
  if (!head.includes('|') || sep === undefined || !TABLE_SEP.test(sep)) return false
  return tableCells(head).length === tableCells(sep).length
}

export function parse(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let para: string[] = []
  const endPara = () => { if (para.length) { out.push({ t: 'p', c: inline(para.join('\n')) }); para = [] } }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = /^\s*(```|~~~)/.exec(line)
    if (fence) {
      endPara()
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!)) body.push(lines[i++]!)
      out.push({ t: 'pre', v: body.join('\n') })
      continue
    }
    if (!line.trim()) { endPara(); continue }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) { endPara(); out.push({ t: 'h', level: Math.min(3, h[1]!.length) as 1 | 2 | 3, c: inline(h[2]!.trim()) }); continue }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { endPara(); out.push({ t: 'hr' }); continue }
    if (/^\s*>/.test(line)) {
      endPara()
      const q: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i]!)) q.push(lines[i++]!.replace(/^\s*>\s?/, ''))
      i--
      out.push({ t: 'quote', c: inline(q.join('\n')) })
      continue
    }
    const li = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (li) {
      endPara()
      const ordered = /\d/.test(li[1]!)
      const items: Inline[][] = []
      while (i < lines.length) {
        const m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]!)
        if (!m || /\d/.test(m[1]!) !== ordered) break
        items.push(inline(m[2]!))
        i++
      }
      i--
      out.push({ t: ordered ? 'ol' : 'ul', items })
      continue
    }
    if (tableAt(lines, i)) {
      endPara()
      const head = tableCells(line)
      const align: Align[] = tableCells(lines[i + 1]!).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null))
      const rows: Inline[][][] = []
      i += 2
      // body rows until a blank line or a line without a pipe; each as wide as the header (missing cells empty, extra dropped)
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        const cells = tableCells(lines[i++]!)
        rows.push(head.map((_, k) => inline(cells[k] ?? '')))
      }
      i--
      out.push({ t: 'table', align, head: head.map((c) => inline(c)), rows })
      continue
    }
    para.push(line)
  }
  endPara()
  return out
}

/** A team step's line with its team path in words, as the web app's step list says it ("파일 읽기 · 첨부한 파일 ›
 * page.txt", never "users/<id>/.attachments/<chat>/page.txt"; shared/src/step-labels.ts stepPlace). `lang`: the
 * panel's language (uiLanguage). A line that names no team path comes back as it is. */
export function stepLine(s: { tool?: string; label: string }, lang: string): string {
  const l = lang.slice(0, 2).toLowerCase()
  const locale = (['ko', 'en', 'id', 'ja', 'es', 'zh'] as const).find((x) => x === l) ?? 'en'
  try { return stepPlace(s.tool ? { tool: s.tool } : {}, s.label, locale).label } catch { return s.label }
}
