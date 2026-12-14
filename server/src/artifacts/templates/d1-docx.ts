// D1 보고서 as a Word file (artifacts PR 10; docs/design/artifacts.md §8 "DOCX"): written with `docx` (dolanmiu, MIT)
// from the same plan as the preview and the PDF (d1.ts planDoc), so the numbers, figure and table numbers and column
// widths are the same. Real Word structure, so the file stays editable: Heading 1–3 styles (the numbers in the text),
// a table of contents field filled from them (Word updates its page numbers), tables with a repeated header row, native
// charts with their own workbook (tools/office-chart.ts, the same writer as make_file's: Edit Data opens the numbers),
// callouts as shaded paragraphs, a signature table, page breaks; the cover on a first page of its own with no header,
// and on every other page a header with the logo and the title and a footer with the kit's footer text, "대외비" and the
// page number. Fonts are named (the kit's face, Malgun Gothic for East Asian text when the face is not installed is
// Word's own substitution), never embedded. The logo goes in only when its bytes are a PNG, JPEG or GIF (extOf); a WebP
// or anything else is left out. The file's dates are the version's (`created`; absent: a fixed date), so the same
// version gives the same entries. A chart's place is a marker paragraph with a random nonce, made per file, which content
// cannot know: text equal to an old marker stays text (make_file's rule, tools/office-chart.ts).
import crypto from 'node:crypto'
import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, LevelFormat, Packer, PageBreak, PageNumber,
  Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableOfContents, TableRow, TabStopType, TextRun, WidthType,
  type IRunOptions, type ParagraphChild,
} from 'docx'
import { BRAND_FONT_FACES } from '@mycel/shared/brand-tokens'
import { readZip, writeZip } from '../../files/zip-write'
import { insertDocxCharts, type DocChart } from '../../tools/office-chart'
import { donutColorOf } from './chart'
import { extOf } from '../engine/pptx'
import { marked } from '../engine/text'
import type { DocumentContent, PrintOptions } from '../model'
import { WORDS } from './kit'
import { PRINT_WORDS } from './print'
import { alpha } from './theme'
import { COL, FACT_W, PAGE, WHEN_W, cellText, toneOf, type DocPlan, type GridBlock, type GridCell, type Tone } from './d1'

const hex = (c: string) => c.replace('#', '').slice(0, 6).toUpperCase()
/** CSS px → twentieths of a point (1 px = 0.75 pt) */
const tw = (px: number) => Math.round(px * 15)
/** CSS px → half-points */
const hp = (px: number) => Math.round(px * 1.5)
/** CSS px → EMU-free image px of docx (it takes px at 96 dpi) */

/** "#rrggbb" mixed with white for a Word fill (Word has no alpha) */
function onWhite(rgba: string): string {
  const a = rgba.length === 9 ? Number.parseInt(rgba.slice(7), 16) / 255 : 1
  const n = Number.parseInt(rgba.slice(1, 7), 16)
  const ch = (s: number) => Math.round(((n >> s) & 255) * a + 255 * (1 - a)).toString(16).padStart(2, '0')
  return (ch(16) + ch(8) + ch(0)).toUpperCase()
}

/** an ISO date as the file's properties keep it (seconds, Z); anything else: the fixed date */
export function docxDate(created: string | undefined): string {
  const t = created ? Date.parse(created) : Number.NaN
  return Number.isFinite(t) ? new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z') : '2026-01-01T00:00:00Z'
}

