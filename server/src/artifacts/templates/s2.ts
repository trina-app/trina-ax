// S2 KPI·데이터 (KPI / data deck), a built-in slide template of the artifacts design (§3.3, §11 PR 12; decision
// docs/decisions/20261210-artifacts-templates-rest.md). An original design on the brand kit's tokens for decks that
// lead with numbers: a cover and a closing slide on the cover colour with rising bars in the corner (S1 has rings),
// content slides with the cover's eyebrow over the title, and numbers set large in the brand colour. Layouts: cover,
// big-number (one number, its change and what it means), chart (the takeaway on the left, the chart on the right),
// table, comparison (two numbers side by side and, when both are numbers in one unit, their difference) and closing.
// Every layout lays its slots out on the engine's display list (preview, PowerPoint with native tables and charts,
// PDF); what does not fit is a problem with its exact path.
import type { Item, Page, Rendered } from '../engine/display'
import type { LayoutOptions, Template } from '../engine/template'
import { measuredIn, width as textW, type Role } from '../engine/text'
import type { ArtifactTemplate, ChartValue, Layout, NumberValue, SlidesContent, TableValue } from '../model'
import { bound, drawChart, fmt } from './chart'
import { BOTTOM, CW, Deck, R, TOP, WORDS, X0, X1, footer, head, langOf, logoItem, page, place } from './kit'
import { layoutTable } from './table'
import { alpha, paletteOf } from './theme'

/** the left column of the chart slide (its takeaway) and the right panel of the big-number slide */
const TAKE_W = 520
const PANEL_W = 564
const CARD_GAP = 160
const CARD_W = (CW - CARD_GAP) / 2

export const S2_LAYOUTS: Record<string, Layout> = {
  cover: { slots: {
    eyebrow: { t: 'text', max: 40, role: 'label', w: 1300, optional: true },
    title: { t: 'text', max: 60, role: 'display', w: 1300, lines: 2 },
    subtitle: { t: 'text', max: 120, role: 'head', w: 1300, lines: 2, optional: true },
    meta: { t: 'text', max: 80, role: 'body', w: 1100, optional: true },
  } },
  'big-number': { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    stat: { t: 'number' },
    context: { t: 'text', max: 180, role: 'body', w: PANEL_W - 96, lines: 7 },
    source: { t: 'text', max: 100, role: 'small', w: 1000, optional: true },
  } },
  chart: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    takeaway: { t: 'text', max: 140, role: 'head', w: TAKE_W, lines: 7 },
    chart: { t: 'chart', types: ['bar', 'line', 'donut', 'stacked'], series: [1, 4], points: [2, 12] },
    source: { t: 'text', max: 100, role: 'small', w: CW - TAKE_W - 64, optional: true },
  } },
  table: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    table: { t: 'table', cols: [2, 6], rows: [1, 8] },
    note: { t: 'text', max: 120, role: 'small', w: CW, optional: true },
  } },
  comparison: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    left: { t: 'number' },
    right: { t: 'number' },
    leftNote: { t: 'text', max: 80, role: 'body', w: CARD_W - 96, lines: 2, optional: true },
    rightNote: { t: 'text', max: 80, role: 'body', w: CARD_W - 96, lines: 2, optional: true },
    takeaway: { t: 'text', max: 100, role: 'head', w: CW, optional: true },
  } },
  closing: { slots: {
    title: { t: 'text', max: 40, role: 'closing', w: 1400, lines: 2 },
    subtitle: { t: 'text', max: 120, role: 'body', w: 1400, lines: 2, optional: true },
    contact: { t: 'text', max: 80, role: 'body', w: 1400, optional: true },
  } },
}

/** S2's own type roles: the one big number, a comparison's numbers, their units */
const SR = {
  hero: { size: 240, min: 180, weight: 800, tracking: -0.05, lh: 1 },
  pair: { size: 152, min: 120, weight: 800, tracking: -0.045, lh: 1 },
  unit: { size: 56, min: 48, weight: 700, tracking: -0.02, lh: 1.1 },
  delta: { size: 30, min: 28, weight: 700, tracking: 0, lh: 1.2 },
} satisfies Record<string, Role>

