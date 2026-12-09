/// <reference path="./paged.d.ts" />
// D1 보고서 (report), the artifacts design's built-in document template (§3.3, §8, §11 PR 10; decision
// docs/decisions/20261209-artifacts-templates-d1-b1.md). An original design on the brand kit's tokens, always on paper
// (a report is printed): a cover (the logo, the document number, the title over a short bar in the brand colour, the
// date and the author), a table of contents (level 1 and 2 headings), numbered headings (1, 1.1, 1.1.1) with the number
// in the brand colour, paragraphs, bullet lists, tables ("표 n."), charts as figures ("그림 n.", the slides' chart
// drawing as an inline SVG), callouts, a signature row and page breaks; every page after the cover has a running
// header (the logo and the title) and a footer (the kit's footer text, "대외비" when set, the page number). A4.
//
// One plan (`planDoc`) serves every output: the preview (static HTML, the pages as A4 sheets on screen, no script), the
// PDF (the same HTML with Paged.js inline, printed by the server's headless browser: page boxes, the running header and
// footer, page numbers, the contents' page numbers by target-counter) and the Word file (d1-docx.ts). The plan measures
// every heading, table cell and chart label with the engine's fitter (text.ts, keep-all in Hangul) at the page's sizes,
// and estimates the pages; what does not fit is a problem with its exact path, so nothing is saved until it fits.
import type { ChartItem } from '../engine/display'
import { css, esc } from '../engine/html'
import type { BrandTokens, LayoutProblem } from '../engine/template'
import { fitText, marked, perLine, width, type Role } from '../engine/text'
import { LIMITS, type ArtifactTemplate, type ChartValue, type DocumentContent, type PrintOptions, type PrintRenderer } from '../model'
import { drawChart, fmt } from './chart'
import { Deck, WORDS, type Lang } from './kit'
import { chartSvg, fontCssOf, langOfDoc, picSrc, PRINT_WORDS } from './print'
import { alpha, paletteOf, type Palette } from './theme'
import { d1Docx } from './d1-docx'
// the package's exports name no file of dist/, so the bundle is imported by its path in the server's node_modules
import PAGED_JS from '../../../node_modules/pagedjs/dist/paged.polyfill.min.js' with { type: 'text' }

// ── the page in CSS px (96 per inch): A4, margins 25 mm top, 22 mm at the sides and the bottom ──────────────────────
export const PAGE = { w: 794, h: 1123, top: 94, side: 83, bottom: 83 } as const
/** the text column */
export const COL = PAGE.w - PAGE.side * 2
const BODY_H = PAGE.h - PAGE.top - PAGE.bottom
/** a figure's chart is drawn in this box (display list px), then scaled to the column: ticks of 22 px read as 11.5 px */
export const CHART_BOX = { x: 0, y: 0, w: 1200, h: 560 } as const
const CHART_H = Math.round(COL * CHART_BOX.h / CHART_BOX.w)
const CELL_PAD = 10
const NUM_W = 34

/** the type of the page, in CSS px (no step down: a document flows, so a long text takes more lines, never a smaller size) */
export const DR = {
  cover: { size: 34, min: 34, weight: 800, tracking: -0.03, lh: 1.28 },
  h1: { size: 21, min: 21, weight: 800, tracking: -0.02, lh: 1.38 },
  h2: { size: 17, min: 17, weight: 700, tracking: -0.015, lh: 1.42 },
  h3: { size: 15, min: 15, weight: 700, tracking: -0.01, lh: 1.45 },
  body: { size: 14, min: 14, weight: 400, tracking: -0.005, lh: 1.75 },
  cell: { size: 12.5, min: 12.5, weight: 400, tracking: 0, lh: 1.5 },
  cellHead: { size: 12, min: 12, weight: 700, tracking: 0, lh: 1.45 },
  caption: { size: 12, min: 12, weight: 700, tracking: 0, lh: 1.5 },
} satisfies Record<string, Role>
const HEAD: Record<1 | 2 | 3, Role> = { 1: DR.h1, 2: DR.h2, 3: DR.h3 }

