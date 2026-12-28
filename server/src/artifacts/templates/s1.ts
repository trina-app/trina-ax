// S1 보고·발표 (report / pitch deck), the artifacts design's first built-in slide template (§3.3, §11 PR 4; decision
// docs/decisions/20261209-artifacts-templates-s1-s3.md). An original design on the brand kit's tokens: a cover and a
// closing slide on the cover colour with quarter rings in the corner, section slides on the same ground with a large
// section number, and content slides on the page colour with one title line, the logo top right, and a footer (the
// kit's text, "대외비" when set, the page number). Layouts: cover, agenda, section, bullets, two-column, chart (a chart
// with its takeaway), table, closing. Every layout lays its slots out on the engine's display list (preview, PowerPoint
// with native tables and charts, PDF); what does not fit is a problem with its exact path.
import type { Item, Page, Rendered } from '../engine/display'
import type { LayoutOptions, Template } from '../engine/template'
import type { ArtifactTemplate, ChartValue, Layout, SlidesContent, TableValue } from '../model'
import { drawChart } from './chart'
import { BOTTOM, CW, Deck, R, TOP, WORDS, X0, X1, footer, head, langOf, logoItem, page, place, rings, two } from './kit'
import { layoutTable } from './table'
import { alpha, paletteOf } from './theme'
import { measuredIn } from '../engine/text'

export const S1_LAYOUTS: Record<string, Layout> = {
  cover: { slots: {
    eyebrow: { t: 'text', max: 40, role: 'label', w: 1400, optional: true },
    title: { t: 'text', max: 60, role: 'display', w: 1400, lines: 2 },
    subtitle: { t: 'text', max: 120, role: 'head', w: 1400, lines: 2, optional: true },
    meta: { t: 'text', max: 80, role: 'body', w: 1100, optional: true },
  } },
  agenda: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    items: { t: 'bullets', max: 50, items: [2, 6], role: 'head', w: 1240 },
  } },
  section: { slots: {
    title: { t: 'text', max: 50, role: 'statement', w: 1300, lines: 2 },
    subtitle: { t: 'text', max: 120, role: 'body', w: 1300, lines: 2, optional: true },
  } },
  bullets: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    lead: { t: 'text', max: 120, role: 'head', w: 1500, lines: 2, optional: true },
    points: { t: 'bullets', max: 140, items: [2, 6], role: 'body', w: 1520, lines: 2 },
  } },
  'two-column': { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    leftTitle: { t: 'text', max: 40, role: 'head', w: 712 },
    left: { t: 'bullets', max: 100, items: [1, 5], role: 'body', w: 668, lines: 3 },
    rightTitle: { t: 'text', max: 40, role: 'head', w: 712 },
    right: { t: 'bullets', max: 100, items: [1, 5], role: 'body', w: 668, lines: 3 },
  } },
  chart: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    chart: { t: 'chart', types: ['bar', 'line', 'donut', 'stacked'], series: [1, 4], points: [2, 12] },
    takeaway: { t: 'text', max: 160, role: 'head', w: 404, lines: 7 },
    source: { t: 'text', max: 100, role: 'small', w: 1100, optional: true },
  } },
  table: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    table: { t: 'table', cols: [2, 6], rows: [1, 8] },
    note: { t: 'text', max: 120, role: 'small', w: CW, optional: true },
  } },
  closing: { slots: {
    title: { t: 'text', max: 40, role: 'closing', w: 1400, lines: 2 },
    subtitle: { t: 'text', max: 120, role: 'body', w: 1400, lines: 2, optional: true },
    contact: { t: 'text', max: 80, role: 'body', w: 1400, optional: true },
  } },
}