export async function d1Docx(plan: DocPlan, c: DocumentContent, o: Pick<PrintOptions, 'tokens' | 'lang' | 'title' | 'read'> & { created?: string }): Promise<Uint8Array> {
  const nonce = crypto.randomBytes(12).toString('hex')
  const MARKER = (k: number) => `MYCELDOCCHART${nonce}N${k}`
  const p = plan.pal
  const W = PRINT_WORDS[plan.lang], K = WORDS[plan.lang]
  const face = BRAND_FONT_FACES[p.font]?.office ?? 'Pretendard'
  // Hangul in Malgun Gothic, the Korean face every Windows and Office for Mac has: a reader without Pretendard would
  // otherwise get a Latin-only substitute and no Korean at all. The other faces (Noto Serif KR …) cover Hangul themselves.
  const eastAsia = face === 'Pretendard' ? MALGUN : face
  const font = { ascii: face, hAnsi: face, eastAsia, cs: face, hint: 'eastAsia' as const }
  const ink = hex(p.ink), muted = hex(p.muted), accent = hex(p.accent), line = hex(p.line), mark = hex(p.mark)
  const run = (text: string, extra: IRunOptions = {}) => new TextRun({ text, ...extra })
  /** a text with *stars* as runs (the accent bold in the brand colour) */
  const runs = (raw: string, extra: IRunOptions = {}, accentColor = accent): TextRun[] => {
    const { text, accent: m } = marked(raw)
    const out: TextRun[] = []
    let buf = '', cur: boolean | null = null
    const flush = () => { if (buf) out.push(run(buf, cur ? { ...extra, bold: true, color: accentColor } : extra)); buf = '' }
    ;[...text].forEach((ch, i) => { const a = m[i] ?? false; if (a !== cur) { flush(); cur = a } buf += ch })
    flush()
    return out
  }

  // the logo, only when its bytes say it is a picture Word takes
  const logoBytes = p.logo && o.read ? o.read(p.logo.src) : null
  const logoExt = logoBytes ? extOf(logoBytes) : null
  const logo = (h: number): ParagraphChild[] => {
    if (!p.logo || !logoBytes || !(logoExt === 'png' || logoExt === 'jpeg' || logoExt === 'gif')) return []
    const k = h / p.logo.info.height
    return [new ImageRun({ type: logoExt === 'jpeg' ? 'jpg' : logoExt, data: logoBytes, transformation: { width: Math.round(p.logo.info.width * k), height: h }, altText: { name: 'logo', description: '', title: '' } })]
  }

  const thin = { style: BorderStyle.SINGLE, size: 4, color: line }
  const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  const charts = new Map<string, DocChart>()
  const body: (Paragraph | Table | TableOfContents)[] = []

  const conf = () => new Paragraph({ spacing: { before: tw(18) }, children: [run(K.confidential, { bold: true, color: hex(p.status.late.text), size: hp(12) })] })
  const style = plan.style.cover
  /** a two-column table of labels and values (a facts block, the SOP's document control) */
  const factsTable = (rows: readonly (readonly [string, string])[]) => new Table({
    layout: TableLayoutType.FIXED,
    width: { size: tw(COL), type: WidthType.DXA },
    columnWidths: [tw(FACT_W), tw(COL - FACT_W)],
    rows: rows.map(([k, v], i) => new TableRow({ cantSplit: true, children: [
      new TableCell({ width: { size: tw(FACT_W), type: WidthType.DXA }, margins: { top: tw(5), bottom: tw(5), left: tw(10), right: tw(10) }, shading: { type: ShadingType.CLEAR, fill: hex(p.panel), color: 'auto' }, borders: { top: i === 0 ? { style: BorderStyle.SINGLE, size: 12, color: ink } : thin, bottom: thin, left: none, right: none }, children: [new Paragraph({ spacing: { after: 0, line: 300 }, children: [run(k, { size: hp(12), bold: true, color: muted })] })] }),
      new TableCell({ width: { size: tw(COL - FACT_W), type: WidthType.DXA }, margins: { top: tw(5), bottom: tw(5), left: tw(10), right: tw(10) }, borders: { top: i === 0 ? { style: BorderStyle.SINGLE, size: 12, color: ink } : thin, bottom: thin, left: none, right: none }, children: [new Paragraph({ spacing: { after: 0, line: 300 }, children: [run(v, { size: hp(12.5), bold: true })] })] }),
    ] })),
  })
  if (style === 'report') {
    // the cover: logo and document number, the bar and the title low on the page, date and author, the mark
    body.push(new Paragraph({ children: [...logo(36), ...(c.meta.docNo ? [run(`\t${W.docNo} ${c.meta.docNo}`, { size: hp(12), color: muted })] : [])], tabStops: [{ type: TabStopType.RIGHT, position: tw(COL) }] }))
    body.push(new Paragraph({ spacing: { before: tw(220) }, border: { top: { style: BorderStyle.SINGLE, size: 36, color: mark, space: 18 } }, indent: { right: tw(COL - 64) }, children: [] }))
    body.push(new Paragraph({ spacing: { after: tw(40) }, children: runs(c.meta.title, { size: hp(34), bold: true, color: ink }) }))
    body.push(new Paragraph({ spacing: { before: tw(360) }, border: { top: thin }, children: [] }))
    for (const [k, v] of [[W.date, c.meta.date], [W.author, c.meta.author]] as const) body.push(new Paragraph({ tabStops: [{ type: TabStopType.LEFT, position: tw(110) }], children: [run(k, { color: muted, size: hp(13) }), run(`\t${v}`, { bold: true, size: hp(13) })] }))
    if (p.footer.confidential) body.push(conf())
  } else if (style === 'proposal') {
    // a band in the cover colour (one shaded cell), the kind and the title in it; date, author and logo under it
    const on = hex(p.onCover), onm = hex(p.onCoverMuted)
    body.push(new Table({
      layout: TableLayoutType.FIXED, width: { size: tw(COL), type: WidthType.DXA }, columnWidths: [tw(COL)],
      rows: [new TableRow({ height: { value: tw(360), rule: 'atLeast' }, children: [new TableCell({
        width: { size: tw(COL), type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, fill: hex(p.cover), color: 'auto' },
        margins: { top: tw(36), bottom: tw(36), left: tw(36), right: tw(36) }, borders: { top: none, bottom: none, left: none, right: none },
        children: [
          new Paragraph({ tabStops: [{ type: TabStopType.RIGHT, position: tw(COL - 72) }], spacing: { after: tw(150) }, children: [run(W.proposal.toUpperCase(), { bold: true, size: hp(12), color: onm, characterSpacing: 40 }), ...(c.meta.docNo ? [run(`\t${W.docNo} ${c.meta.docNo}`, { size: hp(12), color: onm })] : [])] }),
          new Paragraph({ spacing: { before: tw(120) }, border: { top: { style: BorderStyle.SINGLE, size: 36, color: on, space: 18 } }, indent: { right: tw(COL - 72 - 64) }, children: [] }),
          new Paragraph({ spacing: { after: 0 }, children: runs(c.meta.title, { size: hp(34), bold: true, color: on }, on) }),
        ],
      })] })],
    }))
    body.push(new Paragraph({ spacing: { before: tw(240) }, children: [] }))
    ;([[W.proposalDate, c.meta.date], [W.proposer, c.meta.author]] as const).forEach(([k, v], i) => body.push(new Paragraph({ tabStops: [{ type: TabStopType.LEFT, position: tw(110) }, { type: TabStopType.RIGHT, position: tw(COL) }], children: [run(k, { color: muted, size: hp(13) }), run(`\t${v}`, { bold: true, size: hp(13) }), ...(i === 1 ? [run('\t'), ...logo(30)] : [])] })))
    if (p.footer.confidential) body.push(conf())
  } else if (style === 'sop') {
    const rev = c.blocks.find((b) => b.t === 'revisions')
    const version = rev && rev.t === 'revisions' ? rev.items.at(-1)!.version : ''
    const rows: [string, string][] = [...(c.meta.docNo ? [[W.docNo, c.meta.docNo] as [string, string]] : []), ...(version ? [[W.current, version] as [string, string]] : []), [W.effective, c.meta.date], [W.author, c.meta.author]]
    body.push(new Paragraph({ children: [...logo(36), run(`\t${W.sop.toUpperCase()}`, { size: hp(12), bold: true, color: accent, characterSpacing: 30 })], tabStops: [{ type: TabStopType.RIGHT, position: tw(COL) }] }))
    body.push(new Paragraph({ spacing: { before: tw(160) }, border: { top: { style: BorderStyle.SINGLE, size: 36, color: mark, space: 18 } }, indent: { right: tw(COL - 64) }, children: [] }))
    body.push(new Paragraph({ spacing: { after: tw(300) }, children: runs(c.meta.title, { size: hp(34), bold: true, color: ink }) }))
    body.push(factsTable(rows))
    if (p.footer.confidential) body.push(conf())
  } else {
    // a memo: the kind, the title and who wrote it over a rule, then the body on the same page
    body.push(new Paragraph({ tabStops: [{ type: TabStopType.RIGHT, position: tw(COL) }], spacing: { after: tw(4) }, children: [run(W.minutes.toUpperCase(), { bold: true, size: hp(12), color: accent, characterSpacing: 30 }), run('\t'), ...logo(26)] }))
    body.push(new Paragraph({ spacing: { after: tw(6) }, children: runs(c.meta.title, { size: hp(26), bold: true, color: ink }) }))
    body.push(new Paragraph({ spacing: { after: tw(18) }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: ink, space: 10 } }, children: [
      run(`${W.date} ${c.meta.date}`, { size: hp(12), color: muted }), run(`    ${W.author} ${c.meta.author}`, { size: hp(12), color: muted }),
      ...(c.meta.docNo ? [run(`    ${W.docNo} ${c.meta.docNo}`, { size: hp(12), color: muted })] : []),
      ...(p.footer.confidential ? [run(`    ${K.confidential}`, { size: hp(12), bold: true, color: hex(p.status.late.text) })] : []),
    ] }))
  }

  // the contents, on a page of its own
  if (plan.toc.length) {
    // a new page by the paragraph's own property (a page break in a paragraph of its own left an empty page in LibreOffice)
    body.push(new Paragraph({ pageBreakBefore: true, spacing: { after: tw(16) }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: ink, space: 6 } }, children: [run(W.contents, { size: hp(20), bold: true })] }))
    body.push(new TableOfContents(W.contents, { hyperlink: true, headingStyleRange: '1-2' }))
  }
  if (style !== 'memo') body.push(new Paragraph({ pageBreakBefore: true, spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' }, children: [] }))

  /** a status chip's cell look */
  const chipCell = (t: Tone) => { const c2 = toneOf(p, t); return { fill: hex(c2.fill), text: hex(c2.text) } }
  /** a table-like block (budget, action items, RACI, revisions) as a Word table */
  const gridDocx = (b: GridBlock) => {
    if (b.no || b.caption || b.unit) body.push(new Paragraph({ keepNext: true, tabStops: [{ type: TabStopType.RIGHT, position: tw(COL) }], spacing: { before: tw(12), after: tw(8) }, children: [...(b.no ? [run(`${W.table} ${b.no}.`, { bold: true, color: accent, size: hp(12) })] : []), ...(b.caption ? [run(`${b.no ? ' ' : ''}${b.caption}`, { bold: true, size: hp(12) })] : []), ...(b.unit ? [run(`\t${W.unit}: ${b.unit}`, { size: hp(11.5), color: muted })] : [])] }))
    const widths = b.widths.map((w) => tw(w * COL))
    const align = (k: number) => (b.align[k] === 'r' ? AlignmentType.RIGHT : b.align[k] === 'c' ? AlignmentType.CENTER : AlignmentType.LEFT)
    const cell = (c2: GridCell, k: number, o2: { head?: boolean; total?: boolean } = {}) => {
      const chipC = c2.chip ? chipCell(c2.chip) : null
      const fill = o2.head || o2.total ? hex(p.panel) : chipC ? chipC.fill : c2.raci === 'A' ? onWhite(alpha(p.mark, 0.14)) : null
      const color = chipC ? chipC.text : c2.raci === 'A' ? accent : c2.raci === 'CI' ? muted : undefined
      const bold = !!(o2.head || o2.total || c2.strong || c2.chip || c2.raci === 'A' || c2.raci === 'R')
      return new TableCell({
        width: { size: widths[k]!, type: WidthType.DXA },
        margins: { top: tw(5), bottom: tw(5), left: tw(10), right: tw(10) },
        ...(fill ? { shading: { type: ShadingType.CLEAR, fill, color: 'auto' } } : {}),
        borders: { top: o2.head || o2.total ? { style: BorderStyle.SINGLE, size: 12, color: ink } : thin, bottom: thin, left: none, right: none },
        children: [new Paragraph({ spacing: { after: 0, line: 300 }, alignment: chipC ? AlignmentType.CENTER : align(k), children: [run(c2.text, { size: hp(o2.head ? 12 : 12.5), bold, ...(color ? { color } : {}) })] })],
      })
    }
    body.push(new Table({
      layout: TableLayoutType.FIXED,
      width: { size: tw(COL), type: WidthType.DXA },
      columnWidths: widths,
      rows: [
        new TableRow({ tableHeader: true, cantSplit: true, children: b.columns.map((h, k) => cell({ text: h }, k, { head: true })) }),
        ...b.rows.map((r) => new TableRow({ cantSplit: true, children: r.map((c2, k) => cell(c2, k)) })),
        ...(b.total ? [new TableRow({ cantSplit: true, children: b.total.map((c2, k) => cell(c2, k, { total: true })) })] : []),
      ],
    }))
    body.push(new Paragraph({ spacing: { after: tw(8) }, children: b.legend ? [run(b.legend, { size: hp(11), color: muted })] : [] }))
  }

  let chartNo = 0
  for (const b of plan.blocks) {
    switch (b.t) {
      case 'heading': {
        const level = b.level === 1 ? HeadingLevel.HEADING_1 : b.level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3
        body.push(new Paragraph({ heading: level, children: [run(`${b.num}  `, { color: accent }), ...runs(b.text)] }))
        break
      }
      case 'para':
        for (const part of b.text.split('\n').filter((s) => s.trim())) body.push(new Paragraph({ children: runs(part) }))
        break
      case 'bullets':
        for (const it of b.items) body.push(new Paragraph({ numbering: { reference: 'dot', level: 0 }, spacing: { after: tw(4) }, children: runs(it) }))
        body.push(new Paragraph({ spacing: { after: 0 }, children: [] }))
        break
      case 'table': {
        body.push(new Paragraph({ keepNext: true, spacing: { before: tw(12), after: tw(8) }, children: [run(`${W.table} ${b.no}.`, { bold: true, color: accent, size: hp(12) }), ...(b.caption ? [run(` ${b.caption}`, { bold: true, size: hp(12) })] : [])] }))
        const widths = b.widths.map((w) => tw(w * COL))
        const cell = (text: string, k: number, head: boolean) => new TableCell({
          width: { size: widths[k]!, type: WidthType.DXA },
          margins: { top: tw(5), bottom: tw(5), left: tw(10), right: tw(10) },
          ...(head ? { shading: { type: ShadingType.CLEAR, fill: hex(p.panel), color: 'auto' } } : {}),
          borders: { top: head ? { style: BorderStyle.SINGLE, size: 12, color: ink } : thin, bottom: thin, left: none, right: none },
          children: [new Paragraph({ spacing: { after: 0, line: 300 }, alignment: b.numeric[k] ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [run(text, { size: hp(head ? 12 : 12.5), bold: head })] })],
        })
        body.push(new Table({
          layout: TableLayoutType.FIXED,
          width: { size: tw(COL), type: WidthType.DXA },
          columnWidths: widths,
          rows: [
            new TableRow({ tableHeader: true, cantSplit: true, children: b.columns.map((h, k) => cell(h, k, true)) }),
            ...b.rows.map((r) => new TableRow({ cantSplit: true, children: r.map((v, k) => cell(cellText(v), k, false)) })),
          ],
        }))
        body.push(new Paragraph({ spacing: { after: tw(8) }, children: [] }))
        break
      }
      case 'chart': {
        const k = ++chartNo
        const v = b.value
        // the Word chart writer has column, bar, line and pie; a stacked bar is written as columns side by side
        const type: DocChart['type'] = v.type === 'line' ? 'line' : v.type === 'donut' ? 'pie' : 'column'
        // the brand kit's colours, as the preview, the PDF and PowerPoint draw them (templates/chart.ts): a series in
        // p.series, a donut's slices in donutColorOf
        const colors = type === 'pie' ? { points: v.labels.map((_, i) => hex(donutColorOf(p, i))) } : { series: v.series.map((_, i) => hex(p.series[i % p.series.length]!)) }
        charts.set(MARKER(k), { type, ...(v.title ? { title: v.title } : {}), categories: v.labels, series: v.series.map((s) => ({ name: s.name, values: s.values })), colors })
        body.push(new Paragraph({ children: [run(MARKER(k))] }))
        body.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: tw(12) }, children: [run(`${W.figure} ${b.no}.`, { bold: true, color: accent, size: hp(12) }), ...(b.title ? [run(` ${b.title}`, { bold: true, size: hp(12) })] : [])] }))
        break
      }
      case 'callout': {
        const tone = b.tone === 'warn' ? p.status['at-risk'] : null
        const fill = tone ? hex(tone.fill) : onWhite(alpha(p.mark, 0.07))
        const bar = tone ? hex(tone.dot) : mark
        const parts = b.text.split('\n').filter((s) => s.trim())
        parts.forEach((part, i) => body.push(new Paragraph({
          shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
          border: { left: { style: BorderStyle.SINGLE, size: 24, color: bar, space: 8 } },
          indent: { left: tw(14), right: tw(14) },
          spacing: { before: i === 0 ? tw(10) : 0, after: i === parts.length - 1 ? tw(14) : 0 },
          children: runs(part),
        })))
        break
      }
      case 'signature': {
        const w = tw(96)
        const sc = (children: Paragraph[], o2: { head?: boolean; rowSpan?: number } = {}) => new TableCell({
          width: { size: o2.rowSpan ? tw(30) : w, type: WidthType.DXA }, ...(o2.rowSpan ? { rowSpan: o2.rowSpan } : {}),
          borders: { top: thin, bottom: thin, left: thin, right: thin },
          margins: { top: tw(4), bottom: tw(4), left: tw(4), right: tw(4) },
          ...(o2.head ? { shading: { type: ShadingType.CLEAR, fill: hex(p.panel), color: 'auto' } } : {}),
          children,
        })
        body.push(new Table({
          alignment: AlignmentType.RIGHT,
          layout: TableLayoutType.FIXED,
          columnWidths: [tw(30), ...b.names.map(() => w)],
          rows: [
            new TableRow({ children: [sc([new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [run(W.approval, { size: hp(11), color: muted })] })], { rowSpan: 2 }), ...b.names.map((n) => sc([new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [run(n, { size: hp(11.5), bold: true })] })], { head: true }))] }),
            new TableRow({ height: { value: tw(64), rule: 'atLeast' }, children: b.names.map(() => sc([new Paragraph({ children: [] })])) }),
          ],
        }))
        body.push(new Paragraph({ children: [] }))
        break
      }
      case 'pagebreak':
        body.push(new Paragraph({ children: [new PageBreak()] }))
        break
      case 'facts':
        body.push(factsTable(b.rows.map((r) => [r.label, r.value] as const)))
        body.push(new Paragraph({ spacing: { after: tw(8) }, children: [] }))
        break
      case 'timeline': {
        if (b.caption) body.push(new Paragraph({ keepNext: true, spacing: { before: tw(12), after: tw(8) }, children: [run(b.caption, { bold: true, size: hp(12) })] }))
        const any = b.items.some((it) => it.status)
        const chipW = any ? tw(90) : 0
        const widths = [tw(WHEN_W), tw(24), tw(COL - WHEN_W - 24) - chipW, ...(any ? [chipW] : [])]
        const plain = { top: none, bottom: none, left: none, right: none }
        body.push(new Table({
          layout: TableLayoutType.FIXED, width: { size: tw(COL), type: WidthType.DXA }, columnWidths: widths,
          rows: b.items.map((it) => {
            const tone = it.status ? toneOf(p, it.status) : null
            const dot = hex(tone ? tone.dot : p.mark)
            const cells = [
              new TableCell({ width: { size: widths[0]!, type: WidthType.DXA }, borders: plain, margins: { top: tw(4), bottom: tw(6), left: 0, right: tw(6) }, children: [new Paragraph({ spacing: { after: 0 }, children: [run(it.when, { bold: true, color: accent, size: hp(12) })] })] }),
              new TableCell({ width: { size: widths[1]!, type: WidthType.DXA }, borders: plain, margins: { top: tw(4), bottom: tw(6), left: 0, right: 0 }, children: [new Paragraph({ spacing: { after: 0 }, alignment: AlignmentType.CENTER, children: [run(it.status === 'done' || it.status === 'late' ? '●' : '○', { color: dot, size: hp(12), bold: true })] })] }),
              new TableCell({ width: { size: widths[2]!, type: WidthType.DXA }, borders: plain, margins: { top: tw(4), bottom: tw(6), left: tw(6), right: tw(6) }, children: [new Paragraph({ spacing: { after: 0 }, children: runs(it.what) })] }),
            ]
            if (any) {
              const ch = it.status ? chipCell(it.status) : null
              cells.push(new TableCell({ width: { size: chipW, type: WidthType.DXA }, borders: plain, margins: { top: tw(4), bottom: tw(6), left: tw(6), right: 0 }, ...(ch ? { shading: { type: ShadingType.CLEAR, fill: ch.fill, color: 'auto' } } : {}), children: [new Paragraph({ spacing: { after: 0 }, alignment: AlignmentType.CENTER, children: it.status ? [run(WORDS[plan.lang].status[it.status], { bold: true, size: hp(11), color: ch!.text })] : [] })] }))
            }
            return new TableRow({ cantSplit: true, children: cells })
          }),
        }))
        body.push(new Paragraph({ spacing: { after: tw(8) }, children: [] }))
        break
      }
      case 'decisions':
        b.items.forEach((it, i) => body.push(new Paragraph({
          tabStops: [{ type: TabStopType.LEFT, position: tw(28) }], indent: { left: tw(28), hanging: tw(28) },
          border: { bottom: thin, ...(i === 0 ? { top: { style: BorderStyle.SINGLE, size: 12, color: ink, space: 4 } } : {}) },
          spacing: { before: tw(4), after: tw(4) },
          children: [run(String(i + 1), { bold: true, color: accent }), run('\t'), ...runs(it)],
        })))
        body.push(new Paragraph({ spacing: { after: tw(6) }, children: [] }))
        break
      case 'steps':
        b.items.forEach((it, i) => {
          body.push(new Paragraph({ keepNext: !!(it.note || it.warn), tabStops: [{ type: TabStopType.LEFT, position: tw(36) }], indent: { left: tw(36), hanging: tw(36) }, spacing: { before: tw(8), after: tw(4) }, children: [run(String(i + 1), { bold: true, color: accent, size: hp(16) }), run('\t'), ...runs(it.text)] }))
          if (it.note) body.push(new Paragraph({ indent: { left: tw(36) }, shading: { type: ShadingType.CLEAR, fill: hex(p.panel), color: 'auto' }, spacing: { after: tw(4) }, children: [run(`${W.note}  `, { bold: true, size: hp(12.5) }), ...runs(it.note, { size: hp(12.5) })] }))
          if (it.warn) { const t = p.status['at-risk']; body.push(new Paragraph({ indent: { left: tw(36) }, shading: { type: ShadingType.CLEAR, fill: hex(t.fill), color: 'auto' }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: hex(t.dot), space: 6 } }, spacing: { after: tw(4) }, children: [run(`${W.warn}  `, { bold: true, size: hp(12.5), color: hex(p.status.late.text) }), ...runs(it.warn, { size: hp(12.5) })] })) }
        })
        body.push(new Paragraph({ spacing: { after: tw(6) }, children: [] }))
        break
      case 'grid':
        gridDocx(b)
        break
    }
  }

  const header = new Header({ children: [new Paragraph({
    tabStops: [{ type: TabStopType.RIGHT, position: tw(COL) }],
    border: { bottom: { ...thin, space: 6 } },
    children: [...logo(20), run(`\t${o.title}`, { size: hp(10.5), color: muted })],
  })] })
  const footerOf = () => new Footer({ children: [new Paragraph({
    tabStops: [{ type: TabStopType.CENTER, position: tw(COL / 2) }, { type: TabStopType.RIGHT, position: tw(COL) }],
    border: { top: { ...thin, space: 6 } },
    children: [
      run(p.footer.text, { size: hp(10.5), color: muted }),
      run('\t'),
      ...(p.footer.confidential ? [run(K.confidential, { size: hp(10.5), bold: true, color: hex(p.status.late.text) })] : []),
      run('\t'),
      ...(p.footer.pageNumbers ? [new TextRun({ children: [PageNumber.CURRENT], size: hp(10.5), bold: true, color: muted })] : []),
    ],
  })] })
  const footer = footerOf()
  const empty = () => new Header({ children: [new Paragraph({ children: [] })] })

  const heading = (size: number, before: number, extra: object = {}) => ({ run: { size: hp(size), bold: true, color: ink, font }, paragraph: { spacing: { before: tw(before), after: tw(8), line: 320 }, keepNext: true, keepLines: true, ...extra } })
  const doc = new Document({
    creator: c.meta.author,
    lastModifiedBy: c.meta.author,
    title: o.title,
    features: { updateFields: true },
    styles: {
      default: {
        document: { run: { font, size: hp(14), color: ink, language: { value: plan.lang === 'ko' ? 'ko-KR' : 'en-US', eastAsia: 'ko-KR' } }, paragraph: { spacing: { after: tw(10), line: 360 } } },
        heading1: heading(21, 30, { border: { bottom: { ...thin, space: 4 } } }),
        heading2: heading(17, 22),
        heading3: heading(15, 16),
      },
    },
    numbering: { config: [{ reference: 'dot', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { run: { color: mark }, paragraph: { indent: { left: tw(22), hanging: tw(14) } } } }] }] },
    sections: [{
      properties: {
        titlePage: true,
        page: { size: { width: tw(PAGE.w), height: tw(PAGE.h) }, margin: { top: tw(PAGE.top), bottom: tw(PAGE.bottom), left: tw(PAGE.side), right: tw(PAGE.side), header: tw(44), footer: tw(40) } },
      },
      headers: { first: empty(), default: header },
      // a memo's first page has its own head and the running footer
      footers: { first: style === 'memo' ? footerOf() : new Footer({ children: [new Paragraph({ children: [] })] }), default: footer },
      children: body,
    }],
  })
  const bytes: Uint8Array = insertDocxCharts(new Uint8Array(await Packer.toBuffer(doc)), charts)
  // fixed dates: the same content gives the same file
  const when = docxDate(o.created)
  const entries = readZip(bytes).map((e) => {
    if (e.name === 'word/fontTable.xml') return { name: e.name, data: new TextEncoder().encode(withFontFallbacks(new TextDecoder().decode(e.data), [face, eastAsia])) }
    if (e.name !== 'docProps/core.xml') return e
    const xml = new TextDecoder().decode(e.data)
      .replace(/(<dcterms:created[^>]*>)[^<]*(<\/dcterms:created>)/, `$1${when}$2`)
      .replace(/(<dcterms:modified[^>]*>)[^<]*(<\/dcterms:modified>)/, `$1${when}$2`)
    return { name: e.name, data: new TextEncoder().encode(xml) }
  })
  return writeZip(entries)
}

const MALGUN = 'Malgun Gothic'
/** The fonts the document names, in its font table (the writer leaves it empty): each a Hangul font (charset 81) of the
 * sans family, Pretendard with Malgun Gothic as its alternative, so Word and LibreOffice pick a Korean face, not a
 * Latin-only one, where Pretendard is missing. */
export function withFontFallbacks(xml: string, faces: readonly string[]): string {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  const entry = (name: string) => `<w:font w:name="${esc(name)}">${name === 'Pretendard' ? `<w:altName w:val="${MALGUN}"/>` : ''}<w:charset w:val="81"/><w:family w:val="swiss"/><w:pitch w:val="variable"/></w:font>`
  const fonts = [...new Set(faces)].map(entry).join('')
  if (/<w:fonts\b[^>]*\/>/.test(xml)) return xml.replace(/<w:fonts\b([^>]*)\/>/, `<w:fonts$1>${fonts}</w:fonts>`)
  return xml.replace('</w:fonts>', `${fonts}</w:fonts>`)
}