export type PlannedBlock =
  | { t: 'heading'; level: 1 | 2 | 3; num: string; id: string; text: string }
  | { t: 'para'; text: string }
  | { t: 'bullets'; items: string[] }
  | { t: 'table'; no: number; caption?: string; columns: string[]; rows: (string | number)[][]; widths: number[]; numeric: boolean[] }
  | { t: 'chart'; no: number; title?: string; value: ChartValue; chart: ChartItem }
  | { t: 'callout'; text: string; tone: 'info' | 'warn' }
  | { t: 'signature'; names: string[] }
  | { t: 'pagebreak' }

export interface DocPlan {
  pal: Palette
  lang: Lang
  issues: LayoutProblem[]
  /** about how many A4 pages it prints on (the cover and the contents included) */
  pages: number
  blocks: PlannedBlock[]
  toc: { level: 1 | 2; num: string; id: string; text: string }[]
}

const isNumeric = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && /^[-+]?[\d,.]+\s*(%|x|×)?$/.test(v.trim()) && /\d/.test(v))
export const cellText = (v: unknown) => (typeof v === 'number' ? fmt(v) : String(v ?? ''))
/** the lines a text takes in a box (paragraphs by "\n"), or null when a word is wider than the box */
const linesOf = (text: string, role: Role, w: number, max = 400) => fitText(text, role, w, max, { balanced: false, notch: false })?.lines.length ?? null

/** Column widths as parts of the column (sum 1): each column's widest one-line text, every column at least 48 px. */
export function columnWidths(columns: readonly string[], rows: readonly (readonly (string | number)[])[]): number[] {
  const nat = columns.map((h, c) => Math.max(
    width(h, DR.cellHead.size, 700, 0),
    ...rows.map((r) => width(cellText(r[c]), DR.cell.size, 400, 0)),
  ) * 1.1 + CELL_PAD * 2)
  const sum = nat.reduce((a, b) => a + b, 0) || 1
  let px = nat.map((n) => Math.max(48, (n / sum) * COL))
  const k = COL / px.reduce((a, b) => a + b, 0)
  px = px.map((v) => v * k)
  return px.map((v) => Math.round((v / COL) * 10000) / 10000)
}

