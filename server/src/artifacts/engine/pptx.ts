// Part of the artifacts engine (display.ts, template.ts), moved from server/src/intro-deck/ with only its imports and
// types made general. Written for the intro deck, its first template:
// The intro deck as a PowerPoint file (docs/DECISIONS.md "D2"), our own writer on files/zip-write.ts (no pptxgenjs:
// it writes the Chinese charset on Hangul runs, has no gradients, no line-break control and no font embedding). It
// draws only what the display list says (layout.ts): one master and one blank layout; one text box per paragraph
// (editable, as wide as its layout column, our line breaks as <a:br/>, exact line spacing so a substitute font's taller
// line box cannot push lines down, eaLnBrk="0" so an edit never splits a Hangul word); pictures with the layout's crop
// as srcRect; gradients as gradFill with alpha; hairlines as lines; the sources of each slide in its notes.
// Pretendard is embedded (the owner's decision 1, EMBED_FONTS): Regular and Bold as the family "Pretendard", ExtraBold
// as its own family, as Pretendard names them.
// Round 2: a path is a native shape a person can edit (custGeom in its own box: moveTo, lnTo, cubicBezTo, close; a
// solid fill with alpha, never gradFill; the outline with its width, dash, cap and join), consecutive paths of one
// `group` are one group (an icon, a slab); outlines on rects and ellipses, dashed and capped lines; a drawn ground
// (pattern) is a picture of exactly its geometry (grounds.ts), the AI's accent a PNG made from its SVG by the caller
// (`svgPng`; none: the accent is left out).
// Artifacts PR 4: a table is one native table (a:tbl: the layout's column widths and row heights, each cell's text with
// our line breaks, eaLnBrk="0", its insets, fill and rules), a chart one native chart (chart-xml.ts) with its own
// workbook; the deck's face (Rendered.font: the brand kit's) names every run, and only Pretendard is embedded.
import fs from 'node:fs'
import path from 'node:path'
import type { Locale } from '@mycel/shared/api'
import { writeZip, type ZipEntry } from '../../files/zip-write'
import { eotOf, panoseHex } from './eot'
import { patternPng } from './grounds'
import { chartWorkbook } from '../../tools/office-chart'
import { chartPartXml } from './chart-xml'
import { SLIDE_H, SLIDE_W, type ChartItem, type DeckFont, type Fill, type Item, type Page, type PathItem, type Rendered, type Stroke, type TableItem, type TextItem } from './display'
import { gradientPng, recolorPng } from './png'
import { dashOf, lineStroke, parsePath, pathBox, withXmlns } from './vector'

/** The owner's decision 1 (2026-11-06): Pretendard goes into the PowerPoint file. One constant to change. */
export const EMBED_FONTS = true
/** The bundled static Pretendard files (resources/fonts/pretendard/, or the server bundle's fonts/). */
export const PRETENDARD_FILES = { regular: 'Pretendard-Regular.ttf', bold: 'Pretendard-Bold.ttf', extrabold: 'Pretendard-ExtraBold.ttf' } as const

const EMU = 12192000 / SLIDE_W // 6350 per px
const e = (px: number) => Math.round(px * EMU)
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
// eslint-disable-next-line no-control-regex
export const x = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const LANG: Record<Locale, string> = { ko: 'ko-KR', en: 'en-US', id: 'id-ID', ja: 'ja-JP', es: 'es-ES', zh: 'zh-CN' }
/** The East Asian font charset of each language (Hangul 129, Shift-JIS 128, GB2312 134 as signed bytes); 0 elsewhere. */
const EA_CHARSET: Record<Locale, number> = { ko: -127, ja: -128, zh: -122, en: 0, id: 0, es: 0 }

/** Where the first line's baseline sits in a PowerPoint text box with exact line spacing, as a share of the line
 * pitch (measured with LibreOffice and Quick Look; PowerPoint places it the same way within a pixel or two). */
export const PPT_BASELINE = 0.8

