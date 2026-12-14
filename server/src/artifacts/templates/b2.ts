// B2 프로젝트 트래커 (project tracker), a built-in dashboard template of the artifacts design (§3.3, §11 PR 12;
// decision docs/decisions/20261210-artifacts-templates-rest.md). One 16:9 page on B1's layout (b1.ts layoutBoard: the
// head with the title, the filters and the logo, rows of tiles on a 4-unit grid, the kit's footer), with a brand stripe
// along the top and its own tiles:
//   kpi         B1's number tile (progress, open tasks, days left)
//   status      a donut of the tasks by state, each slice in its state's colour when its label names one
//   burndown    a line chart; a series named as the plan (계획, 기준, ideal, plan, baseline, target) is drawn dashed
//   tasks       a task table whose state column is shown as chips (예정, 진행 중, 완료, 지연, 주의)
//   milestones  a vertical timeline: the date, a dot in the state's colour on a rail, the milestone, its state
// What does not fit is a problem with its exact path, as in B1.
import type { Item } from '../engine/display'
import { width as textW, type Role } from '../engine/text'
import type { ArtifactTemplate, ChartValue, Layout, PrintRenderer, TableValue } from '../model'
import { boardRenderers, B1_LAYOUTS, type BoardSpec, type TileCtx } from './b1'
import { drawChart, fmt } from './chart'
import { toneOf, type Tone } from './d1'
import { place, type Deck, type Lang } from './kit'
import { layoutTable } from './table'

export const B2_LAYOUTS: Record<string, Layout> = {
  kpi: B1_LAYOUTS.kpi!,
  status: { slots: {
    title: { t: 'text', max: 40 },
    chart: { t: 'chart', types: ['donut'], series: [1, 1], points: [2, 6] },
  } },
  burndown: { slots: {
    title: { t: 'text', max: 40 },
    chart: { t: 'chart', types: ['line'], series: [1, 3], points: [2, 24] },
  } },
  tasks: { slots: {
    title: { t: 'text', max: 40 },
    table: { t: 'table', cols: [3, 6], rows: [1, 10] },
  } },
  milestones: { slots: {
    title: { t: 'text', max: 40 },
    milestones: { t: 'table', cols: [2, 3], rows: [2, 8] },
  } },
}

/** a task's state from a cell's words */
const TASK_WORDS: Record<string, Tone> = {
  'todo': 'todo', 'to do': 'todo', 'not started': 'todo', 'planned': 'todo', '예정': 'todo', '대기': 'todo', '시작 전': 'todo',
  'doing': 'on-track', 'in progress': 'on-track', 'on track': 'on-track', 'on-track': 'on-track', '진행': 'on-track', '진행 중': 'on-track', '진행중': 'on-track', '정상': 'on-track',
  'done': 'done', 'complete': 'done', 'completed': 'done', '완료': 'done',
  'late': 'late', 'delayed': 'late', 'overdue': 'late', '지연': 'late',
  'at risk': 'at-risk', 'at-risk': 'at-risk', 'blocked': 'at-risk', '주의': 'at-risk', '위험': 'at-risk', '보류': 'at-risk',
}
export const taskTone = (v: unknown): Tone | null => (typeof v === 'string' ? TASK_WORDS[v.trim().toLowerCase()] ?? null : null)
const TONE_WORDS: Record<Lang, Record<Tone, string>> = {
  ko: { 'todo': '예정', 'on-track': '진행 중', 'done': '완료', 'late': '지연', 'at-risk': '주의' },
  en: { 'todo': 'To do', 'on-track': 'In progress', 'done': 'Done', 'late': 'Late', 'at-risk': 'At risk' },
}
/** a burndown series that is the plan, drawn dashed */
const PLANNED = /계획|기준|이상적|ideal|plan|baseline|target|목표/i
const WIDTH: Record<string, [number, number]> = { kpi: [1, 1], status: [1, 2], burndown: [2, 4], tasks: [2, 4], milestones: [1, 2] }
const MR = {
  date: { size: 22, min: 20, weight: 700, tracking: 0, lh: 1.3 },
  text: { size: 24, min: 22, weight: 400, tracking: -0.01, lh: 1.35 },
  chip: { size: 20, min: 20, weight: 700, tracking: 0, lh: 1.3 },
} satisfies Record<string, Role>