type S = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** A bullet list from y down in its column, a small square for each point; returns where it ended. */
export function bulletList(d: Deck, pts: string[], o: { x: number; y: number; w: number; lines: number; gap: number; color: string; marker: string; at: string }, out: Item[]): number {
  let y = o.y
  pts.forEach((pt, i) => {
    const t = place(pt, R.body, { x: o.x + 44, y, w: o.w, lines: o.lines, color: o.color, accent: d.pal.accent, name: 'body' }, (r) => d.problem(`${o.at}[${i}]`, r))
    out.push({ t: 'rect', x: o.x, y: y + Math.round(t.item.lh / 2) - 6, w: 12, h: 12, fill: { solid: o.marker }, radius: 3 })
    out.push(t.item)
    y += t.h + o.gap
  })
  return y - o.gap
}

function cover(d: Deck, s: S, at: string, closing = false): Item[] {
  const p = d.pal
  const out: Item[] = []
  out.push(...rings(alpha(p.onCover, 0.16), [300, 460, 620, 780]))
  out.push(...logoItem(p, { x: X0, y: 96, w: 280, h: 64, anchor: 'l' }, p.onCover))
  const role = closing ? R.closing : R.display
  const title = place(str(s.title), role, { x: X0, y: 0, w: 1400, lines: 2, color: p.onCover, accent: p.coverDark ? alpha(p.onCover, 0.62) : p.accent, name: 'title' }, (r) => d.problem(`${at}.slots.title`, r))
  const eyebrow = !closing && s.eyebrow ? place(str(s.eyebrow), R.label, { x: X0, y: 0, w: 1400, lines: 1, color: p.onCoverMuted, caps: true, name: 'label' }) : null
  const sub = s.subtitle ? place(str(s.subtitle), closing ? R.body : R.head, { x: X0, y: 0, w: 1400, lines: 2, color: p.onCoverMuted, name: 'body' }, (r) => d.problem(`${at}.slots.subtitle`, r)) : null
  // the block sits a little above the middle: the eyebrow, a short bar, the title, the subtitle
  const blockH = (eyebrow ? eyebrow.h + 28 : 0) + 8 + 40 + title.h + (sub ? 32 + sub.h : 0)
  let y = Math.round(Math.max(220, 500 - blockH / 2))
  if (eyebrow) { eyebrow.item.y = y; out.push(eyebrow.item); y += eyebrow.h + 28 }
  out.push({ t: 'rect', x: X0, y, w: 72, h: 8, fill: { solid: alpha(p.onCover, 0.9) }, radius: 4 })
  y += 48
  title.item.y = y; out.push(title.item); y += title.h
  if (sub) { sub.item.y = y + 32; out.push(sub.item) }
  const meta = closing ? str(s.contact) : str(s.meta)
  if (meta) out.push(place(meta, R.body, { x: X0, y: 932, w: 1100, lines: 1, color: p.onCoverMuted, name: 'note' }, (r) => d.problem(`${at}.slots.${closing ? 'contact' : 'meta'}`, r)).item)
  if (p.footer.confidential) {
    const t = place(WORDS[d.lang].confidential, R.foot, { x: X1 - 300, y: 108, w: 300, lines: 1, color: p.onCover, align: 'r', name: 'footer' })
    t.item.weight = 700
    out.push(t.item)
  }
  return out
}