function color(hex: string): string {
  const v = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex)
  if (!v) return '<a:srgbClr val="000000"><a:alpha val="0"/></a:srgbClr>'
  const a = v[2] ? Math.round((Number.parseInt(v[2], 16) / 255) * 100000) : 100000
  return `<a:srgbClr val="${v[1]!.toUpperCase()}">${a < 100000 ? `<a:alpha val="${a}"/>` : ''}</a:srgbClr>`
}
function fill(f: Fill): string {
  if ('solid' in f) return `<a:solidFill>${color(f.solid)}</a:solidFill>`
  const gs = (stops: { at: number; color: string }[]) => `<a:gsLst>${stops.map((s) => `<a:gs pos="${Math.round(s.at * 100000)}">${color(s.color)}</a:gs>`).join('')}</a:gsLst>`
  if ('linear' in f) return `<a:gradFill rotWithShape="1">${gs(f.linear.stops)}<a:lin ang="${(((f.linear.angle - 90) % 360) + 360) % 360 * 60000}" scaled="0"/></a:gradFill>`
  return `<a:gradFill rotWithShape="1">${gs(f.radial.stops)}<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>`
}
const xfrm = (px: number, py: number, w: number, h: number) => `<a:xfrm><a:off x="${e(px)}" y="${e(py)}"/><a:ext cx="${Math.max(0, e(w))}" cy="${Math.max(0, e(h))}"/></a:xfrm>`
const geom = (radius: number, w: number, h: number, ellipse = false) => ellipse ? '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
  : radius > 0 ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50000, Math.round((radius / Math.max(1, Math.min(w, h))) * 100000))}"/></a:avLst></a:prstGeom>` : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'

/** An outline: width, colour (alpha kept), dash, cap and join; none when it draws nothing. DrawingML measures a dash
 * in line widths and, with round caps, counts the caps inside the dash (SVG and typst add them outside), so a round
 * dash [on, off] is written as [on + w, off − w]. */
export function ln(s: Stroke | undefined): string {
  const v = s && /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s.color)
  if (!s || !v || v[2] === '00' || !(s.width > 0) || !Number.isFinite(s.width)) return '<a:ln><a:noFill/></a:ln>'
  const round = s.cap === 'round'
  const d = dashOf(s.dash)
  const pc = (px: number) => Math.max(0, Math.round((px / s.width) * 100000))
  const dash = d ? `<a:custDash><a:ds d="${pc(round ? d[0] + s.width : d[0])}" sp="${pc(round ? d[1] - s.width : d[1])}"/></a:custDash>` : ''
  return `<a:ln w="${e(s.width)}" cap="${round ? 'rnd' : 'flat'}"><a:solidFill>${color(s.color)}</a:solidFill>${dash}${s.join === 'round' ? '<a:round/>' : '<a:miter lim="400000"/>'}</a:ln>`
}

/** A path as a native shape in its own box (the box of all its points, control points too, so every coordinate is
 * inside it); null when its `d` is not one we read. */
function pathShape(c: Ctx, it: PathItem): { xml: string; box: [number, number, number, number] } | null {
  const cmds = parsePath(it.d)
  if (!cmds) return null
  const fillOk = !!it.fill && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(it.fill) && !/^#[0-9a-f]{6}00$/i.test(it.fill)
  const line = ln(it.stroke)
  const stroked = line !== '<a:ln><a:noFill/></a:ln>'
  if (!fillOk && !stroked) return null
  const b = pathBox(cmds)
  const X = e(b.x), Y = e(b.y), W = Math.max(1, e(b.x + b.w) - X), H = Math.max(1, e(b.y + b.h) - Y)
  const pt = (px: number, py: number) => `<a:pt x="${Math.min(W, Math.max(0, e(px) - X))}" y="${Math.min(H, Math.max(0, e(py) - Y))}"/>`
  const segs = cmds.map((k) => k[0] === 'M' ? `<a:moveTo>${pt(k[1], k[2])}</a:moveTo>` : k[0] === 'L' ? `<a:lnTo>${pt(k[1], k[2])}</a:lnTo>`
    : k[0] === 'C' ? `<a:cubicBezTo>${pt(k[1], k[2])}${pt(k[3], k[4])}${pt(k[5], k[6])}</a:cubicBezTo>` : '<a:close/>').join('')
  const id = ++c.id
  const name = it.role ? `${x(it.role.slice(0, 40))} ${id}` : `Shape ${id}`
  const geom = `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/><a:pathLst><a:path w="${W}" h="${H}"${fillOk ? '' : ' fill="none"'}${stroked ? '' : ' stroke="0"'}>${segs}</a:path></a:pathLst></a:custGeom>`
  const xml = `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${X}" y="${Y}"/><a:ext cx="${W}" cy="${H}"/></a:xfrm>${geom}${fillOk ? `<a:solidFill>${color(it.fill!)}</a:solidFill>` : '<a:noFill/>'}${line}</p:spPr></p:sp>`
  return { xml, box: [X, Y, W, H] }
}

/** Consecutive paths of one group as one group shape (its child space is the slide's, so the children keep their
 * boxes); a single path stays a shape of its own. */