/** The document laid out: numbers, widths, charts and the problems with their paths. Pure. */
export function planDoc(c: DocumentContent, tokens?: BrandTokens): DocPlan {
  // a report is printed: always the paper look, with the kit's colours, face, logo and footer
  // on white (a printer's paper): the kit's off-white paper is for screens; every colour only gains contrast on white
  const kit = paletteOf(tokens ? { ...tokens, theme: 'paper' } : undefined)
  const pal: Palette = { ...kit, paper: '#ffffff' }
  const lang = langOfDoc(c)
  const d = new Deck(pal, lang, 0)
  const blocks: PlannedBlock[] = []
  const toc: DocPlan['toc'] = []
  const n = [0, 0, 0]
  let tables = 0, figures = 0
  // the page estimate: blocks placed down the page; a block that does not fit what is left starts a new page, a tall
  // one (a long paragraph or table) runs on over pages
  let pages = 1, y = 0
  const add = (h: number) => {
    if (y > 0 && y + h > BODY_H) { pages++; y = 0 }
    y += h
    while (y > BODY_H) { pages++; y -= BODY_H }
  }
  if (!fitText(c.meta.title, DR.cover, COL, 3, { notch: false })) d.problem('meta.title', `${[...c.meta.title].length} characters do not fit 3 lines on the cover (about ${perLine(DR.cover, COL) * 3} fit): shorten it`)

  c.blocks.forEach((b, i) => {
    const at = `blocks[${i}]`
    switch (b.t) {
      case 'heading': {
        if (b.level >= 2 && n[0] === 0) d.problem(`${at}.level`, `a level ${b.level} heading needs a level 1 heading before it`)
        else if (b.level === 3 && n[1] === 0) d.problem(`${at}.level`, 'a level 3 heading needs a level 2 heading before it (since the last level 1)')
        n[b.level - 1]!++
        for (let k = b.level; k < 3; k++) n[k] = 0
        const num = n.slice(0, b.level).join('.')
        const id = `h-${i}`
        const lines = linesOf(b.text, HEAD[b.level], COL - NUM_W, 2)
        if (lines === null) d.problem(`${at}.text`, `${[...b.text].length} characters do not fit 2 lines (about ${perLine(HEAD[b.level], COL - NUM_W) * 2} fit): shorten it`)
        add((b.level === 1 ? 30 : b.level === 2 ? 20 : 14) + (lines ?? 2) * HEAD[b.level].size * HEAD[b.level].lh + 8)
        if (b.level <= 2) toc.push({ level: b.level as 1 | 2, num, id, text: b.text })
        blocks.push({ t: 'heading', level: b.level, num, id, text: b.text })
        return
      }
      case 'para': {
        for (const part of b.text.split('\n').filter((s) => s.trim())) add((linesOf(part, DR.body, COL) ?? 4) * DR.body.size * DR.body.lh + 10)
        blocks.push({ t: 'para', text: b.text })
        return
      }
      case 'bullets': {
        for (const it of b.items) add((linesOf(it, DR.body, COL - 22) ?? 2) * DR.body.size * DR.body.lh + 4)
        add(8)
        blocks.push({ t: 'bullets', items: b.items })
        return
      }
      case 'table': {
        const no = ++tables
        const widths = columnWidths(b.columns, b.rows)
        const numeric = b.columns.map((_, k) => b.rows.length > 0 && b.rows.every((r) => isNumeric(r[k])))
        add(28)
        const rowH = (cells: readonly unknown[], head: boolean, pathOf: (k: number) => string) => {
          let h = 0
          cells.forEach((v, k) => {
            const txt = cellText(v)
            if (!txt.trim()) return
            const role = head ? DR.cellHead : DR.cell
            const w = widths[k]! * COL - CELL_PAD * 2
            const lines = linesOf(txt, role, w, head ? 3 : 6)
            if (lines === null) d.problem(pathOf(k), `does not fit its column in ${head ? 3 : 6} lines (about ${perLine(role, w)} characters a line): shorten it, or use fewer columns`)
            h = Math.max(h, (lines ?? 2) * role.size * role.lh)
          })
          return h + 14
        }
        add(rowH(b.columns, true, (k) => `${at}.columns[${k}]`))
        b.rows.forEach((r, ri) => add(rowH(r, false, (k) => `${at}.rows[${ri}][${k}]`)))
        add(16)
        blocks.push({ t: 'table', no, ...(b.caption ? { caption: b.caption } : {}), columns: b.columns, rows: b.rows, widths, numeric })
        return
      }
      case 'chart': {
        const no = ++figures
        const value: ChartValue = { type: b.type, labels: b.labels, series: b.series, ...(b.title ? { title: b.title } : {}) }
        const chart = drawChart(d, value, CHART_BOX, at)
        add(CHART_H + 28 + 16)
        blocks.push({ t: 'chart', no, ...(b.title ? { title: b.title } : {}), value, chart })
        return
      }
      case 'callout': {
        add((linesOf(b.text, DR.body, COL - 40) ?? 3) * DR.body.size * DR.body.lh + 40)
        blocks.push({ t: 'callout', text: b.text, tone: b.tone ?? 'info' })
        return
      }
      case 'signature': {
        const w = Math.min(120, COL / (b.names.length + 1)) - 12
        b.names.forEach((name, k) => { if (linesOf(name, DR.cellHead, w, 1) === null) d.problem(`${at}.names[${k}]`, `does not fit its box on one line (about ${perLine(DR.cellHead, w)} characters): shorten it`) })
        add(116)
        blocks.push({ t: 'signature', names: b.names })
        return
      }
      case 'pagebreak': {
        if (i === c.blocks.length - 1) d.problem(at, 'a page break at the end makes an empty page: remove it')
        else if (c.blocks[i + 1]?.t === 'pagebreak') d.problem(at, 'two page breaks in a row make an empty page: remove one')
        if (y > 0) { pages++; y = 0 }
        blocks.push({ t: 'pagebreak' })
        return
      }
    }
  })
  // the cover and the contents (about 30 px a line)
  const tocPages = toc.length ? Math.max(1, Math.ceil((toc.length * 30 + 60) / BODY_H)) : 0
  const total = 1 + tocPages + pages
  if (total > LIMITS.document.pages) d.problem('blocks', `about ${total} A4 pages; a report holds at most ${LIMITS.document.pages}: make it shorter, or split it into two reports`)
  return { pal, lang, issues: d.issues, pages: total, blocks, toc }
}