function tile(t: TileCtx): boolean {
  const { d, s, at, box, items } = t
  const p = d.pal
  switch (t.layout) {
    case 'status': {
      items.push(...statusDonut(d, s.chart as ChartValue, box, `${at}.chart`))
      return true
    }
    case 'burndown': {
      const v = s.chart as ChartValue
      const dashed = v.series.length > 1 ? v.series.map((x) => PLANNED.test(x.name)) : undefined
      items.push(drawChart(d, v, box, `${at}.chart`, { area: !dashed?.some(Boolean), ...(dashed ? { dashed } : {}) }))
      return true
    }
    case 'tasks': {
      const tv = s.table as TableValue
      if (!tv.columns.some((_, c) => tv.rows.some((r) => taskTone(r[c])))) d.problem(`${at}.table`, 'no state column: give each task a state (todo, doing, done, late, at risk / 예정, 진행 중, 완료, 지연, 주의)')
      items.push(layoutTable(d, tv, { x: box.x, y: box.y, w: box.w, maxH: box.h }, `${at}.table`, { compact: true, chip: (v) => { const tone = taskTone(v); return tone ? { word: TONE_WORDS[d.lang][tone], ...toneOf(p, tone) } : null } }).item)
      return true
    }
    case 'milestones':
      items.push(...milestones(d, s.milestones as TableValue, box, `${at}.milestones`))
      return true
    default:
      return false
  }
}

/** The tasks by state: a donut (the total in its middle) over a legend of the states, each with its count; a slice in
 * its state's colour when its label names one. Two legend columns when the tile is short. */
function statusDonut(d: Deck, v: ChartValue, box: { x: number; y: number; w: number; h: number }, at: string): Item[] {
  const p = d.pal
  const n = v.labels.length
  const values = v.series[0]!.values.map((x) => (Number.isFinite(x) ? Math.max(0, x) : 0))
  const colors = v.labels.map((l) => { const tone = taskTone(l); return tone ? toneOf(p, tone).dot : undefined })
  const two = box.h < 320 && n > 2
  const perCol = two ? Math.ceil(n / 2) : n
  const rowH = 36
  const legendH = perCol * rowH
  const chart = drawChart(d, v, { x: box.x, y: box.y, w: box.w, h: Math.max(60, box.h - legendH - 16) }, at, { legend: false, colors })
  const out: Item[] = [chart]
  const pal = (chart.data as { pointColors?: string[] }).pointColors ?? []
  const colW = two ? (box.w - 24) / 2 : box.w
  const top = box.y + box.h - legendH
  v.labels.forEach((label, i) => {
    const col = two ? Math.floor(i / perCol) : 0
    const x = box.x + col * (colW + 24), y = top + (i % perCol) * rowH
    const num = fmt(values[i]!)
    const numW = Math.ceil(textW(num, MR.text.size, 700, 0) * 1.12) + 4
    out.push({ t: 'rect', x, y: y + 9, w: 16, h: 16, fill: { solid: pal[i] ?? p.mark }, radius: 4 })
    out.push(place(label, MR.text, { x: x + 28, y: y + 1, w: Math.max(40, colW - 28 - numW - 8), lines: 1, color: p.ink, name: 'label' }, (r) => d.problem(`${at}.labels[${i}]`, r)).item)
    const t = place(num, MR.text, { x: x + colW - numW, y: y + 1, w: numW, lines: 1, color: p.muted, align: 'r', tabular: true, name: 'label' })
    t.item.weight = 700
    out.push(t.item)
  })
  return out
}

/** The milestones as a vertical timeline in the box: a dot on a rail, then the date (and the state as a chip at the
 * right) over the milestone. */