type S = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const valueText = (v: NumberValue) => (typeof v.value === 'number' ? fmt(bound(v.value)) : v.value)
/** "+12%", "▲ 3", "-4.1%p" → its direction */
const directionOf = (delta: string): 'up' | 'down' | null => (/^\s*[+▲↑]/.test(delta) ? 'up' : /^\s*[-−▼↓]/.test(delta) ? 'down' : null)

/** Rising bars in the bottom right corner (the cover's and the closing slide's mark), one editable group. */
function bars(color: string): Item[] {
  const hs = [150, 230, 190, 320, 420, 560]
  return hs.map((h, i) => ({ t: 'rect' as const, x: 1236 + i * 104, y: 1080 - h, w: 68, h: h + 24, fill: { solid: alpha(color, 0.08 + i * 0.035) }, radius: 16 }))
}

/** A change as a pill in its direction's colour (up green, down red, else neutral), from x at y; returns its items
 * and width. */
function deltaPill(d: Deck, delta: string, x: number, y: number, at: string): { items: Item[]; w: number } {
  const p = d.pal
  const dir = directionOf(delta)
  const tone = dir === 'up' ? p.status['on-track'] : dir === 'down' ? p.status.late : null
  const label = `${dir === 'up' ? '▲ ' : dir === 'down' ? '▼ ' : ''}${delta.replace(/^\s*[▲▼↑↓]\s*/, '')}`
  const tw = Math.ceil(textW(label, SR.delta.size, 700, 0) * 1.12) + 4
  const w = tw + 48
  const t = place(label, SR.delta, { x: x + 24, y: y + 13, w: tw, lines: 1, color: tone ? tone.text : p.muted, tabular: true, name: 'label' }, (r) => d.problem(at, r))
  return { items: [{ t: 'rect', x, y, w, h: 62, fill: { solid: tone ? tone.fill : p.panel }, radius: 31 }, t.item], w }
}

/** A number: its value (and unit) in `role` from (x, y), at most w wide; returns the items and the value's height. */
function bigNumber(d: Deck, v: NumberValue, role: Role, o: { x: number; y: number; w: number; color: string; at: string }): { items: Item[]; h: number } {
  const p = d.pal
  const vt = valueText(v)
  const unitW = v.unit ? Math.ceil(textW(v.unit, SR.unit.size, 700, -0.02) * 1.1) + 20 : 0
  const val = place(vt, role, { x: o.x, y: o.y, w: o.w - unitW, lines: 1, color: o.color, tabular: true, name: 'stat' }, (r) => d.problem(`${o.at}.value`, r))
  const items: Item[] = [val.item]
  if (v.unit) {
    const vw = Math.ceil(textW(vt, val.item.size, role.weight, role.tracking))
    items.push(place(v.unit, SR.unit, { x: o.x + vw + 16, y: o.y + val.h - Math.round(SR.unit.size * 1.25), w: unitW, lines: 1, color: p.muted, name: 'label' }, (r) => d.problem(`${o.at}.unit`, r)).item)
  }
  return { items, h: val.h }
}