function slide(d: Deck, sl: SlidesContent['slides'][number], i: number, sectionNo: number): Page {
  const p = d.pal
  const s = sl.slots as S
  const at = `slides[${i}]`
  const n = i + 1
  const content = (items: Item[], label: string) => page(d, sl.layout, label, [...items, ...footer(d, n)], { ground: p.paper, dark: p.dark, notes: sl.notes })
  switch (sl.layout) {
    case 'cover':
      return page(d, 'cover', str(s.title), cover(d, s, at), { ground: p.cover, dark: p.coverDark, notes: sl.notes })
    case 'closing':
      return page(d, 'closing', str(s.title), cover(d, s, at, true), { ground: p.cover, dark: p.coverDark, notes: sl.notes })
    case 'section': {
      const out: Item[] = []
      out.push(...logoItem(p, { x: X1 - 220, y: 104, w: 220, h: 56, anchor: 'r' }, p.onCover))
      out.push(place(two(sectionNo), R.big, { x: X0, y: 250, w: 600, lines: 1, color: alpha(p.onCover, 0.28), tabular: true, name: 'numeral' }).item)
      const t = place(str(s.title), R.statement, { x: X0, y: 520, w: 1300, lines: 2, color: p.onCover, name: 'title' }, (r) => d.problem(`${at}.slots.title`, r))
      out.push(t.item)
      if (s.subtitle) out.push(place(str(s.subtitle), R.body, { x: X0, y: 520 + t.h + 28, w: 1300, lines: 2, color: p.onCoverMuted, name: 'body' }, (r) => d.problem(`${at}.slots.subtitle`, r)).item)
      out.push(...footer(d, n, { on: p.onCoverMuted }))
      return page(d, 'section', str(s.title), out, { ground: p.cover, dark: p.coverDark, notes: sl.notes })
    }
    case 'agenda': {
      const out = head(d, str(s.title) || WORDS[d.lang].agenda, at)
      const items = list(s.items)
      const rowH = Math.min(116, Math.floor((BOTTOM - TOP) / Math.max(1, items.length)))
      items.forEach((it, k) => {
        const y = TOP + k * rowH
        out.push({ t: 'line', x1: X0, y1: y, x2: X1, y2: y, color: p.line, width: 2 })
        const num = place(two(k + 1), R.numeral, { x: X0, y: y + Math.round((rowH - 48) / 2), w: 100, lines: 1, color: p.accent, tabular: true, name: 'numeral' })
        out.push(num.item)
        const t = place(it, R.head, { x: X0 + 140, y: y + Math.round((rowH - 52) / 2), w: 1240, lines: 1, color: p.ink, accent: p.accent, name: 'head' }, (r) => d.problem(`${at}.slots.items[${k}]`, r))
        out.push(t.item)
      })
      out.push({ t: 'line', x1: X0, y1: TOP + items.length * rowH, x2: X1, y2: TOP + items.length * rowH, color: p.line, width: 2 })
      return content(out, str(s.title) || WORDS[d.lang].agenda)
    }
    case 'bullets': {
      const out = head(d, str(s.title), at)
      let y = TOP
      if (s.lead) {
        const t = place(str(s.lead), R.head, { x: X0, y, w: 1500, lines: 2, color: p.ink, accent: p.accent, name: 'head' }, (r) => d.problem(`${at}.slots.lead`, r))
        out.push(t.item)
        y += t.h + 48
      }
      const end = bulletList(d, list(s.points), { x: X0, y, w: 1520, lines: 2, gap: 32, color: p.ink, marker: p.mark, at: `${at}.slots.points` }, out)
      if (end > BOTTOM) d.problem(`${at}.slots.points`, `the points run ${Math.round(end - BOTTOM)} px below the slide's area: fewer or shorter points (or two slides)`)
      return content(out, str(s.title))
    }
    case 'two-column': {
      const out = head(d, str(s.title), at)
      const colW = (CW - 48) / 2
      ;([['left', X0, p.mark], ['right', X0 + colW + 48, p.mark2]] as const).forEach(([side, x, bar]) => {
        out.push({ t: 'rect', x, y: TOP, w: colW, h: BOTTOM - TOP, fill: { solid: p.panel }, radius: 20 })
        out.push({ t: 'rect', x: x + 48, y: TOP + 48, w: 56, h: 8, fill: { solid: bar }, radius: 4 })
        const h = place(str(s[`${side}Title`]), R.head, { x: x + 48, y: TOP + 84, w: colW - 96, lines: 1, color: p.ink, name: 'head' }, (r) => d.problem(`${at}.slots.${side}Title`, r))
        out.push(h.item)
        const end = bulletList(d, list(s[side]), { x: x + 48, y: TOP + 84 + h.h + 32, w: colW - 96 - 44, lines: 3, gap: 24, color: p.ink, marker: bar, at: `${at}.slots.${side}` }, out)
        if (end > BOTTOM - 40) d.problem(`${at}.slots.${side}`, `the points run ${Math.round(end - BOTTOM + 40)} px below the card: fewer or shorter points`)
      })
      return content(out, str(s.title))
    }
    case 'chart': {
      const out = head(d, str(s.title), at)
      const srcH = s.source ? 52 : 0
      const chart = s.chart as ChartValue
      out.push(drawChart(d, chart, { x: X0, y: TOP, w: 1100, h: BOTTOM - TOP - srcH }, `${at}.slots.chart`))
      if (s.source) out.push(place(`${WORDS[d.lang].source}: ${str(s.source)}`, R.small, { x: X0, y: BOTTOM - 34, w: 1100, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.slots.source`, r)).item)
      const px = X0 + 1100 + 64, pw = X1 - px
      out.push({ t: 'rect', x: px, y: TOP, w: pw, h: BOTTOM - TOP, fill: { solid: p.panel }, radius: 20 })
      out.push({ t: 'rect', x: px + 48, y: TOP + 52, w: 56, h: 8, fill: { solid: p.mark }, radius: 4 })
      out.push(place(WORDS[d.lang].takeaway, R.label, { x: px + 48, y: TOP + 84, w: pw - 96, lines: 1, color: p.accent, caps: true, name: 'label' }).item)
      out.push(place(str(s.takeaway), R.head, { x: px + 48, y: TOP + 140, w: pw - 96, lines: 7, color: p.ink, accent: p.accent, name: 'head', balanced: false }, (r) => d.problem(`${at}.slots.takeaway`, r)).item)
      return content(out, str(s.title))
    }
    case 'table': {
      const out = head(d, str(s.title), at)
      const noteH = s.note ? 56 : 0
      const tb = layoutTable(d, s.table as TableValue, { x: X0, y: TOP, w: CW, maxH: BOTTOM - TOP - noteH }, `${at}.slots.table`)
      out.push(tb.item)
      if (s.note) out.push(place(str(s.note), R.small, { x: X0, y: TOP + tb.h + 24, w: CW, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.slots.note`, r)).item)
      return content(out, str(s.title))
    }
    default:
      // never reached: the schema refuses unknown layouts before layout
      return content([], sl.layout)
  }
}