function milestones(d: Deck, tv: TableValue, box: { x: number; y: number; w: number; h: number }, at: string): Item[] {
  const p = d.pal
  const out: Item[] = []
  const n = tv.rows.length
  const rowH = Math.min(112, box.h / n)
  if (rowH < 60) d.problem(`${at}.rows`, `${n} milestones do not fit the tile (${Math.floor(box.h / 60)} fit): fewer milestones, or a taller tile`)
  const tones = tv.rows.map((r) => r.map(taskTone).find(Boolean) ?? null)
  const railX = box.x + 12
  const textX = railX + 30, textW2 = box.x + box.w - textX
  const lines = rowH >= 100 ? 2 : 1
  const y0 = box.y + 2
  if (n > 1) out.push({ t: 'line', x1: railX, y1: y0 + 16, x2: railX, y2: y0 + rowH * (n - 1) + 16, color: p.line, width: 4, cap: 'round' })
  tv.rows.forEach((r, k) => {
    const y = Math.round(y0 + rowH * k)
    const tone = tones[k]
    const c = tone ? toneOf(p, tone) : null
    const color = c ? c.dot : p.mark
    const filled = tone === 'done' || tone === 'late'
    out.push({ t: 'rect', x: railX - 10, y: y + 6, w: 20, h: 20, fill: { solid: filled ? color : p.dark ? p.panel : p.paper }, radius: 10, ellipse: true, stroke: { color, width: 5 } })
    let chipW = 0
    if (tone && c) {
      const word = TONE_WORDS[d.lang][tone]
      chipW = Math.ceil(textW(word, MR.chip.size, 700, 0) * 1.12) + 28
      out.push({ t: 'rect', x: box.x + box.w - chipW, y: y + 1, w: chipW, h: 32, fill: { solid: c.fill }, radius: 16 })
      out.push(place(word, MR.chip, { x: box.x + box.w - chipW + 14, y: y + 4, w: chipW - 28, lines: 1, color: c.text, name: 'label' }).item)
    }
    out.push(place(String(r[0] ?? ''), MR.date, { x: textX, y: y + 2, w: textW2 - (chipW ? chipW + 10 : 0), lines: 1, color: p.accent, tabular: true, name: 'label' }, (why) => d.problem(`${at}.rows[${k}][0]`, why)).item)
    out.push(place(String(r[1] ?? ''), MR.text, { x: textX, y: y + 36, w: textW2, lines, color: p.ink, name: 'body' }, (why) => d.problem(`${at}.rows[${k}][1]`, why)).item)
  })
  return out
}

export const B2_SPEC: BoardSpec = {
  width: WIDTH,
  tile,
  // a brand stripe along the top: the tracker's mark
  decor: (p) => [{ t: 'rect', x: 0, y: 0, w: 1920, h: 12, fill: { solid: p.mark }, radius: 0 }],
}
export const B2_PRINT: PrintRenderer = boardRenderers(B2_SPEC) as unknown as PrintRenderer

export const B2: ArtifactTemplate = {
  id: 'B2', version: 1, kind: 'dashboard',
  name: { ko: '프로젝트 트래커', en: 'Project tracker', ja: 'プロジェクトトラッカー', zh: '项目跟踪', es: 'Seguimiento de proyecto', id: 'Pelacak proyek' },
  use: 'a one-page project tracker (16:9) under the artifact\'s title and the filters (e.g. ["2026년 12월 2주차", "웹 리뉴얼"]): rows of 4 units, each tile w units wide (kpi 1, status 1–2, burndown 2–4, tasks 2–4, milestones 1–2), tiles fill their row in order. Usual: 4 kpi tiles (진행률, 남은 작업, 지연, 남은 기간), a burndown (w 2: remaining work by week; a second series named "계획" is drawn dashed), a status donut (w 1: labels 예정, 진행 중, 완료, 지연, 주의) and milestones (w 1: columns date, milestone, state). A task view instead: the burndown, the donut and the milestones in one row and tasks under them (w 4: a task table with a state column, ≤ 5 rows). At most 3 rows; a row of KPIs and two rows of charts or tables do not fit one page.',
  layouts: B2_LAYOUTS,
  print: B2_PRINT,
}