// ── HTML ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** a text with *stars* as the accent, escaped */
function runs(raw: string): string {
  const { text, accent } = marked(raw)
  let out = '', cur: boolean | null = null, buf = ''
  const flush = () => { if (buf) out += cur ? `<b class="acc">${esc(buf)}</b>` : esc(buf); buf = '' }
  ;[...text].forEach((ch, i) => { const a = accent[i] ?? false; if (a !== cur) { flush(); cur = a } buf += ch })
  flush()
  return out
}
const paras = (text: string) => text.split('\n').filter((s) => s.trim()).map((s) => `<p>${runs(s)}</p>`).join('')

function style(p: Palette, paged: boolean): string {
  const warn = p.status['at-risk']
  const v = `:root{--paper:${css(p.paper)};--ink:${css(p.ink)};--muted:${css(p.muted)};--line:${css(p.line)};--panel:${css(p.panel)};--accent:${css(p.accent)};--mark:${css(p.mark)};--soft:${css(alpha(p.mark, 0.07))};--warn:${css(warn.dot)};--warn-soft:${css(warn.fill)};--seal:${css(p.status.late.text)};--font:${fontCssOf(p.font)}}`
  const base = `*{box-sizing:border-box}
html{background:${paged ? 'var(--paper)' : '#e7e6e2'}}
body{margin:0;font-family:var(--font);color:var(--ink);font-size:14px;line-height:1.75;-webkit-font-smoothing:antialiased;font-synthesis:none;word-break:keep-all;overflow-wrap:anywhere;line-break:strict}
.sheet{position:relative;width:${PAGE.w}px;min-height:${PAGE.h}px;margin:24px auto;padding:${PAGE.top}px ${PAGE.side}px ${PAGE.bottom}px;background:var(--paper);box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08)}
.cover{display:flex;flex-direction:column}
.cover .top{display:flex;align-items:center;justify-content:space-between;min-height:40px}
.cover .logo{height:36px;width:auto;max-width:220px;object-fit:contain;display:block}
.cover .no{font-size:12px;color:var(--muted);letter-spacing:.02em;font-variant-numeric:tabular-nums}
.cover .mid{margin-top:200px}
.cover .bar{width:64px;height:6px;background:var(--mark);border-radius:3px;margin-bottom:28px}
.cover h1{font-size:${DR.cover.size}px;line-height:${DR.cover.lh};font-weight:800;letter-spacing:-.03em;margin:0}
.cover dl{margin:auto 0 0;display:grid;grid-template-columns:max-content 1fr;gap:6px 24px;font-size:13px;padding-top:20px;border-top:1px solid var(--line)}
.cover dt{color:var(--muted)}.cover dd{margin:0;font-weight:700}
.cover .conf{margin-top:18px;font-size:12px;font-weight:800;color:var(--seal);letter-spacing:.08em}
.toc h2{font-size:20px;font-weight:800;letter-spacing:-.02em;margin:0 0 20px;padding-bottom:12px;border-bottom:2px solid var(--ink)}
.toc ol{list-style:none;margin:0;padding:0}
.toc li{display:flex;align-items:baseline;gap:10px;padding:7px 0;border-bottom:1px solid var(--line)}
.toc li.l2{padding-left:${NUM_W}px;font-size:13px;color:var(--muted)}
.toc .n{min-width:${NUM_W - 10}px;color:var(--accent);font-weight:700;font-variant-numeric:tabular-nums}
.toc a{color:inherit;text-decoration:none;flex:1;display:flex;gap:8px}
.toc a::after{content:"";flex:1}
.rh{display:flex;align-items:center;justify-content:space-between;gap:16px;font-size:10.5px;color:var(--muted);padding-bottom:10px;border-bottom:1px solid var(--line);margin:-40px 0 28px}
.rh img{height:20px;width:auto;max-width:140px;object-fit:contain;display:block}
.rh span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rf{display:flex;justify-content:space-between;gap:16px;font-size:10.5px;color:var(--muted);border-top:1px solid var(--line);padding-top:10px;margin-top:40px}
.rf .c{color:var(--seal);font-weight:800;letter-spacing:.06em;margin-left:12px}
h2.h{display:flex;gap:10px;align-items:baseline;margin:0;letter-spacing:-.02em;break-after:avoid}
h2.h .n{min-width:${NUM_W - 10}px;color:var(--accent);font-variant-numeric:tabular-nums}
h2.l1{font-size:${DR.h1.size}px;line-height:${DR.h1.lh};font-weight:800;margin:30px 0 10px;padding-bottom:8px;border-bottom:1px solid var(--line)}
h2.l2{font-size:${DR.h2.size}px;line-height:${DR.h2.lh};font-weight:700;margin:22px 0 8px}
h2.l3{font-size:${DR.h3.size}px;line-height:${DR.h3.lh};font-weight:700;margin:16px 0 6px}
main>h2.l1:first-child,main>.rh+h2.l1{margin-top:0}
p{margin:0 0 10px}
ul{margin:0 0 12px;padding-left:22px}li{margin:0 0 4px}li::marker{color:var(--mark)}
.acc{color:var(--accent);font-weight:700}
figure{margin:18px 0 20px;break-inside:avoid}
figcaption{font-size:${DR.caption.size}px;font-weight:700;color:var(--ink);margin:0 0 8px}
figcaption .k{color:var(--accent);margin-right:6px}
figure.fig figcaption{margin:10px 0 0}
svg.chart{display:block;width:100%;height:auto;overflow:visible}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:${DR.cell.size}px;line-height:${DR.cell.lh}}
thead{display:table-header-group}tr{break-inside:avoid}
th{background:var(--panel);font-size:${DR.cellHead.size}px;font-weight:700;text-align:left;border-top:1.5px solid var(--ink)}
td,th{padding:7px ${CELL_PAD}px;border-bottom:1px solid var(--line);vertical-align:top}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.callout{margin:16px 0;padding:14px 18px;background:var(--soft);border-left:3px solid var(--mark);border-radius:0 10px 10px 0;break-inside:avoid}
.callout.warn{background:var(--warn-soft);border-left-color:var(--warn)}
.callout p:last-child{margin:0}
.sign{display:flex;justify-content:flex-end;margin:28px 0 12px;break-inside:avoid}
.sign table{width:auto;table-layout:auto}
.sign th{border-top:1px solid var(--line);border-left:1px solid var(--line);text-align:center;min-width:92px;font-size:11.5px}
.sign th:first-child{min-width:0;background:var(--paper);color:var(--muted);writing-mode:vertical-rl;letter-spacing:.3em;padding:8px 6px}
.sign td{height:64px;border-left:1px solid var(--line);border-right:1px solid var(--line)}
.pb{break-after:page}
`
  const screen = `.pb{height:0;border-top:1px dashed var(--line);margin:28px -24px}
@media (max-width:${PAGE.w + 20}px){html{background:var(--paper)}.sheet{width:auto;min-height:0;margin:0;padding:28px 20px;box-shadow:none;border-bottom:8px solid #e7e6e2}.cover .mid{margin-top:72px}.cover dl{margin-top:48px}.rh{margin-top:0}}
`
  // print: Paged.js makes the pages from the @page rules; the running header and footer are elements it copies into the
  // page's margin boxes, the contents' page numbers come from target-counter
  const ink = css(p.muted), rule = css(p.line)
  const print = `@page{size:A4;margin:${PAGE.top}px ${PAGE.side}px ${PAGE.bottom}px;
@top-left{content:element(rhl);vertical-align:bottom;padding-bottom:10px;border-bottom:1px solid ${rule}}
@top-right{content:string(doctitle);vertical-align:bottom;padding-bottom:10px;border-bottom:1px solid ${rule};font-size:10.5px;color:${ink}}
@bottom-left{content:element(rf);vertical-align:top;padding-top:10px;border-top:1px solid ${rule}}
@bottom-right{content:counter(page);vertical-align:top;padding-top:10px;border-top:1px solid ${rule};font-size:10.5px;font-weight:700;color:${ink};font-variant-numeric:tabular-nums}}
@page:first{@top-left{content:none;border:0}@top-right{content:none;border:0}@bottom-left{content:none;border:0}@bottom-right{content:none;border:0}}
.sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none;background:none}
.cover{height:${BODY_H - 4}px;break-after:page}
.toc{break-after:page}
.run{display:block}
.rhl{position:running(rhl)}.rhl img{height:20px;width:auto;max-width:140px;display:block}
.dt{string-set:doctitle content(text);display:none}
.rf{position:running(rf);border:0;margin:0;padding:0}
.rh{display:none}
.toc a::after{content:target-counter(attr(href),page);flex:none;margin-left:auto;font-variant-numeric:tabular-nums;color:var(--muted)}
`
  return v + base + (paged ? print : screen)
}

