// D1 보고서 as a PDF through typst (artifacts PR 10; docs/design/artifacts.md §8; decision
// docs/decisions/20261209-artifacts-templates-d1-b1.md): typst lays the A4 pages out itself (the running header with the
// logo and the title and the footer with the kit's footer text, "대외비" and the page number on every page after the
// cover, the contents with their page numbers from `outline()`, breaking a table over pages with its header repeated),
// from the same plan as the preview and the Word file (d1.ts planDoc). No browser and no script: the export compiles it
// in its isolation, as it does the slides' PDF. Nothing from the content becomes typst markup: every text is a string
// literal in code mode (engine/typst.ts `lit`), every colour a checked "#rrggbb", every length a number we made. Charts
// are the preview's own SVG (print.ts chartSvg, numbers, checked colours and escaped text only) as image files; the logo
// goes in only when its bytes are a PNG, JPEG or GIF (extOf). Hangul words are kept whole (each in a box), as the preview's
// keep-all does.
import type { Locale } from '@mycel/shared/api'
import { extOf } from '../engine/pptx'
import { marked } from '../engine/text'
import { fontsOf, lit, type TypstDoc } from '../engine/typst'
import type { DocumentContent, PrintOptions } from '../model'
import { WORDS } from './kit'
import { chartSvg, PRINT_WORDS } from './print'
import { alpha } from './theme'
import { CHART_BOX, cellText, type DocPlan } from './d1'

/** a checked colour as typst; anything else black */
const col = (c: string) => `rgb(${lit(/^#[0-9a-f]{6}$/i.test(c.slice(0, 7)) ? c.slice(0, 7) : '#000000')})`
/** "#rrggbbaa" on white, as one opaque colour (a printer has no alpha) */
function onWhite(rgba: string): string {
  const a = rgba.length === 9 ? Number.parseInt(rgba.slice(7), 16) / 255 : 1
  const n = Number.parseInt(rgba.slice(1, 7), 16)
  const ch = (s: number) => Math.round(((n >> s) & 255) * a + 255 * (1 - a)).toString(16).padStart(2, '0')
  return `#${ch(16)}${ch(8)}${ch(0)}`
}
const HANGUL = /\p{Script=Hangul}/u

/** A text as typst content: *stars* in the accent (bold), Hangul words each in a box (never broken inside). */
function runs(raw: string, accent: string): string {
  const { text, accent: m } = marked(raw)
  const parts: string[] = []
  let buf = '', cur: boolean | null = null
  const word = (w: string) => (HANGUL.test(w) ? `box(${lit(w)})` : lit(w))
  const flush = () => {
    if (!buf) return
    const pieces = buf.split(/(\s+)/).filter((s) => s.length).map((s) => (/^\s+$/.test(s) ? lit(' ') : word(s)))
    const body = `([] + ${pieces.join(' + ')})`
    parts.push(cur ? `text(fill: ${accent}, weight: "bold", ${body})` : body)
    buf = ''
  }
  ;[...text].forEach((ch, i) => { const a = m[i] ?? false; if (a !== cur) { flush(); cur = a } buf += ch })
  flush()
  return parts.length ? `([] + ${parts.join(' + ')})` : '[]'
}