function pathGroup(c: Ctx, items: PathItem[]): string {
  const gid = ++c.id
  const kids = items.map((it) => pathShape(c, it)).filter((k): k is NonNullable<typeof k> => !!k)
  if (kids.length < 2) return kids.map((k) => k.xml).join('')
  const x0 = Math.min(...kids.map((k) => k.box[0])), y0 = Math.min(...kids.map((k) => k.box[1]))
  const x1 = Math.max(...kids.map((k) => k.box[0] + k.box[2])), y1 = Math.max(...kids.map((k) => k.box[1] + k.box[3]))
  const off = `x="${x0}" y="${y0}"`, ext = `cx="${x1 - x0}" cy="${y1 - y0}"`
  return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${gid}" name="Group ${gid}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off ${off}/><a:ext ${ext}/><a:chOff ${off}/><a:chExt ${ext}/></a:xfrm></p:grpSpPr>${kids.map((k) => k.xml).join('')}</p:grpSp>`
}

/** A PNG's width and height from its header */
const pngSize = (b: Uint8Array): [number, number] | null => (b.length > 24 && extOf(b) === 'png' ? [((b[16]! << 24) | (b[17]! << 16) | (b[18]! << 8) | b[19]!) >>> 0, ((b[20]! << 24) | (b[21]! << 16) | (b[22]! << 8) | b[23]!) >>> 0] : null)
function picture(c: Ctx, name: string, rid: string, bx: number, by: number, bw: number, bh: number): string {
  const id = ++c.id
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name} ${id}" descr=""/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(bx, by, bw, bh)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
}

/** The East Asian face of a Japanese or Chinese deck: Pretendard has Hangul and Latin but no kana or hanzi, so those
 * runs name a face PowerPoint has (it falls back to the system's own when it lacks it). */
const EA_FACE: Partial<Record<Locale, string>> = { ja: 'Yu Gothic', zh: 'Microsoft YaHei' }
/** A run's fonts: Regular and Bold are "Pretendard" (bold by b="1"), ExtraBold its own family. */
/** The Office name of a deck face that is not Pretendard (shared/src/brand-tokens.ts BRAND_FONT_FACES `office`). */
const OFFICE_FACE: Record<Exclude<DeckFont, 'pretendard'>, string> = { 'noto-serif-kr': 'Noto Serif KR', 'malgun-gothic': 'Malgun Gothic' }
function rPr(lang: Locale, size: number, weight: number, tracking: number, c: string, tag = 'a:rPr', font?: DeckFont): string {
  // a Japanese or Chinese run has no ExtraBold family in its East Asian face: those runs are Pretendard Bold with b="1"
  // (a real bold in both faces), never ExtraBold made bolder still; another deck face has no ExtraBold family either
  const other = font && font !== 'pretendard' ? OFFICE_FACE[font] : null
  const cjk = !!EA_FACE[lang] || !!other
  const face = other ?? (weight >= 800 && !cjk ? 'Pretendard ExtraBold' : 'Pretendard')
  const eaFace = EA_FACE[lang] ?? face
  const b = weight >= 600 && (weight < 800 || cjk) ? ' b="1"' : ' b="0"'
  const spc = Math.round(tracking * size * 50)
  const ea = EA_CHARSET[lang]
  return `<${tag} lang="${LANG[lang]}" altLang="en-US" sz="${Math.round(size * 50)}"${b}${spc ? ` spc="${spc}"` : ''} dirty="0"><a:solidFill>${color(c)}</a:solidFill><a:latin typeface="${face}" pitchFamily="34" charset="0"/><a:ea typeface="${eaFace}" pitchFamily="34" charset="${ea}"/><a:cs typeface="${face}" pitchFamily="34" charset="0"/></${tag}>`
}

/** text roles that are one line by design */
const SINGLE = new Set(['eyebrow', 'label', 'footer', 'numeral', 'stat', 'offer', 'website', 'company', 'arrow', 'who', 'note'])

interface Ctx {
  lang: Locale; id: number; rels: { id: string; type: string; target: string }[]; media: (key: string, bytes: Uint8Array, ext: string) => string
  font?: DeckFont
  /** a chart part with its workbook; returns the slide's relationship id */
  chart: (xml: string, workbook: Uint8Array) => string
}

/** A text item's lines as runs, the line break between them and the paragraph's end, in the deck's face. */
function paraRuns(c: Ctx, t: TextItem): { runs: string[]; br: string; end: string } {
  const runs = t.lines.map((rs) => rs.map((r) => `<a:r>${rPr(c.lang, r.size ?? t.size, r.weight ?? t.weight, t.tracking, r.color, 'a:rPr', c.font)}<a:t>${x(r.text)}</a:t></a:r>`).join(''))
  const first = t.lines[0]?.[0]
  const br = first ? `<a:br>${rPr(c.lang, t.size, t.weight, t.tracking, first.color, 'a:rPr', c.font)}</a:br>` : '<a:br/>'
  const end = first ? rPr(c.lang, t.size, t.weight, t.tracking, first.color, 'a:endParaRPr', c.font) : ''
  return { runs, br, end }
}
const pPr = (t: TextItem) => `<a:pPr algn="${t.align === 'r' ? 'r' : t.align === 'c' ? 'ctr' : 'l'}" eaLnBrk="0" latinLnBrk="0"><a:lnSpc><a:spcPts val="${Math.round(t.lh * 50)}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>`

/** A table as one native PowerPoint table: the layout's grid, each cell's text in its insets, centred upright, its
 * fill, and a hairline over the first row and under every row (no table style: every look is in the cells). */
function tableFrame(c: Ctx, t: TableItem): string {
  const id = ++c.id
  const W = t.cols.reduce((a, b) => a + b, 0), H = t.rows.reduce((a, b) => a + b, 0)
  const rule = t.rule.width > 0 ? `<a:ln w="${e(t.rule.width)}" cap="flat" cmpd="sng" algn="ctr">${`<a:solidFill>${color(t.rule.color)}</a:solidFill>`}<a:prstDash val="solid"/></a:ln>` : '<a:ln w="0"><a:noFill/></a:ln>'
  const none = (tag: string) => `<a:${tag} w="0"><a:noFill/></a:${tag}>`
  const rows = t.cells.map((row, r) => `<a:tr h="${e(t.rows[r]!)}">${row.map((cell) => {
    const tx = cell.text
    let body: string
    let marL = 0, marR = 0
    if (tx && tx.lines.length) {
      const { runs, br, end } = paraRuns(c, tx)
      body = `<a:p>${pPr(tx)}${runs.join(br)}${end}</a:p>`
      marL = Math.max(0, tx.x - cell.x); marR = Math.max(0, cell.x + cell.w - (tx.x + tx.w))
    } else body = `<a:p><a:endParaRPr lang="${LANG[c.lang]}" dirty="0"/></a:p>`
    const top = r === 0 ? rule.replace(/a:ln\b/g, 'a:lnT') : none('lnT')
    const bottom = rule.replace(/a:ln\b/g, 'a:lnB')
    const f = cell.fill ? `<a:solidFill>${color(cell.fill)}</a:solidFill>` : '<a:noFill/>'
    return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${body}</a:txBody><a:tcPr marL="${e(marL)}" marR="${e(marR)}" marT="0" marB="0" anchor="ctr">${none('lnL')}${none('lnR')}${top}${bottom}${f}</a:tcPr></a:tc>`
  }).join('')}</a:tr>`).join('')
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${e(t.x)}" y="${e(t.y)}"/><a:ext cx="${e(W)}" cy="${e(H)}"/></p:xfrm>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="${t.header ? 1 : 0}" bandRow="0"/><a:tblGrid>${t.cols.map((w) => `<a:gridCol w="${e(w)}"/>`).join('')}</a:tblGrid>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
}

/** A chart as one native chart (its part and workbook made here, chart-xml.ts) in the item's box. */
function chartFrame(c: Ctx, it: ChartItem): string {
  const id = ++c.id
  const face = c.font && c.font !== 'pretendard' ? OFFICE_FACE[c.font] : 'Pretendard'
  const wb = chartWorkbook({ type: 'column', categories: it.data.labels, series: it.data.series.map((s) => ({ name: s.name, values: s.values })) })
  const rid = c.chart(chartPartXml(it.data, face, c.lang), wb)
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Chart ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${e(it.x)}" y="${e(it.y)}"/><a:ext cx="${e(it.w)}" cy="${e(it.h)}"/></p:xfrm>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`
}