function cover(d: Deck, s: S, at: string, closing = false): Item[] {
  const p = d.pal
  const out: Item[] = [...bars(p.onCover)]
  out.push(...logoItem(p, { x: X0, y: 96, w: 280, h: 64, anchor: 'l' }, p.onCover))
  const role = closing ? R.closing : R.display
  const title = place(str(s.title), role, { x: X0, y: 0, w: closing ? 1400 : 1300, lines: 2, color: p.onCover, accent: p.coverDark ? alpha(p.onCover, 0.62) : p.accent, name: 'title' }, (r) => d.problem(`${at}.slots.title`, r))
  const eyebrow = !closing && s.eyebrow ? place(str(s.eyebrow), R.label, { x: X0, y: 0, w: 1300, lines: 1, color: p.onCoverMuted, caps: true, name: 'label' }) : null
  const sub = s.subtitle ? place(str(s.subtitle), closing ? R.body : R.head, { x: X0, y: 0, w: closing ? 1400 : 1300, lines: 2, color: p.onCoverMuted, name: 'body' }, (r) => d.problem(`${at}.slots.subtitle`, r)) : null
  // the block from a little above the middle: the eyebrow over a short rule, the title, the subtitle
  const blockH = (eyebrow ? eyebrow.h + 24 : 0) + title.h + (sub ? 36 + sub.h : 0)
  let y = Math.round(Math.max(220, 500 - blockH / 2))
  if (eyebrow) {
    out.push({ t: 'rect', x: X0, y: y + Math.round(eyebrow.h / 2) - 3, w: 40, h: 6, fill: { solid: alpha(p.onCover, 0.9) }, radius: 3 })
    eyebrow.item.x = X0 + 60; eyebrow.item.y = y; out.push(eyebrow.item); y += eyebrow.h + 24
  }
  title.item.y = y; out.push(title.item); y += title.h
  if (sub) { sub.item.y = y + 36; out.push(sub.item) }
  const meta = closing ? str(s.contact) : str(s.meta)
  if (meta) out.push(place(meta, R.body, { x: X0, y: 932, w: closing ? 1400 : 1100, lines: 1, color: p.onCoverMuted, name: 'note' }, (r) => d.problem(`${at}.slots.${closing ? 'contact' : 'meta'}`, r)).item)
  if (p.footer.confidential) {
    const t = place(WORDS[d.lang].confidential, R.foot, { x: X1 - 300, y: 108, w: 300, lines: 1, color: p.onCover, align: 'r', name: 'footer' })
    t.item.weight = 700
    out.push(t.item)
  }
  return out
}

