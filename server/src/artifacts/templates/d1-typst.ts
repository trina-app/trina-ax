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
import { CHART_BOX, FACT_W, WHEN_W, TL_GAP, cellText, toneOf, type DocPlan, type GridBlock, type Tone } from './d1'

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
  const meta2 = (rows: readonly (readonly [string, string])[]) => `#grid(columns: (auto, 1fr), column-gutter: 18pt, row-gutter: 9pt, ${rows.map(([k, v]) => `text(size: 9.75pt, fill: ${MUTED}, ${lit(k)}), text(size: 9.75pt, weight: "bold", ${lit(v)})`).join(', ')})`
  const conf = `#v(12pt)\n#text(size: 9pt, weight: "extrabold", fill: ${SEAL}, tracking: 0.08em, ${lit(K.confidential)})`
  const style = plan.style.cover
  if (style === 'report') {
    // the cover
    out.push(`#grid(columns: (1fr, auto), align: (left + horizon, right + horizon), ${logo ? logo(27) : '[]'}, ${c.meta.docNo ? `text(size: 9pt, fill: ${MUTED}, ${lit(`${W.docNo} ${c.meta.docNo}`)})` : '[]'})`)
    out.push('#v(150pt)')
    out.push(`#rect(width: 48pt, height: 4.5pt, radius: 2.25pt, fill: ${MARK})`)
    out.push('#v(18pt)')
    out.push(`#block(text(size: 25.5pt, weight: "extrabold", tracking: -0.03em, ${R(c.meta.title)}))`)
    out.push('#v(1fr)')
    out.push(`#line(length: 100%, stroke: 0.75pt + ${LINE})`)
    out.push('#v(10pt)')
    out.push(meta2([[W.date, c.meta.date], [W.author, c.meta.author]]))
    if (p.footer.confidential) out.push(conf)
    out.push('#pagebreak()')
  } else if (style === 'proposal') {
    // a band in the cover colour over the top of the page (into the margins), the title at its foot
    const ON = col(p.onCover), ONM = col(p.onCoverMuted)
    out.push(`#place(top + left, dx: -22mm, dy: -25mm, block(width: 210mm, height: 128mm, fill: ${col(p.cover)}, inset: (x: 22mm, top: 25mm, bottom: 14mm), {
 grid(columns: (1fr, auto), text(size: 9pt, weight: "extrabold", tracking: 0.24em, fill: ${ONM}, upper(${lit(W.proposal)})), ${c.meta.docNo ? `text(size: 9pt, fill: ${ONM}, ${lit(`${W.docNo} ${c.meta.docNo}`)})` : '[]'})
 place(bottom + left, block(width: 100%, {
  rect(width: 48pt, height: 4.5pt, radius: 2.25pt, fill: ${ON})
  v(14pt)
  text(size: 25.5pt, weight: "extrabold", tracking: -0.03em, fill: ${ON}, ${runs(c.meta.title, ON)})
 }))
}))`)
    out.push('#v(1fr)')
    out.push(`#grid(columns: (1fr, auto), align: (left + bottom, right + bottom), ${'block(' + meta2([[W.proposalDate, c.meta.date], [W.proposer, c.meta.author]]).slice(1) + ')'}, ${logo ? logo(27) : '[]'})`)
    if (p.footer.confidential) out.push(conf)
    out.push('#pagebreak()')
  } else if (style === 'sop') {
    const rev = c.blocks.find((b) => b.t === 'revisions')
    const version = rev && rev.t === 'revisions' ? rev.items.at(-1)!.version : ''
    const rows: [string, string][] = [...(c.meta.docNo ? [[W.docNo, c.meta.docNo] as [string, string]] : []), ...(version ? [[W.current, version] as [string, string]] : []), [W.effective, c.meta.date], [W.author, c.meta.author]]
    out.push(`#grid(columns: (1fr, auto), align: (left + horizon, right + horizon), ${logo ? logo(27) : '[]'}, text(size: 9pt, weight: "extrabold", tracking: 0.2em, fill: ${ACCENT}, upper(${lit(W.sop)})))`)
    out.push('#v(110pt)')
    out.push(`#rect(width: 48pt, height: 4.5pt, radius: 2.25pt, fill: ${MARK})`)
    out.push('#v(18pt)')
    out.push(`#block(text(size: 25.5pt, weight: "extrabold", tracking: -0.03em, ${R(c.meta.title)}))`)
    out.push('#v(1fr)')
    out.push(`#table(columns: (${Math.round(FACT_W * 0.75)}pt, 1fr), inset: (x: 7.5pt, y: 6pt), fill: (x, y) => if x == 0 { ${PANEL} } else { none },
 stroke: (x, y) => (bottom: 0.75pt + ${LINE}, top: if y == 0 { 1.1pt + ${INK} } else { none }),
 ${rows.map(([k, v]) => `text(size: 9pt, fill: ${MUTED}, ${lit(k)}), text(size: 9.4pt, weight: "bold", ${lit(v)})`).join(',\n ')})`)
    if (p.footer.confidential) out.push(conf)
    out.push('#pagebreak()')
  } else {
    // a memo: no cover sheet; the kind, the logo, the title and who wrote it, over a rule
    out.push(`#block(width: 100%, stroke: (bottom: 1.5pt + ${INK}), inset: (bottom: 12pt), below: 14pt, grid(columns: (1fr, auto), row-gutter: 6pt, align: (left + top, right + top),
 text(size: 9pt, weight: "extrabold", tracking: 0.2em, fill: ${ACCENT}, upper(${lit(W.minutes)})), grid.cell(rowspan: 2, ${logo ? logo(21) : '[]'}),
 text(size: 19.5pt, weight: "extrabold", tracking: -0.03em, ${R(c.meta.title)}),
 grid.cell(colspan: 2, text(size: 9pt, fill: ${MUTED}, [] + ${[`${W.date} ${c.meta.date}`, `${W.author} ${c.meta.author}`, ...(c.meta.docNo ? [`${W.docNo} ${c.meta.docNo}`] : [])].map((x) => lit(x)).join(' + h(12pt) + ')}${p.footer.confidential ? ` + h(12pt) + text(fill: ${SEAL}, weight: "extrabold", ${lit(K.confidential)})` : ''}))))`)
  }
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
        return
      case 'facts':
        out.push(`#table(columns: (${Math.round(FACT_W * 0.75)}pt, 1fr), inset: (x: 7.5pt, y: 5pt), fill: (x, y) => if x == 0 { ${PANEL} } else { none },
 stroke: (x, y) => (bottom: 0.75pt + ${LINE}, top: if y == 0 { 1.1pt + ${INK} } else { none }),
 ${b.rows.map((r) => `text(size: 9pt, fill: ${MUTED}, weight: "bold", ${lit(r.label)}), text(size: 9.4pt, weight: "semibold", [] + ${lit(r.value)})`).join(',\n ')})
#v(6pt)`)
        return
      case 'timeline': {
        const any = b.items.some((it) => it.status)
        const rows = b.items.map((it) => {
          const tone = it.status ? toneOf(p, it.status) : null
          const dot = col(tone ? tone.dot : p.mark)
          const filled = it.status === 'done' || it.status === 'late'
          return `text(size: 9pt, weight: "bold", fill: ${ACCENT}, ${lit(it.when)}), align(center, move(dy: 2.5pt, circle(radius: 4pt, fill: ${filled ? dot : col(p.paper)}, stroke: 2pt + ${dot}))), ${R(it.what)}${any ? `, ${it.status ? chip(it.status, WORDS[plan.lang].status[it.status]) : '[]'}` : ''}`
        })
        out.push(`#block(above: 12pt, below: 14pt, {
 ${b.caption ? `block(below: 8pt, sticky: true, text(size: 9pt, weight: "bold", ${lit(b.caption)}))` : ''}
 grid(columns: (${Math.round(WHEN_W * 0.75)}pt, ${Math.round(TL_GAP * 0.75)}pt, 1fr${any ? ', auto' : ''}), row-gutter: 9pt, column-gutter: 0pt,
  ${rows.join(',\n  ')})
})`)
        return
      }
      case 'decisions':
        out.push(`#block(above: 8pt, below: 14pt, stroke: (top: 1.1pt + ${INK}), table(columns: (22pt, 1fr), inset: (x: 4pt, y: 6pt), stroke: (x, y) => (bottom: 0.75pt + ${LINE}), align: (left + horizon, left + horizon),
 ${b.items.map((it, i) => `box(width: 15pt, height: 15pt, radius: 3.5pt, fill: ${MARK}, align(center + horizon, text(size: 8.6pt, weight: "extrabold", fill: ${col(p.paper)}, ${lit(String(i + 1))}))), ${R(it)}`).join(',\n ')}))`)
        return
      case 'steps':
        out.push(`#block(above: 8pt, below: 14pt, grid(columns: (24pt, 1fr), column-gutter: 9pt, row-gutter: 11pt,
 ${b.items.map((it, i) => {
    const parts = [`par(${R(it.text)})`]
    if (it.note) parts.push(`block(width: 100%, fill: ${PANEL}, inset: (x: 9pt, y: 6pt), radius: 5pt, text(size: 9.4pt, [] + text(weight: "bold", ${lit(W.note)}) + h(6pt) + ${R(it.note)}))`)
    if (it.warn) { const t = p.status['at-risk']; parts.push(`block(width: 100%, fill: ${col(t.fill)}, inset: (x: 9pt, y: 6pt), radius: (right: 5pt), stroke: (left: 2.25pt + ${col(t.dot)}), text(size: 9.4pt, [] + text(weight: "bold", fill: ${SEAL}, ${lit(W.warn)}) + h(6pt) + ${R(it.warn)}))`) }
    return `circle(radius: 11pt, stroke: 1.5pt + ${MARK}, align(center + horizon, text(size: 10.5pt, weight: "extrabold", fill: ${ACCENT}, ${lit(String(i + 1))}))), block(breakable: false, { ${parts.join('\n  v(4pt)\n  ')} })`
  }).join(',\n ')}))`)
        return
      case 'grid':
        out.push(gridTypst(b))
        return
    }
  })

  /** a status chip: the tone's fill, its word in the tone's text colour */
  function chip(t: Tone, word: string): string {
    const c = toneOf(p, t)
    return `box(fill: ${col(c.fill)}, inset: (x: 6pt, y: 2pt), radius: 6pt, text(size: 8pt, weight: "bold", fill: ${col(c.text)}, ${lit(word)}))`
  }
  /** a table-like block (budget, action items, RACI, revisions) */
  function gridTypst(b: GridBlock): string {
    const cols = b.widths.map((w) => `${Math.round(w * 1000) / 1000}fr`).join(', ')
    const al = `(${b.align.map((a) => (a === 'r' ? 'right + top' : a === 'c' ? 'center + top' : 'left + top')).join(', ')},)`
    const cell = (c: { text: string; chip?: Tone; raci?: 'A' | 'R' | 'CI'; strong?: boolean }) => {
      if (c.chip) return chip(c.chip, c.text)
      if (c.raci === 'A') return `box(fill: ${col(onWhite(alpha(p.mark, 0.14)))}, inset: (x: 5pt, y: 1.5pt), radius: 4pt, text(weight: "extrabold", fill: ${ACCENT}, ${lit(c.text)}))`
      if (c.raci === 'R') return `text(weight: "extrabold", ${lit(c.text)})`
      if (c.raci === 'CI') return `text(fill: ${MUTED}, ${lit(c.text)})`
      return c.strong ? `text(weight: "bold", [] + ${lit(c.text)})` : `[] + ${lit(c.text)}`
    }
    const head = b.columns.map((h) => `table.cell(text(size: 9pt, weight: "bold", ${lit(h)}))`).join(', ')
    const body = b.rows.map((r) => r.map(cell).join(', ')).join(',\n  ')
    const total = b.total ? `,\n  ${b.total.map((c) => `table.cell(fill: ${PANEL}, ${cell(c)})`).join(', ')}` : ''
    const n = b.rows.length + 1
    const cap = b.no || b.caption || b.unit ? `block(below: 7pt, sticky: true, grid(columns: (1fr, auto), text(size: 9pt, weight: "bold", [] + ${b.no ? `text(fill: ${ACCENT}, ${lit(`${W.table} ${b.no}.`)})` : '[]'} + ${b.caption ? `" " + ${lit(b.caption)}` : '[]'}), ${b.unit ? `text(size: 8.6pt, fill: ${MUTED}, ${lit(`${W.unit}: ${b.unit}`)})` : '[]'}))` : ''
    return `#block(above: 14pt, below: 14pt, {
 ${cap}
 set text(size: 9.4pt)
 table(columns: (${cols}), inset: (x: 7.5pt, y: 5pt), align: (x, y) => ${al}.at(x),
  fill: (x, y) => if y == 0 { ${PANEL} } else { none },
  stroke: (x, y) => (bottom: 0.75pt + ${LINE}, top: if y == 0 or (${b.total ? 'true' : 'false'} and y == ${n}) { 1.1pt + ${INK} } else { none }),
  table.header(${head}),
  ${body}${total})
 ${b.legend ? `v(4pt)\n text(size: 8pt, fill: ${MUTED}, ${lit(b.legend)})` : ''}
})`
  }

  const source = `#set document(title: ${lit(o.title)}, author: (${lit(c.meta.author)},), date: none)
#set page(paper: "a4", margin: (top: 25mm, bottom: 22mm, x: 22mm), header-ascent: 35%, footer-descent: 35%,
 header: context { if here().page() > 1 { ${header} } },
 footer: context { ${plan.style.cover === 'memo' ? footer : `if here().page() > 1 { ${footer} }`} })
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