export function d1Typst(plan: DocPlan, c: DocumentContent, o: Pick<PrintOptions, 'tokens' | 'lang' | 'title' | 'read'>): TypstDoc {
  const p = plan.pal
  const W = PRINT_WORDS[plan.lang], K = WORDS[plan.lang]
  const files: [string, Uint8Array][] = []
  const INK = col(p.ink), MUTED = col(p.muted), LINE = col(p.line), PANEL = col(p.panel), ACCENT = col(p.accent), MARK = col(p.mark), SEAL = col(p.status.late.text)
  const R = (s: string) => runs(s, ACCENT)

  // the logo, only when its bytes say it is a picture typst reads as such
  const bytes = p.logo && o.read ? o.read(p.logo.src) : null
  const ext = bytes ? extOf(bytes) : null
  let logo: ((h: number) => string) | null = null
  if (p.logo && bytes && (ext === 'png' || ext === 'jpeg' || ext === 'gif')) {
    const name = `logo.${ext === 'jpeg' ? 'jpg' : ext}`
    files.push([name, bytes])
    logo = (h) => `image(${lit(name)}, height: ${h}pt)`
  }

  const small = (s: string, extra = '') => `text(size: 7.9pt, fill: ${MUTED}${extra}, ${lit(s)})`
  const header = `block(width: 100%, stroke: (bottom: 0.75pt + ${LINE}), inset: (bottom: 6pt), grid(columns: (1fr, auto), align: (left + horizon, right + horizon), ${logo ? logo(15) : '[]'}, ${small(o.title)}))`
  const footer = `block(width: 100%, stroke: (top: 0.75pt + ${LINE}), inset: (top: 6pt), grid(columns: (1fr, auto, 1fr), align: (left, center, right), ${small(p.footer.text)}, ${p.footer.confidential ? `text(size: 7.9pt, fill: ${SEAL}, weight: "bold", ${lit(K.confidential)})` : '[]'}, ${p.footer.pageNumbers ? `text(size: 7.9pt, fill: ${MUTED}, weight: "bold", counter(page).display())` : '[]'}))`

  const out: string[] = []
  // the cover
  out.push(`#grid(columns: (1fr, auto), align: (left + horizon, right + horizon), ${logo ? logo(27) : '[]'}, ${c.meta.docNo ? `text(size: 9pt, fill: ${MUTED}, ${lit(`${W.docNo} ${c.meta.docNo}`)})` : '[]'})`)
  out.push('#v(150pt)')
  out.push(`#rect(width: 48pt, height: 4.5pt, radius: 2.25pt, fill: ${MARK})`)
  out.push('#v(18pt)')
  out.push(`#block(text(size: 25.5pt, weight: "extrabold", tracking: -0.03em, ${R(c.meta.title)}))`)
  out.push('#v(1fr)')
  out.push(`#line(length: 100%, stroke: 0.75pt + ${LINE})`)
  out.push('#v(10pt)')
  out.push(`#grid(columns: (auto, 1fr), column-gutter: 18pt, row-gutter: 9pt, text(size: 9.75pt, fill: ${MUTED}, ${lit(W.date)}), text(size: 9.75pt, weight: "bold", ${lit(c.meta.date)}), text(size: 9.75pt, fill: ${MUTED}, ${lit(W.author)}), text(size: 9.75pt, weight: "bold", ${lit(c.meta.author)}))`)
  if (p.footer.confidential) out.push(`#v(12pt)\n#text(size: 9pt, weight: "extrabold", fill: ${SEAL}, tracking: 0.08em, ${lit(K.confidential)})`)
  out.push('#pagebreak()')
  // the contents
  if (plan.toc.length) {
    out.push(`#block(width: 100%, stroke: (bottom: 1.5pt + ${INK}), inset: (bottom: 9pt), below: 14pt, text(size: 15pt, weight: "extrabold", tracking: -0.02em, ${lit(W.contents)}))`)
    out.push('#outline(title: none, depth: 2, indent: 1.6em)')
    out.push('#pagebreak()')
  }

  plan.blocks.forEach((b, k) => {
    switch (b.t) {
      case 'heading':
        out.push(`#heading(level: ${b.level}, outlined: ${b.level <= 2}, numbering: none, [] + text(fill: ${ACCENT}, ${lit(b.num)}) + h(${b.level === 1 ? 9 : 7}pt) + ${R(b.text)})`)
        return
      case 'para':
        for (const part of b.text.split('\n').filter((s) => s.trim())) out.push(`#par(${R(part)})`)
        return
      case 'bullets':
        out.push(`#list(marker: text(fill: ${MARK}, "•"), ${b.items.map((it) => R(it)).join(', ')})`)
        return
      case 'table': {
        const cols = b.widths.map((w) => `${Math.round(w * 1000) / 1000}fr`).join(', ')
        const numeric = `(${b.numeric.map(String).join(', ')},)`
        const head = b.columns.map((h) => `table.cell(text(size: 9pt, weight: "bold", ${lit(h)}))`).join(', ')
        const body = b.rows.map((r) => r.map((v) => `[] + ${lit(cellText(v))}`).join(', ')).join(',\n  ')
        out.push(`#block(above: 14pt, below: 14pt, {
 block(below: 7pt, sticky: true, text(size: 9pt, weight: "bold", [] + text(fill: ${ACCENT}, ${lit(`${W.table} ${b.no}.`)}) + ${b.caption ? `" " + ${lit(b.caption)}` : '[]'}))
 set text(size: 9.4pt)
 table(columns: (${cols}), inset: (x: 7.5pt, y: 5pt), align: (x, y) => if ${numeric}.at(x) { right + top } else { left + top },
  fill: (x, y) => if y == 0 { ${PANEL} } else { none },
  stroke: (x, y) => (bottom: 0.75pt + ${LINE}, top: if y == 0 { 1.1pt + ${INK} } else { none }),
  table.header(${head}),
  ${body})
})`)
        return
      }
      case 'chart': {
        const name = `fig${k}.svg`
        const label = `${W.figure} ${b.no}${b.title ? `. ${b.title}` : ''}`
        files.push([name, new TextEncoder().encode(chartSvg(b.chart.draw, CHART_BOX, `f${k}`, label, fontFamilies(o.lang)))])
        out.push(`#block(breakable: false, above: 14pt, below: 16pt, {
 image(${lit(name)}, width: 100%)
 v(4pt)
 text(size: 9pt, weight: "bold", [] + text(fill: ${ACCENT}, ${lit(`${W.figure} ${b.no}.`)}) + ${b.title ? `" " + ${lit(b.title)}` : '[]'})
})`)
        return
      }
      case 'callout': {
        const tone = b.tone === 'warn' ? p.status['at-risk'] : null
        const fill = col(tone ? tone.fill : onWhite(alpha(p.mark, 0.07)))
        const bar = col(tone ? tone.dot : p.mark)
        const ps = b.text.split('\n').filter((s) => s.trim()).map((s) => `par(${R(s)})`).join('\n ')
        out.push(`#block(width: 100%, breakable: false, above: 12pt, below: 12pt, fill: ${fill}, inset: (x: 13.5pt, y: 10.5pt), radius: (right: 7.5pt), stroke: (left: 2.25pt + ${bar}), {\n ${ps}\n})`)
        return
      }
      case 'signature': {
        const n = b.names.length
        const names = b.names.map((nm) => `table.cell(fill: ${PANEL}, text(size: 8.6pt, weight: "bold", ${lit(nm)}))`).join(', ')
        out.push(`#v(14pt)\n#align(right, block(breakable: false, table(columns: (auto,) + (70pt,) * ${n}, rows: (auto, 48pt), stroke: 0.75pt + ${LINE}, align: center + horizon, inset: 6pt,
 table.cell(rowspan: 2, text(size: 8.6pt, fill: ${MUTED}, ${lit(W.approval)})), ${names}, ${Array.from({ length: n }, () => '[]').join(', ')})))`)
        return
      }
      case 'pagebreak':
        out.push('#pagebreak()')
    }
  })

  const source = `#set document(title: ${lit(o.title)}, author: (${lit(c.meta.author)},), date: none)
#set page(paper: "a4", margin: (top: 25mm, bottom: 22mm, x: 22mm), header-ascent: 35%, footer-descent: 35%,
 header: context { if here().page() > 1 { ${header} } },
 footer: context { if here().page() > 1 { ${footer} } })
#set text(font: ${fontsOf(o.lang, p.font)}, size: 10.5pt, fill: ${INK}, lang: ${lit(o.lang)}, hyphenate: false)
#set par(leading: 0.95em, spacing: 1.15em, justify: false)
#set list(indent: 4pt, body-indent: 8pt, spacing: 0.8em)
#show list: set block(above: 10pt, below: 14pt)
#show heading: set text(fill: ${INK})
#show heading.where(level: 1): it => block(width: 100%, above: 24pt, below: 10pt, sticky: true, stroke: (bottom: 0.75pt + ${LINE}), inset: (bottom: 6pt), text(size: 15.75pt, weight: "extrabold", tracking: -0.02em, it.body))
#show heading.where(level: 2): it => block(above: 18pt, below: 8pt, sticky: true, text(size: 12.75pt, weight: "bold", tracking: -0.015em, it.body))
#show heading.where(level: 3): it => block(above: 14pt, below: 6pt, sticky: true, text(size: 11.25pt, weight: "bold", it.body))
#show outline.entry.where(level: 1): set text(weight: "bold")
#show outline.entry.where(level: 1): set block(above: 11pt)
${out.join('\n')}
`
  return { source, files }
}

/** the SVG text's families, as typst draws the chart's labels with its own fonts */
function fontFamilies(lang: Locale): string {
  return fontsOf(lang, undefined).replace(/^\(|\)$/g, '').replace(/"/g, "'")
}