function slide(d: Deck, sl: SlidesContent['slides'][number], i: number, kicker: string): Page {
  const p = d.pal
  const s = sl.slots as S
  const at = `slides[${i}]`
  const n = i + 1
  const hd = () => head(d, str(s.title), at, kicker ? { kicker } : {})
  const content = (items: Item[]) => page(d, sl.layout, str(s.title), [...items, ...footer(d, n)], { ground: p.paper, dark: p.dark, notes: sl.notes })
  switch (sl.layout) {
    case 'cover':
      return page(d, 'cover', str(s.title), cover(d, s, at), { ground: p.cover, dark: p.coverDark, notes: sl.notes })
    case 'closing':
      return page(d, 'closing', str(s.title), cover(d, s, at, true), { ground: p.cover, dark: p.coverDark, notes: sl.notes })
    case 'big-number': {
      const out = hd()
      const v = s.stat as NumberValue
      const lw = CW - PANEL_W - 96
      out.push(place(v.label, R.head, { x: X0, y: TOP + 24, w: lw, lines: 1, color: p.muted, name: 'head' }, (r) => d.problem(`${at}.slots.stat.label`, r)).item)
      const num = bigNumber(d, v, SR.hero, { x: X0 - 8, y: TOP + 110, w: lw, color: p.accent, at: `${at}.slots.stat` })
      out.push(...num.items)
      if (v.delta) out.push(...deltaPill(d, v.delta, X0, TOP + 110 + num.h + 48, `${at}.slots.stat.delta`).items)
      if (s.source) out.push(place(`${WORDS[d.lang].source}: ${str(s.source)}`, R.small, { x: X0, y: BOTTOM - 34, w: 1000, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.slots.source`, r)).item)
      const px = X1 - PANEL_W
      out.push({ t: 'rect', x: px, y: TOP, w: PANEL_W, h: BOTTOM - TOP, fill: { solid: p.panel }, radius: 20 })
      out.push({ t: 'rect', x: px + 48, y: TOP + 52, w: 56, h: 8, fill: { solid: p.mark }, radius: 4 })
      out.push(place(WORDS[d.lang].takeaway, R.label, { x: px + 48, y: TOP + 84, w: PANEL_W - 96, lines: 1, color: p.accent, caps: true, name: 'label' }).item)
      out.push(place(str(s.context), R.body, { x: px + 48, y: TOP + 140, w: PANEL_W - 96, lines: 7, color: p.ink, accent: p.accent, name: 'body', balanced: false }, (r) => d.problem(`${at}.slots.context`, r)).item)
      return content(out)
    }
    case 'chart': {
      const out = hd()
      // the takeaway column: a bar, the label, the statement; a hairline between it and the chart
      out.push({ t: 'rect', x: X0, y: TOP + 8, w: 56, h: 8, fill: { solid: p.mark }, radius: 4 })
      out.push(place(WORDS[d.lang].takeaway, R.label, { x: X0, y: TOP + 40, w: TAKE_W, lines: 1, color: p.accent, caps: true, name: 'label' }).item)
      out.push(place(str(s.takeaway), R.head, { x: X0, y: TOP + 96, w: TAKE_W, lines: 7, color: p.ink, accent: p.accent, name: 'head', balanced: false }, (r) => d.problem(`${at}.slots.takeaway`, r)).item)
      const cx = X0 + TAKE_W + 64
      out.push({ t: 'line', x1: cx - 32, y1: TOP, x2: cx - 32, y2: BOTTOM, color: p.line, width: 2 })
      const srcH = s.source ? 52 : 0
      out.push(drawChart(d, s.chart as ChartValue, { x: cx, y: TOP, w: X1 - cx, h: BOTTOM - TOP - srcH }, `${at}.slots.chart`))
      if (s.source) out.push(place(`${WORDS[d.lang].source}: ${str(s.source)}`, R.small, { x: cx, y: BOTTOM - 34, w: X1 - cx, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.slots.source`, r)).item)
      return content(out)
    }
    case 'table': {
      const out = hd()
      const noteH = s.note ? 56 : 0
      const tb = layoutTable(d, s.table as TableValue, { x: X0, y: TOP, w: CW, maxH: BOTTOM - TOP - noteH }, `${at}.slots.table`)
      out.push(tb.item)
      if (s.note) out.push(place(str(s.note), R.small, { x: X0, y: TOP + tb.h + 24, w: CW, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.slots.note`, r)).item)
      return content(out)
    }
    case 'comparison': {
      const out = hd()
      const L = s.left as NumberValue, Rv = s.right as NumberValue
      const cardH = 500
      ;([['left', L, X0, false], ['right', Rv, X0 + CARD_W + CARD_GAP, true]] as const).forEach(([side, v, x, lead]) => {
        out.push({ t: 'rect', x, y: TOP, w: CARD_W, h: cardH, fill: { solid: lead ? alpha(p.mark, p.dark ? 0.16 : 0.08) : p.panel }, radius: 24, ...(lead ? { stroke: { color: p.mark, width: 3 } } : {}) })
        out.push(place(v.label, R.head, { x: x + 48, y: TOP + 48, w: CARD_W - 96, lines: 1, color: lead ? p.accent : p.muted, name: 'head' }, (r) => d.problem(`${at}.slots.${side}.label`, r)).item)
        const num = bigNumber(d, v, SR.pair, { x: x + 44, y: TOP + 128, w: CARD_W - 92, color: lead ? p.accent : p.ink, at: `${at}.slots.${side}` })
        out.push(...num.items)
        let y = TOP + 128 + num.h + 36
        if (v.delta) { out.push(...deltaPill(d, v.delta, x + 48, y, `${at}.slots.${side}.delta`).items); y += 62 + 28 }
        const note = str(s[`${side}Note`])
        if (note) {
          const t = place(note, R.body, { x: x + 48, y, w: CARD_W - 96, lines: 2, color: p.ink, name: 'body' }, (r) => d.problem(`${at}.slots.${side}Note`, r))
          out.push(t.item)
          if (y + t.h > TOP + cardH - 32) d.problem(`${at}.slots.${side}Note`, `the card's text runs ${Math.round(y + t.h - TOP - cardH + 32)} px below it: a shorter note, or no change`)
        }
      })
      // "vs" between the cards
      const vx = X0 + CARD_W + CARD_GAP / 2
      out.push({ t: 'rect', x: vx - 44, y: TOP + cardH / 2 - 44, w: 88, h: 88, fill: { solid: p.paper }, radius: 44, ellipse: true, stroke: { color: p.line, width: 3 } })
      out.push(place('vs', R.head, { x: vx - 44, y: TOP + cardH / 2 - 27, w: 88, lines: 1, color: p.muted, align: 'c', name: 'label' }).item)
      // under the cards: the difference (both numbers in one unit) and the takeaway
      let y = TOP + cardH + 56
      if (typeof L.value === 'number' && typeof Rv.value === 'number' && (L.unit ?? '') === (Rv.unit ?? '')) {
        // both bounded (model.ts CHART_VALUE_MAX), so the difference is finite even for content no schema checked
        const diff = bound(Rv.value) - bound(L.value)
        const txt = `${d.lang === 'ko' ? '차이' : 'Difference'}  ${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${fmt(Math.abs(diff))}${Rv.unit ? `${/^\p{Script=Hangul}/u.test(Rv.unit) ? '' : ' '}${Rv.unit}` : ''}`
        out.push({ t: 'rect', x: X0, y: y + 6, w: 8, h: 44, fill: { solid: p.mark }, radius: 4 })
        out.push(place(txt, R.head, { x: X0 + 32, y, w: CW - 32, lines: 1, color: p.accent, tabular: true, name: 'head' }).item)
        y += 80
      }
      if (s.takeaway) out.push(place(str(s.takeaway), R.head, { x: X0, y, w: CW, lines: 1, color: p.ink, accent: p.accent, name: 'head' }, (r) => d.problem(`${at}.slots.takeaway`, r)).item)
      return content(out)
    }
    default:
      return content([])
  }
}