function textBox(c: Ctx, t: TextItem): string {
  const id = ++c.id
  // the box's top so that its first baseline lands where the layout puts it
  const base = t.y + (t.lh - 1.193 * t.size) / 2 + 0.952 * t.size
  const top = base - PPT_BASELINE * t.lh
  const { runs: lines, br, end } = paraRuns(c, t)
  // wider than its column by up to 12 %, into the gutter: a viewer without Pretendard (Keynote, Quick Look, Google
  // Slides) sets a wider face, and a line that would not fit there would break inside a Hangul word; the box has no
  // fill, so the extra width shows nowhere (the layout's 10 % slack stays inside the column)
  const room = t.align === 'l' ? SLIDE_W - 40 - (t.x + t.w) : t.align === 'r' ? t.x - 40 : Math.min(t.x - 40, SLIDE_W - 40 - (t.x + t.w)) * 2
  const grow = Math.max(4, Math.min(t.w * 0.12, room))
  const w = t.w + grow
  const left = t.align === 'r' ? t.x - grow : t.align === 'c' ? t.x - grow / 2 : t.x
  // one-line labels (eyebrows, numbers, page numbers, the offer) never wrap, whatever font the viewer sets them in;
  // paragraphs wrap in their column when someone edits them
  const wrap = t.lines.length === 1 && SINGLE.has(t.role) ? 'none' : 'square'
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(left, top, w, t.lh * t.lines.length + 8)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`
    + `<p:txBody><a:bodyPr wrap="${wrap}" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p>${pPr(t)}`
    + lines.join(br) + end + '</a:p></p:txBody></p:sp>'
}

function item(c: Ctx, it: Item, o: PptxOptions): string {
  const read = o.read
  if (it.t === 'text') return textBox(c, it)
  if (it.t === 'table') return tableFrame(c, it)
  if (it.t === 'chart') return chartFrame(c, it)
  if (it.t === 'path') return pathShape(c, it)?.xml ?? ''
  if (it.t === 'pattern') {
    const bytes = patternPng(it)
    const rid = c.media(`pattern|${JSON.stringify(it)}`, bytes, 'png')
    // the picture covers exactly the box, one slide px a pixel
    return picture(c, 'Pattern', rid, it.x, it.y, it.w, it.h)
  }
  if (it.t === 'svg') {
    // the accent as a picture made from its SVG (by typst, outside this writer); none: left out
    let png: Uint8Array | null = null
    try { png = o.svgPng?.(withXmlns(it.svg), it.w, it.h) ?? null } catch { png = null }
    const size = png ? pngSize(png) : null
    if (!png || !size || !size[0] || !size[1]) return ''
    // its own proportions kept, centred in the box
    const k = Math.min(it.w / size[0], it.h / size[1]), w = size[0] * k, h = size[1] * k
    const rid = c.media(`accent|${it.svg}|${it.w}|${it.h}`, png, 'png')
    return picture(c, 'Accent', rid, it.x + (it.w - w) / 2, it.y + (it.h - h) / 2, w, h)
  }
  if (it.t === 'rect' && !('solid' in it.fill)) {
    // a gradient (photo scrims, the ink glow) as a picture with alpha: the same in PowerPoint, Keynote and Quick Look
    const f = it.fill
    const dir = 'radial' in f ? 'radial' : ({ 0: 'up', 90: 'right', 180: 'down', 270: 'left' } as Record<number, 'up' | 'right' | 'down' | 'left'>)[((f.linear.angle % 360) + 360) % 360] ?? 'up'
    const stops = 'radial' in f ? f.radial.stops : f.linear.stops
    const rid = c.media(`gradient|${dir}|${JSON.stringify(stops)}`, gradientPng(stops, dir), 'png')
    const id = ++c.id
    const shade = `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Shade ${id}" descr=""/><p:cNvPicPr><a:picLocks noChangeAspect="0"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(it.x, it.y, it.w, it.h)}${geom(it.radius, it.w, it.h, it.ellipse)}</p:spPr></p:pic>`
    if (!it.stroke) return shade
    // its outline as a shape of its own over the picture
    const sid = ++c.id
    return shade + `<p:sp><p:nvSpPr><p:cNvPr id="${sid}" name="Shape ${sid}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(it.x, it.y, it.w, it.h)}${geom(it.radius, it.w, it.h, it.ellipse)}<a:noFill/>${ln(it.stroke)}</p:spPr></p:sp>`
  }
  if (it.t === 'rect') {
    const id = ++c.id
    const f = 'solid' in it.fill && /^#[0-9a-f]{6}00$/i.test(it.fill.solid) ? '<a:noFill/>' : fill(it.fill)
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(it.x, it.y, it.w, it.h)}${geom(it.radius, it.w, it.h, it.ellipse)}${f}${ln(it.stroke)}</p:spPr></p:sp>`
  }
  if (it.t === 'line') {
    const id = ++c.id
    const x0 = Math.min(it.x1, it.x2), y0 = Math.min(it.y1, it.y2)
    // the preset line runs from its box's top left to its bottom right: flipped for a line that rises
    const flip = (it.x2 - it.x1) * (it.y2 - it.y1) < 0 ? ' flipV="1"' : ''
    const box = xfrm(x0, y0, Math.abs(it.x2 - it.x1), Math.abs(it.y2 - it.y1)).replace('<a:xfrm>', `<a:xfrm${flip}>`)
    const plain = !dashOf(it.dash) && !it.cap
    const stroke = plain ? `<a:ln w="${e(it.width)}"><a:solidFill>${color(it.color)}</a:solidFill></a:ln>` : ln(lineStroke(it))
    return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Line ${id}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${box}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>${stroke}</p:spPr></p:cxnSp>`
  }
  const src = read(it.src)
  if (!src) return ''
  let bytes: Uint8Array = src
  let ext = extOf(src)
  if (!ext) return ''
  if (it.recolor) {
    const p = recolorPng(src, it.recolor)
    if (!p) return ''
    bytes = p
    ext = 'png'
  }
  const rid = c.media(`${it.src}|${it.recolor ?? ''}`, bytes, ext)
  const id = ++c.id
  const n = it.natural
  const pct = (v: number, of: number) => Math.round((v / of) * 100000)
  const src_ = `<a:srcRect l="${pct(it.crop.x, n.width)}" t="${pct(it.crop.y, n.height)}" r="${pct(n.width - it.crop.x - it.crop.w, n.width)}" b="${pct(n.height - it.crop.y - it.crop.h, n.height)}"/>`
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}" descr=""/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/>${src_}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(it.x, it.y, it.w, it.h)}${geom(it.radius, it.w, it.h)}</p:spPr></p:pic>`
}