function blockHtml(b: PlannedBlock, k: number, lang: Lang): string {
  const W = PRINT_WORDS[lang]
  switch (b.t) {
    case 'heading': return `<h2 class="h l${b.level}" id="${esc(b.id)}"><span class="n">${esc(b.num)}</span><span>${runs(b.text)}</span></h2>`
    case 'para': return paras(b.text)
    case 'bullets': return `<ul>${b.items.map((it) => `<li>${runs(it)}</li>`).join('')}</ul>`
    case 'table': {
      const cols = b.widths.map((w) => `<col style="width:${Math.round(w * 10000) / 100}%">`).join('')
      const head = b.columns.map((c, i) => `<th${b.numeric[i] ? ' class="n"' : ''}>${esc(c)}</th>`).join('')
      const body = b.rows.map((r) => `<tr>${r.map((v, i) => `<td${b.numeric[i] ? ' class="n"' : ''}>${esc(cellText(v))}</td>`).join('')}</tr>`).join('')
      return `<figure class="tbl"><figcaption><span class="k">${esc(`${W.table} ${b.no}.`)}</span>${b.caption ? esc(b.caption) : ''}</figcaption><table><colgroup>${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></figure>`
    }
    case 'chart': {
      const label = `${W.figure} ${b.no}${b.title ? `. ${b.title}` : ''}`
      return `<figure class="fig">${chartSvg(b.chart.draw, CHART_BOX, `f${k}`, label)}<figcaption><span class="k">${esc(`${W.figure} ${b.no}.`)}</span>${b.title ? esc(b.title) : ''}</figcaption></figure>`
    }
    case 'callout': return `<aside class="callout${b.tone === 'warn' ? ' warn' : ''}">${paras(b.text)}</aside>`
    case 'signature': return `<div class="sign"><table><tr><th rowspan="2">${esc(W.approval)}</th>${b.names.map((n) => `<th>${esc(n)}</th>`).join('')}</tr><tr>${b.names.map(() => '<td></td>').join('')}</tr></table></div>`
    case 'pagebreak': return '<div class="pb"></div>'
  }
}