export interface S2Out extends Rendered { issues: { path: string; reason: string }[] }

export const S2_ENGINE: Template<SlidesContent, S2Out> = {
  id: 'S2', version: 1, kind: 'slides',
  layout(c: SlidesContent, o?: LayoutOptions): S2Out {
    const pal = paletteOf(o?.tokens)
    // measured for the deck's face (text.ts measuredIn): a wider brand font steps down or wraps, never out of its box
    return measuredIn(pal.font, () => {
      const d = new Deck(pal, langOf(c), c.slides.length)
      const kicker = str((c.slides.find((s) => s.layout === 'cover')?.slots as S | undefined)?.eyebrow)
      const slides = c.slides.map((sl, i) => slide(d, sl, i, kicker))
      return { slides, font: d.pal.font, issues: d.issues }
    })
  },
  problems: (out) => out.issues,
}

export const S2: ArtifactTemplate = {
  id: 'S2', version: 1, kind: 'slides',
  name: { ko: 'KPI·데이터', en: 'KPI / data deck', ja: 'KPI・データ', zh: 'KPI·数据', es: 'KPI / datos', id: 'KPI / data' },
  use: 'a deck that leads with numbers: a cover (its eyebrow, e.g. "2026년 11월 KPI", shows over every title), one big number with its change and what it means, a chart with its takeaway, a table, a comparison of two numbers (before / after, plan / actual: the difference is shown when both are numbers in one unit) and a closing slide. Put *stars* around a key phrase in a takeaway to set it in the brand colour.',
  order: { first: ['cover'], last: ['closing'], max: 30 },
  layouts: S2_LAYOUTS,
  engine: S2_ENGINE as unknown as Template<SlidesContent, Rendered>,
}
