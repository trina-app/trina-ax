// A chart slot drawn into its box (artifacts PR 4; docs/design/artifacts.md §8 "Charts in the preview"): the picture
// the preview and the PDF show, made of the engine's plain items, and the data the PowerPoint file writes as a native
// chart (engine/chart-xml.ts) on the same scale. The look follows shadcn/ui's chart pattern for Recharts: dashed light
// horizontal gridlines and no axis lines, muted tick labels, bars with rounded ends and a small gap within a group,
// a 3 px line with white-ringed dots, a donut with a gap between slices and its total in the middle, and a legend of
// small rounded squares. Kinds: bar (grouped), stacked, line, donut. Tick and category labels are fitted like every
// other text; one that does not fit is a problem with its path.
import { mix } from '@mycel/shared/colour'
import type { ChartItem, Drawn } from '../engine/display'
import { width } from '../engine/text'
import { CHART_VALUE_MAX, isStandInChart, STAND_IN, type ChartValue } from '../model'
import { R, WORDS, place, type Deck } from './kit'
import { alpha, type Palette } from './theme'

/** a number as a tick or a total shows it: thousands separated, at most 2 decimals */
/** a number as `fmt` shows it: at most 2 decimals, and never "-0" */
export const round2 = (v: number) => Math.round(v * 100) / 100 || 0
export function fmt(v: number): string {
  const r = round2(v)
  return r.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** A nice axis from `lo` to `hi` (0 always on it) in about `n` steps. */
export function niceAxis(lo: number, hi: number, n = 4): { min: number; max: number; step: number } {
  // the schema keeps values within ±1e15 (model.ts CHART_VALUE_MAX); this stays finite for anything else too: a span
  // that is not finite or too small for a power of ten is drawn as 0..1
  const ok = (v: number) => Number.isFinite(v) && Math.abs(v) <= 1e300
  const min0 = ok(lo) ? Math.min(0, lo) : 0, max0 = ok(hi) ? Math.max(0, hi) : 0
  const span = max0 - min0
  const raw = Number.isFinite(span) && span > 1e-9 ? span / n : 1 / n
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag
  if (!(Number.isFinite(step) && step > 0)) return { min: 0, max: 1, step: 0.25 }
  if (span <= 1e-9 || !Number.isFinite(span)) return { min: 0, max: 1, step: 0.25 }
  return { min: Math.floor(min0 / step) * step, max: Math.ceil(max0 / step) * step || step, step }
}

/** a bar with rounded ends on its outer side (up for a positive value, down for a negative one) */
function bar(x: number, y0: number, y1: number, w: number, r: number, color: string, round: boolean): Drawn {
  const top = Math.min(y0, y1), bot = Math.max(y0, y1), h = bot - top
  const rr = round ? Math.min(r, w / 2, h) : 0
  const up = y1 <= y0
  if (!rr) return { t: 'rect', x, y: top, w, h, fill: { solid: color }, radius: 0 }
  const k = 0.5523 * rr
  const d = up
    ? `M ${x} ${bot} L ${x} ${top + rr} C ${x} ${top + rr - k} ${x + rr - k} ${top} ${x + rr} ${top} L ${x + w - rr} ${top} C ${x + w - rr + k} ${top} ${x + w} ${top + rr - k} ${x + w} ${top + rr} L ${x + w} ${bot} Z`
    : `M ${x} ${top} L ${x + w} ${top} L ${x + w} ${bot - rr} C ${x + w} ${bot - rr + k} ${x + w - rr + k} ${bot} ${x + w - rr} ${bot} L ${x + rr} ${bot} C ${x + rr - k} ${bot} ${x} ${bot - rr + k} ${x} ${bot - rr} Z`
  return { t: 'path', d, fill: color, role: 'bar' }
}

/** an arc of a ring from angle a0 to a1 (radians, 0 at 12 o'clock, clockwise) as cubic pieces of at most 90° */
function ringSlice(cx: number, cy: number, R0: number, r0: number, a0: number, a1: number): string {
  const pt = (r: number, a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const
  const arc = (r: number, from: number, to: number) => {
    const parts: string[] = []
    const n = Math.max(1, Math.ceil(Math.abs(to - from) / (Math.PI / 2)))
    const step = (to - from) / n
    for (let i = 0; i < n; i++) {
      const s = from + i * step, e = s + step
      const k = (4 / 3) * Math.tan((e - s) / 4) * r
      const [x1, y1] = pt(r, s), [x2, y2] = pt(r, e)
      const c1 = [x1 + k * Math.cos(s), y1 + k * Math.sin(s)], c2 = [x2 - k * Math.cos(e), y2 - k * Math.sin(e)]
      parts.push(`C ${r2(c1[0]!)} ${r2(c1[1]!)} ${r2(c2[0]!)} ${r2(c2[1]!)} ${r2(x2)} ${r2(y2)}`)
    }
    return parts.join(' ')
  }
  const [ox, oy] = pt(R0, a0), [ix, iy] = pt(r0, a1)
  return `M ${r2(ox)} ${r2(oy)} ${arc(R0, a0, a1)} L ${r2(ix)} ${r2(iy)} ${arc(r0, a1, a0)} Z`
}
const r2 = (n: number) => Math.round(n * 100) / 100

/** A value as the schema bounds it (model.ts CHART_VALUE_MAX), so a layout called on unchecked content never draws NaN
 * or Infinity either. */
export const bound = (x: number) => (Number.isFinite(x) ? Math.max(-CHART_VALUE_MAX, Math.min(CHART_VALUE_MAX, x)) : 0)

export interface ChartOpts {
  /** a line chart with a soft fill under each line (the dashboard's trend, artifacts PR 10); off for the slides */
  area?: boolean
  /** a donut's slice colours by point (absent or undefined: the series colours); B2's status donut */
  colors?: (string | undefined)[]
  /** line series drawn dashed, thinner and without dots (B2's planned burndown); off for the slides */
  dashed?: boolean[]
  /** false: a donut alone, centred in its box, with no legend (B2 draws its own under it) */
  legend?: false
}

/** A chart whose values are hidden (a sheet dashboard's stand-in, isStandInChart): an empty box with a dash, no axis,
 * no line, no legend. The same in the page, the phone page and the PDF. */
function emptyChart(d: Deck, v: ChartValue, box: { x: number; y: number; w: number; h: number }): ChartItem {
  const p = d.pal
  const draw: Drawn[] = [{ t: 'rect', x: box.x, y: box.y, w: box.w, h: box.h, fill: { solid: alpha(p.ink, p.dark ? 0.04 : 0.025) }, radius: 12, stroke: { color: p.line, width: 2, dash: [10, 8] } }]
  draw.push(place(STAND_IN, R.title, { x: box.x, y: r2(box.y + box.h / 2 - 32), w: box.w, lines: 1, color: p.muted, align: 'c', name: 'stat' }).item)
  return { t: 'chart', x: box.x, y: box.y, w: box.w, h: box.h, data: { type: v.type, labels: v.labels, series: v.series.map((s, i) => ({ name: s.name, color: p.series[i % p.series.length]!, values: s.values })), muted: p.muted, grid: p.line, ink: p.ink, size: R.tick.size }, draw, role: 'chart' }
}

/** The chart in its box; problems go to `at` (the slot's path). */
export function drawChart(d: Deck, v: ChartValue, box: { x: number; y: number; w: number; h: number }, at: string, o: ChartOpts = {}): ChartItem {
  if (isStandInChart(v)) return emptyChart(d, v, box)
  const p = d.pal
  const draw: Drawn[] = []
  const series = v.series.map((s, i) => ({ ...s, values: s.values.map(bound), color: p.series[i % p.series.length]! }))
  const tickColor = p.muted
  const grid = p.line
  const legendH = series.length > 1 && v.type !== 'donut' ? 56 : 0

  if (v.type === 'donut') {
    const vals = series[0]!.values.map((x) => Math.max(0, x))
    const total = vals.reduce((a, b) => a + b, 0) || 1
    const colors = v.labels.map((_, i) => o.colors?.[i] ?? donutColor(d, i))
    const alone = o.legend === false
    const R0 = alone ? Math.max(8, Math.min(box.h / 2 - 4, box.w / 2 - 4)) : Math.min(box.h / 2 - 8, box.w * 0.3), r0 = R0 * 0.62
    const cx = alone ? box.x + box.w / 2 : box.x + R0 + 8, cy = box.y + box.h / 2
    const gap = vals.filter((x) => x > 0).length > 1 ? 0.012 : 0
    let a = 0
    vals.forEach((x, i) => {
      const sweep = (x / total) * Math.PI * 2
      if (sweep > gap * 2) draw.push({ t: 'path', d: ringSlice(cx, cy, R0, r0, a + gap, a + sweep - gap), fill: colors[i]!, role: 'slice' })
      a += sweep
    })
    draw.push(place(fmt(total), R.title, { x: cx - r0, y: cy - 52, w: r0 * 2, lines: 1, color: p.ink, align: 'c', tabular: true, name: 'stat' }).item)
    draw.push(place(WORDS[d.lang].total, R.tick, { x: cx - r0, y: cy + 26, w: r0 * 2, lines: 1, color: tickColor, align: 'c', name: 'label' }).item)
    // the legend on the right: a square, the label, its share
    if (alone) return { t: 'chart', x: box.x, y: box.y, w: box.w, h: box.h, data: { type: 'donut', labels: v.labels, series: series.map((s) => ({ name: s.name, color: s.color, values: s.values })), muted: tickColor, grid, ink: p.ink, size: R.tick.size, pointColors: colors }, draw, role: 'chart' }
    const lx = cx + R0 + 64, lw = box.x + box.w - lx
    const rowH = Math.min(64, (box.h - 16) / v.labels.length)
    let ly = cy - (rowH * v.labels.length) / 2
    v.labels.forEach((label, i) => {
      draw.push({ t: 'rect', x: lx, y: ly + rowH / 2 - 9, w: 18, h: 18, fill: { solid: colors[i]! }, radius: 5 })
      const pct = `${Math.round((vals[i]! / total) * 1000) / 10}%`
      const pw = 120
      draw.push(place(label, R.cell, { x: lx + 36, y: ly + rowH / 2 - 20, w: Math.max(80, lw - 36 - pw), lines: 1, color: p.ink, name: 'label' }, (r) => d.problem(`${at}.labels[${i}]`, r)).item)
      draw.push(place(pct, R.cell, { x: lx + lw - pw, y: ly + rowH / 2 - 20, w: pw, lines: 1, color: tickColor, align: 'r', tabular: true, name: 'label' }).item)
      ly += rowH
    })
    return { t: 'chart', x: box.x, y: box.y, w: box.w, h: box.h, data: { type: 'donut', labels: v.labels, series: series.map((s) => ({ name: s.name, color: s.color, values: s.values })), muted: tickColor, grid, ink: p.ink, size: R.tick.size, pointColors: colors }, draw, role: 'chart' }
  }

  // axes: stacked sums per point, else every value
  const all = v.type === 'stacked'
    ? v.labels.flatMap((_, k) => [series.reduce((a, s) => a + Math.max(0, s.values[k]!), 0), series.reduce((a, s) => a + Math.min(0, s.values[k]!), 0)])
    : series.flatMap((s) => s.values)
  const axis = niceAxis(Math.min(...all), Math.max(...all))
  const ticks: number[] = []
  for (let t = axis.min; t <= axis.max + axis.step / 1e6; t += axis.step) ticks.push(Math.round(t * 1e9) / 1e9)
  const tickW = Math.ceil(Math.max(...ticks.map((t) => width(fmt(t), R.tick.size, 400, 0)))) + 20
  const plot = { x: box.x + tickW, y: box.y + 16, w: box.w - tickW, h: box.h - 16 - 56 - legendH }
  const yOf = (val: number) => plot.y + plot.h - ((val - axis.min) / (axis.max - axis.min)) * plot.h
  for (const t of ticks) {
    const y = r2(yOf(t))
    draw.push({ t: 'line', x1: plot.x, y1: y, x2: plot.x + plot.w, y2: y, color: grid, width: 2, dash: [8, 8] })
    draw.push(place(fmt(t), R.tick, { x: box.x, y: y - 15, w: tickW - 16, lines: 1, color: tickColor, align: 'r', tabular: true, name: 'label' }).item)
  }
  const n = v.labels.length
  const gw = plot.w / n
  // category labels under the plot: two lines at most, as wide as a group
  v.labels.forEach((label, k) => {
    draw.push(place(label, R.tick, { x: r2(plot.x + k * gw + 4), y: plot.y + plot.h + 14, w: r2(gw - 8), lines: 2, color: tickColor, align: 'c', name: 'tick' }, (r) => d.problem(`${at}.labels[${k}]`, r)).item)
  })
  const zero = yOf(0)
  if (v.type === 'line') {
    if (o.area) {
      // under every line first, so no fill covers another series' line or dots
      const base = r2(Math.min(plot.y + plot.h, Math.max(plot.y, zero)))
      for (const [si, s] of series.entries()) {
        if (o.dashed?.[si]) continue
        const pts = s.values.map((val, k) => [r2(plot.x + gw * (k + 0.5)), r2(yOf(val))] as const)
        draw.push({ t: 'path', d: `M ${pts[0]![0]} ${base} L ${pts.map(([x, y]) => `${x} ${y}`).join(' L ')} L ${pts.at(-1)![0]} ${base} Z`, fill: alpha(s.color, series.length > 1 ? 0.1 : 0.16), role: 'area' })
      }
    }
    for (const [si, s] of series.entries()) {
      const pts = s.values.map((val, k) => [r2(plot.x + gw * (k + 0.5)), r2(yOf(val))] as const)
      if (o.dashed?.[si]) {
        draw.push({ t: 'path', d: `M ${pts.map(([x, y]) => `${x} ${y}`).join(' L ')}`, stroke: { color: s.color, width: 4, dash: [16, 12], cap: 'butt', join: 'round' }, role: 'line' })
        continue
      }
      draw.push({ t: 'path', d: `M ${pts.map(([x, y]) => `${x} ${y}`).join(' L ')}`, stroke: { color: s.color, width: 6, cap: 'round', join: 'round' }, role: 'line' })
      for (const [x, y] of pts) draw.push({ t: 'rect', x: x - 9, y: y - 9, w: 18, h: 18, fill: { solid: s.color }, radius: 9, ellipse: true, stroke: { color: p.paper, width: 4 } })
    }
  } else if (v.type === 'stacked') {
    const bw = Math.min(gw * 0.56, 120)
    v.labels.forEach((_, k) => {
      let up = 0, down = 0
      const x = r2(plot.x + gw * k + (gw - bw) / 2)
      const lastUp = series.map((s) => s.values[k]!).reduce((last, val, i) => (val > 0 ? i : last), -1)
      const lastDown = series.map((s) => s.values[k]!).reduce((last, val, i) => (val < 0 ? i : last), -1)
      series.forEach((s, i) => {
        const val = s.values[k]!
        if (!val) return
        const from = val > 0 ? up : down, to = from + val
        if (val > 0) up = to; else down = to
        draw.push(bar(x, r2(yOf(from)), r2(yOf(to)), r2(bw), 8, s.color, i === (val > 0 ? lastUp : lastDown)))
      })
    })
  } else {
    const inner = Math.min(gw * 0.7, series.length * 96)
    const gap = series.length > 1 ? 8 : 0
    const bw = (inner - gap * (series.length - 1)) / series.length
    v.labels.forEach((_, k) => {
      series.forEach((s, i) => {
        const val = s.values[k]!
        if (!val) return
        const x = r2(plot.x + gw * k + (gw - inner) / 2 + i * (bw + gap))
        draw.push(bar(x, r2(zero), r2(yOf(val)), r2(bw), 8, s.color, true))
      })
    })
  }
  if (axis.min < 0) draw.push({ t: 'line', x1: plot.x, y1: r2(zero), x2: plot.x + plot.w, y2: r2(zero), color: alpha(p.ink, 0.5), width: 2 })
  if (legendH) {
    // centred under the labels: a rounded square and the series name each
    const items = series.map((s) => ({ s, w: 18 + 12 + Math.ceil(width(s.name, R.tick.size, 400, 0)) }))
    const total = items.reduce((a, b) => a + b.w, 0) + 40 * (items.length - 1)
    let lx = r2(plot.x + (plot.w - total) / 2)
    const ly = box.y + box.h - legendH + 16
    items.forEach(({ s, w }, i) => {
      draw.push({ t: 'rect', x: lx, y: ly + 6, w: 18, h: 18, fill: { solid: s.color }, radius: 5 })
      draw.push(place(s.name, R.tick, { x: lx + 30, y: ly, w: Math.max(40, w - 30 + 8), lines: 1, color: p.ink, name: 'label' }, (r) => d.problem(`${at}.series[${i}].name`, r)).item)
      lx += w + 40
    })
  }
  return {
    t: 'chart', x: box.x, y: box.y, w: box.w, h: box.h,
    data: { type: v.type, labels: v.labels, series: series.map((s) => ({ name: s.name, color: s.color, values: s.values })), muted: tickColor, grid, ink: p.ink, size: R.tick.size, axis },
    draw, role: 'chart',
  }
}

/** a donut's slice colours: the series colours, then lighter steps of the brand */
function donutColor(d: Deck, i: number): string { return donutColorOf(d.pal, i) }
/** a donut's i-th slice colour in the palette (the preview's, the PDF's, PowerPoint's and Word's: d1-docx.ts) */
export function donutColorOf(p: Palette, i: number): string {
  if (i < p.series.length) return p.series[i]!
  const base = p.series[i % p.series.length]!
  return mix(base, p.paper, 0.35 + 0.1 * Math.floor(i / p.series.length))
}

/** A breakdown as horizontal bars (the dashboard's breakdown tile, artifacts PR 10): one row a label, its name on the
 * left (fitted to one line; a name too long is a problem with its path), a track and a bar in the series colour from
 * zero on a nice axis (the same bounds and niceAxis as the column chart), the value on the right. One series; negative
 * values are drawn by the column chart instead (drawChart), which has a zero line. */
export function drawBars(d: Deck, v: ChartValue, box: { x: number; y: number; w: number; h: number }, at: string): ChartItem {
  if (isStandInChart(v)) return emptyChart(d, v, box)
  const p = d.pal
  const s0 = v.series[0]!
  const values = s0.values.map(bound)
  if (values.some((x) => x < 0) || v.series.length !== 1) return drawChart(d, { ...v, type: 'bar' }, box, at)
  const draw: Drawn[] = []
  const color = p.series[0]!
  const track = alpha(p.ink, p.dark ? 0.1 : 0.06)
  const axis = niceAxis(0, Math.max(...values))
  const n = v.labels.length
  const rowH = Math.min(84, box.h / n)
  const barH = Math.max(14, Math.min(28, Math.round(rowH * 0.36)))
  // the names' column as wide as the widest name (at most a third of the box), so the bars get the rest
  const labelW = Math.min(Math.round(box.w / 3), Math.ceil(Math.max(...v.labels.map((l) => width(l, R.cell.size, 400, R.cell.tracking))) * 1.1) + 8)
  const valueW = Math.max(72, Math.ceil(Math.max(...values.map((x) => width(fmt(x), R.cell.size, 700, 0)))) + 16)
  const trackX = box.x + labelW + 24, trackW = box.w - labelW - 24 - valueW - 16
  let y = box.y + (box.h - rowH * n) / 2
  v.labels.forEach((label, k) => {
    const mid = y + rowH / 2
    draw.push(place(label, R.cell, { x: box.x, y: r2(mid - 20), w: labelW, lines: 1, color: p.ink, name: 'label' }, (r) => d.problem(`${at}.labels[${k}]`, r)).item)
    draw.push({ t: 'rect', x: trackX, y: r2(mid - barH / 2), w: trackW, h: barH, fill: { solid: track }, radius: barH / 2 })
    const w = r2((values[k]! / axis.max) * trackW)
    if (w > 0) draw.push({ t: 'rect', x: trackX, y: r2(mid - barH / 2), w: Math.max(barH, w), h: barH, fill: { solid: color }, radius: barH / 2 })
    const val = place(fmt(values[k]!), R.cell, { x: box.x + box.w - valueW, y: r2(mid - 20), w: valueW, lines: 1, color: p.ink, align: 'r', tabular: true, name: 'label' })
    val.item.weight = 700
    draw.push(val.item)
    y += rowH
  })
  return {
    t: 'chart', x: box.x, y: box.y, w: box.w, h: box.h,
    data: { type: 'bar', labels: v.labels, series: [{ name: s0.name, color, values }], muted: p.muted, grid: p.line, ink: p.ink, size: R.tick.size, axis },
    draw, role: 'chart',
  }
}