export interface S1Out extends Rendered { issues: { path: string; reason: string }[] }

export const S1_ENGINE: Template<SlidesContent, S1Out> = {
  id: 'S1', version: 1, kind: 'slides',
  layout(c: SlidesContent, o?: LayoutOptions): S1Out {
    const pal = paletteOf(o?.tokens)
    // measured for the deck's face (text.ts measuredIn): a wider brand font steps down or wraps, never out of its box
    return measuredIn(pal.font, () => {
      const d = new Deck(pal, langOf(c), c.slides.length)
      let section = 0
      const slides = c.slides.map((sl, i) => slide(d, sl, i, sl.layout === 'section' ? ++section : section))
      return { slides, font: d.pal.font, issues: d.issues }
    })
  },
  problems: (out) => out.issues,
}

export const S1: ArtifactTemplate = {
  id: 'S1', version: 1, kind: 'slides',
  name: { ko: '보고·발표', en: 'Report / pitch deck', ja: '報告・発表', zh: '报告·演示', es: 'Informe / presentación', id: 'Laporan / presentasi' },
  use: 'a report or a pitch deck: a cover, an agenda, section dividers, bullet points, two columns, a chart with its key takeaway, a table and a closing slide. Put *stars* around a key phrase in a title or a takeaway to set it in the brand colour.',
  order: { first: ['cover'], last: ['closing'], max: 30 },
  layouts: S1_LAYOUTS,
  engine: S1_ENGINE as unknown as Template<SlidesContent, Rendered>,
}