/** png, jpeg, gif or webp by the bytes (each by its full signature) */
export function extOf(b: Uint8Array): string | null {
  const at = (i: number, bytes: number[]) => b.length >= i + bytes.length && bytes.every((v, k) => b[i + k] === v)
  // PNG: the whole 8-byte signature; JPEG: SOI and a marker; GIF: "GIF87a" or "GIF89a"
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (at(0, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (at(0, [0x47, 0x49, 0x46, 0x38]) && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'gif'
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && b.length > 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp'
  return null
}

/** Malgun Gothic, the Hangul fallback PowerPoint for Windows uses when Pretendard is missing */
const MALGUN = '\uB9D1\uC740 \uACE0\uB515'
const THEME = (name: string, face = 'Pretendard') => `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${x(name)}"><a:themeElements><a:clrScheme name="Deck"><a:dk1><a:srgbClr val="111111"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="141414"/></a:dk2><a:lt2><a:srgbClr val="F7F6F2"/></a:lt2><a:accent1><a:srgbClr val="2B2B2B"/></a:accent1><a:accent2><a:srgbClr val="555555"/></a:accent2><a:accent3><a:srgbClr val="8A8A8A"/></a:accent3><a:accent4><a:srgbClr val="B5B5B5"/></a:accent4><a:accent5><a:srgbClr val="DCDAD4"/></a:accent5><a:accent6><a:srgbClr val="EFEEEA"/></a:accent6><a:hlink><a:srgbClr val="2B2B2B"/></a:hlink><a:folHlink><a:srgbClr val="555555"/></a:folHlink></a:clrScheme>`
  + `<a:fontScheme name="${x(face)}"><a:majorFont><a:latin typeface="${x(face)}"/><a:ea typeface="${x(face)}"/><a:cs typeface=""/><a:font script="Hang" typeface="${MALGUN}"/><a:font script="Jpan" typeface="Yu Gothic"/></a:majorFont><a:minorFont><a:latin typeface="${x(face)}"/><a:ea typeface="${x(face)}"/><a:cs typeface=""/><a:font script="Hang" typeface="${MALGUN}"/><a:font script="Jpan" typeface="Yu Gothic"/></a:minorFont></a:fontScheme>`
  + '<a:fmtScheme name="Deck"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>'
  + '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>'
  + '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
  + '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'

const SP_TREE_START = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
const LVL1 = (sz: number) => `<a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="0" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="${sz}" kern="0"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>`
const CLRMAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'

export interface PptxOptions {
  title: string
  lang: Locale
  /** a picture's bytes by its team path (null: not readable now; the layout made that slide type-only already) */
  read: (src: string) => Uint8Array | null
  /** the folder of the static Pretendard TTFs (null: none here) */
  fonts: string | null
  embed?: boolean
  /** the document's date (the deck's own), so the same deck gives the same bytes every time */
  created?: string
  /** the AI's accent as a PNG (its SVG, the box's width and height in slide px), made before the build; null or
   * absent: the accent is left out of the file */
  svgPng?: (svg: string, w: number, h: number) => Uint8Array | null
}

export function buildPptx(deck: Rendered, o: PptxOptions): Uint8Array {
  const files: ZipEntry[] = []
  const put = (name: string, s: string) => files.push({ name, data: Buffer.from(s, 'utf8') })
  const media = new Map<string, string>()
  const mediaFiles: { name: string; bytes: Uint8Array }[] = []
  const exts = new Set<string>()
  const N = deck.slides.length
  const charts: { xml: string; workbook: Uint8Array }[] = []

  deck.slides.forEach((s: Page, i) => {
    const rels: Ctx['rels'] = [{ id: 'rId1', type: `${REL}/slideLayout`, target: '../slideLayouts/slideLayout1.xml' }, { id: 'rId2', type: `${REL}/notesSlide`, target: `../notesSlides/notesSlide${i + 1}.xml` }]
    const local = new Map<string, string>()
    const c: Ctx = {
      lang: o.lang, id: 1, rels, font: deck.font,
      chart: (xml, workbook) => {
        charts.push({ xml, workbook })
        const rid = `rId${rels.length + 1}`
        rels.push({ id: rid, type: `${REL}/chart`, target: `../charts/chart${charts.length}.xml` })
        return rid
      },
      media: (key, bytes, ext) => {
        let name = media.get(key)
        if (!name) { name = `image${media.size + 1}.${ext}`; media.set(key, name); mediaFiles.push({ name, bytes }); exts.add(ext) }
        let rid = local.get(name)
        if (!rid) { rid = `rId${rels.length + 1}`; rels.push({ id: rid, type: `${REL}/image`, target: `../media/${name}` }); local.set(name, rid) }
        return rid
      },
    }
    const parts: string[] = []
    for (let i = 0; i < s.items.length;) {
      const it = s.items[i]!
      if (it.t === 'path' && it.group) {
        let j = i + 1
        while (j < s.items.length && s.items[j]!.t === 'path' && (s.items[j] as PathItem).group === it.group) j++
        if (j - i > 1) { parts.push(pathGroup(c, s.items.slice(i, j) as PathItem[])); i = j; continue }
      }
      parts.push(item(c, it, o))
      i++
    }
    const shapes = parts.join('')
    put(`ppt/slides/slide${i + 1}.xml`, `${XML}<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill>${color(s.ground)}</a:solidFill><a:effectLst/></p:bgPr></p:bg>${SP_TREE_START}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`)
    put(`ppt/slides/_rels/slide${i + 1}.xml.rels`, `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"/>`).join('')}</Relationships>`)
    const notes = s.notes.length ? s.notes : ['']
    const paras = notes.map((l) => `<a:p><a:r><a:rPr lang="${LANG[o.lang]}" altLang="en-US" dirty="0"/><a:t>${x(l)}</a:t></a:r></a:p>`).join('')
    put(`ppt/notesSlides/notesSlide${i + 1}.xml`, `${XML}<p:notes ${NS}><p:cSld>${SP_TREE_START}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`)
    put(`ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`, `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/notesMaster" Target="../notesMasters/notesMaster1.xml"/><Relationship Id="rId2" Type="${REL}/slide" Target="../slides/slide${i + 1}.xml"/></Relationships>`)
  })

  // the fonts: Regular and Bold of "Pretendard", Regular of "Pretendard ExtraBold"
  const fonts: { face: string; regular: string; bold?: string; panose: string }[] = []
  const fontFiles: { name: string; bytes: Uint8Array }[] = []
  if ((o.embed ?? EMBED_FONTS) && o.fonts && (!deck.font || deck.font === 'pretendard')) {
    try {
      const read = (f: string) => new Uint8Array(fs.readFileSync(path.join(o.fonts!, f)))
      const reg = read(PRETENDARD_FILES.regular), bold = read(PRETENDARD_FILES.bold), xb = read(PRETENDARD_FILES.extrabold)
      fontFiles.push({ name: 'font1.fntdata', bytes: eotOf(reg) }, { name: 'font2.fntdata', bytes: eotOf(bold) }, { name: 'font3.fntdata', bytes: eotOf(xb) })
      fonts.push({ face: 'Pretendard', regular: 'font1.fntdata', bold: 'font2.fntdata', panose: panoseHex(reg) }, { face: 'Pretendard ExtraBold', regular: 'font3.fntdata', panose: panoseHex(xb) })
    } catch { fontFiles.length = 0; fonts.length = 0 }
  }

  const presRels: { id: string; type: string; target: string }[] = [
    { id: 'rId1', type: `${REL}/slideMaster`, target: 'slideMasters/slideMaster1.xml' },
    { id: 'rId2', type: `${REL}/notesMaster`, target: 'notesMasters/notesMaster1.xml' },
    { id: 'rId3', type: `${REL}/theme`, target: 'theme/theme1.xml' },
    { id: 'rId4', type: `${REL}/presProps`, target: 'presProps.xml' },
    { id: 'rId5', type: `${REL}/viewProps`, target: 'viewProps.xml' },
    { id: 'rId6', type: `${REL}/tableStyles`, target: 'tableStyles.xml' },
  ]
  const slideRid = (i: number) => `rId${10 + i}`
  deck.slides.forEach((_, i) => presRels.push({ id: slideRid(i), type: `${REL}/slide`, target: `slides/slide${i + 1}.xml` }))
  const fontRid = new Map<string, string>()
  fontFiles.forEach((f, i) => { const id = `rId${100 + i}`; fontRid.set(f.name, id); presRels.push({ id, type: `${REL}/font`, target: `fonts/${f.name}` }) })
  const embedded = fonts.length ? `<p:embeddedFontLst>${fonts.map((f) => `<p:embeddedFont><p:font typeface="${x(f.face)}" panose="${f.panose}" pitchFamily="34" charset="0"/><p:regular r:id="${fontRid.get(f.regular)}"/>${f.bold ? `<p:bold r:id="${fontRid.get(f.bold)}"/>` : ''}</p:embeddedFont>`).join('')}</p:embeddedFontLst>` : ''
  put('ppt/presentation.xml', `${XML}<p:presentation ${NS}${fonts.length ? ' embedTrueTypeFonts="1"' : ''} saveSubsetFonts="0" autoCompressPictures="0"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${deck.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="${slideRid(i)}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>${embedded}<p:defaultTextStyle>${LVL1(1800)}</p:defaultTextStyle></p:presentation>`)
  put('ppt/_rels/presentation.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"/>`).join('')}</Relationships>`)
  put('ppt/presProps.xml', `${XML}<p:presentationPr ${NS}/>`)
  put('ppt/viewProps.xml', `${XML}<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`)
  put('ppt/tableStyles.xml', `${XML}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`)
  const face = deck.font && deck.font !== 'pretendard' ? OFFICE_FACE[deck.font] : 'Pretendard'
  put('ppt/theme/theme1.xml', THEME('Deck', face))
  put('ppt/theme/theme2.xml', THEME('Notes'))
  put('ppt/slideMasters/slideMaster1.xml', `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${SP_TREE_START}</p:spTree></p:cSld><p:clrMap ${CLRMAP}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${LVL1(4400)}</p:titleStyle><p:bodyStyle>${LVL1(2000)}</p:bodyStyle><p:otherStyle>${LVL1(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`)
  put('ppt/slideMasters/_rels/slideMaster1.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/theme" Target="../theme/theme1.xml"/></Relationships>`)
  put('ppt/slideLayouts/slideLayout1.xml', `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${SP_TREE_START}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`)
  put('ppt/slideLayouts/_rels/slideLayout1.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`)
  put('ppt/notesMasters/notesMaster1.xml', `${XML}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${SP_TREE_START}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="381000" y="685800"/><a:ext cx="6096000" cy="3429000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4343400"/><a:ext cx="5486400" cy="4114800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="${LANG[o.lang]}"/></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMap ${CLRMAP}/><p:notesStyle>${LVL1(1200)}</p:notesStyle></p:notesMaster>`)
  put('ppt/notesMasters/_rels/notesMaster1.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/theme" Target="../theme/theme2.xml"/></Relationships>`)
  charts.forEach((ch, i) => {
    put(`ppt/charts/chart${i + 1}.xml`, ch.xml)
    put(`ppt/charts/_rels/chart${i + 1}.xml.rels`, `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/package" Target="../embeddings/Microsoft_Excel_Worksheet${i + 1}.xlsx"/></Relationships>`)
    files.push({ name: `ppt/embeddings/Microsoft_Excel_Worksheet${i + 1}.xlsx`, data: ch.workbook, store: true })
  })
  for (const m of mediaFiles) files.push({ name: `ppt/media/${m.name}`, data: m.bytes, store: m.name.endsWith('.jpeg') })
  for (const f of fontFiles) files.push({ name: `ppt/fonts/${f.name}`, data: f.bytes })
  const now = (o.created ? new Date(o.created) : new Date(0)).toISOString().replace(/\.\d+Z$/, 'Z')
  put('docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(o.title)}</dc:title><dc:language>${LANG[o.lang]}</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`)
  put('docProps/app.xml', `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><PresentationFormat>On-screen Show (16:9)</PresentationFormat><Slides>${N}</Slides><Notes>${N}</Notes></Properties>`)
  put('_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`)
  const ct = 'application/vnd.openxmlformats-officedocument.presentationml'
  const types = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
    + [...exts].map((ex) => `<Default Extension="${ex}" ContentType="image/${ex}"/>`).join('')
    + (fontFiles.length ? '<Default Extension="fntdata" ContentType="application/x-fontdata"/>' : '')
    + (charts.length ? '<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>' : '')
    + `<Override PartName="/ppt/presentation.xml" ContentType="${ct}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${ct}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${ct}.slideLayout+xml"/><Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${ct}.notesMaster+xml"/>`
    + `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/presProps.xml" ContentType="${ct}.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="${ct}.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="${ct}.tableStyles+xml"/>`
    + charts.map((_, i) => `<Override PartName="/ppt/charts/chart${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('')
    + deck.slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${ct}.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="${ct}.notesSlide+xml"/>`).join('')
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>'
  return writeZip([{ name: '[Content_Types].xml', data: Buffer.from(types, 'utf8') }, ...files])
}