/** The document as one page of HTML: the preview (`paged` false: A4 sheets on screen, no script) or the page the
 * server's browser prints (`paged`: Paged.js inline; scripts must be on for it, and only for this page). */
export function docHtml(c: DocumentContent, o: PrintOptions, paged: boolean): string {
  const plan = planDoc(c, o.tokens)
  const p = plan.pal
  const W = PRINT_WORDS[plan.lang], K = WORDS[plan.lang]
  const logo = p.logo ? picSrc(p.logo.src, o.read) : null
  const logoImg = (cls = '') => (logo ? `<img${cls ? ` class="${cls}"` : ''} src="${esc(logo)}" alt="">` : '')
  const meta = [[W.date, c.meta.date], [W.author, c.meta.author]] as const
  const cover = `<section class="sheet cover"><div class="top">${logoImg('logo') || '<span></span>'}${c.meta.docNo ? `<span class="no">${esc(`${W.docNo} ${c.meta.docNo}`)}</span>` : ''}</div>`
    + `<div class="mid"><div class="bar"></div><h1>${runs(c.meta.title)}</h1></div>`
    + `<dl>${meta.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${p.footer.confidential ? `<div class="conf">${esc(K.confidential)}</div>` : ''}</section>`
  const foot = `<div class="rf"><span>${esc(p.footer.text)}</span>${p.footer.confidential ? `<span class="c">${esc(K.confidential)}</span>` : ''}</div>`
  // print: the running elements before the first page that shows them (the contents)
  const running = paged ? `<div class="run"><div class="rhl">${logoImg()}</div><div class="dt">${esc(o.title)}</div>${foot}</div>` : ''
  const toc = plan.toc.length ? `<nav class="sheet toc" aria-label="${esc(W.contents)}"><h2>${esc(W.contents)}</h2><ol>${plan.toc.map((t) => `<li class="l${t.level}"><span class="n">${esc(t.num)}</span><a href="#${esc(t.id)}">${esc(marked(t.text).text)}</a></li>`).join('')}</ol></nav>` : ''
  const head = paged ? '' : `<div class="rh">${logoImg() || '<span></span>'}<span>${esc(o.title)}</span></div>`
  const body = `<main class="sheet body">${head}${plan.blocks.map((b, k) => blockHtml(b, k, plan.lang)).join('')}${paged ? '' : (p.footer.text || p.footer.confidential ? foot : '')}</main>`
  const script = paged
    ? `<script>window.PagedConfig={auto:true,after:function(){document.documentElement.setAttribute("data-paged","done")}}</script><script>${PAGED_JS.replace(/<\/(script)/gi, '<\\/$1')}</script>`
    : ''
  const fontLink = o.fontCss ? `<link rel="stylesheet" href="${esc(o.fontCss)}">` : ''
  return `<!doctype html><html lang="${esc(o.lang)}"${paged ? ' class="paged"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title>${fontLink}<style>${style(p, paged)}</style>${script}</head>`
    + `<body><article class="doc">${cover}${running}${toc}${body}</article></body></html>`
}

export const D1_PRINT: PrintRenderer<DocumentContent> = {
  html: (c, o) => docHtml(c, o, false),
  printHtml: (c, o) => docHtml(c, o, true),
  problems: (c, o) => planDoc(c, o?.tokens).issues,
  docx: (c, o) => d1Docx(planDoc(c, o.tokens), c, o),
}

export const D1: ArtifactTemplate = {
  id: 'D1', version: 1, kind: 'document',
  name: { ko: '보고서', en: 'Report', ja: '報告書', zh: '报告', es: 'Informe', id: 'Laporan' },
  use: 'a report on A4 pages: a cover from meta (title ≤ 3 lines, date, author, docNo), a table of contents made from the level 1 and 2 headings, numbered headings (start with level 1; level 2 under a 1, level 3 under a 2), paragraphs, bullet lists, tables (caption = "표 n." title), charts (title = "그림 n." caption), callouts (tone info or warn), a signature row of approvers and page breaks; at most 40 pages. Put *stars* around a key phrase to set it in the brand colour.',
  layouts: {},
  print: D1_PRINT as unknown as PrintRenderer,
}
