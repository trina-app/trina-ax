// S3 주간 보고 (weekly status), a built-in slide template of the artifacts design (§3.3, §11 PR 4; decision
// docs/decisions/20261209-artifacts-templates-s1-s3.md). An original design on the brand kit's tokens, quieter than
// S1: a cover on the page colour with a brand stripe down the left edge and the week's overall status, content slides
// with "주간 보고 · <week>" over the title, and status colours (on track, at risk, late, done) that always come with
// their word. Layouts: cover, update (done / next / risks), status (a RAG table), timeline, closing.
import type { Item, Page, Rendered } from '../engine/display'
import type { LayoutOptions, Template } from '../engine/template'
import type { ArtifactTemplate, Layout, SlidesContent, StatusValue, TableValue } from '../model'
import { BOTTOM, CW, Deck, R, TOP, WORDS, X0, X1, footer, head, langOf, logoItem, page, place, rings } from './kit'
import { bulletList } from './s1'
import { layoutTable, statusOf } from './table'
import { alpha, paletteOf } from './theme'
import { measuredIn, width as textW } from '../engine/text'

const STATUS: StatusValue[] = ['on-track', 'at-risk', 'late', 'done']

export const S3_LAYOUTS: Record<string, Layout> = {
  cover: { slots: {
    week: { t: 'text', max: 40, role: 'label', w: 1300 },
    title: { t: 'text', max: 50, role: 'display', w: 1300, lines: 2 },
    meta: { t: 'text', max: 80, role: 'body', w: 1100, optional: true },
    overall: { t: 'status', values: STATUS, optional: true },
  } },
  update: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    done: { t: 'bullets', max: 60, items: [1, 6], role: 'body', w: 404, lines: 3 },
    next: { t: 'bullets', max: 60, items: [1, 6], role: 'body', w: 404, lines: 3 },
    risks: { t: 'bullets', max: 60, items: [1, 5], role: 'body', w: 404, lines: 3, optional: true },
  } },
  status: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    table: { t: 'table', cols: [2, 5], rows: [1, 8] },
    note: { t: 'text', max: 120, role: 'small', w: CW, optional: true },
  } },
  timeline: { slots: {
    title: { t: 'text', max: 40, role: 'title', w: 1400 },
    milestones: { t: 'table', cols: [2, 3], rows: [2, 8] },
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

/** A status pill: a tinted rounded box, a dot and the word in the status colour, ending at `right`. */
function pill(d: Deck, st: StatusValue, right: number, y: number, word: string): Item[] {
  const p = d.pal
  const tw = Math.ceil(textW(word, R.cellHead.size, 700, R.cellHead.tracking) * 1.12) + 4
  const w = 24 + 16 + 12 + tw + 24
  const x = right - w
  return [
    { t: 'rect', x, y, w, h: 60, fill: { solid: p.status[st].fill }, radius: 30 },
    { t: 'rect', x: x + 24, y: y + 22, w: 16, h: 16, fill: { solid: p.status[st].dot }, radius: 8, ellipse: true },
    place(word, R.cellHead, { x: x + 52, y: y + 14, w: tw, lines: 1, color: p.status[st].text, name: 'label' }).item,
  ]
}

function cover(d: Deck, s: S, at: string): Item[] {
  const p = d.pal
  const out: Item[] = [{ t: 'rect', x: 0, y: 0, w: 32, h: 1080, fill: { solid: p.mark }, radius: 0 }]
  out.push(...logoItem(p, { x: X0, y: 96, w: 280, h: 64, anchor: 'l' }))
  if (s.overall) out.push(...pill(d, s.overall as StatusValue, X1, 98, `${WORDS[d.lang].overall} · ${WORDS[d.lang].status[s.overall as StatusValue]}`))
  else if (p.footer.confidential) {
    const t = place(WORDS[d.lang].confidential, R.foot, { x: X1 - 300, y: 112, w: 300, lines: 1, color: p.status.late.text, align: 'r', name: 'footer' })
    t.item.weight = 700
    out.push(t.item)
  }
  const kicker = place(`${WORDS[d.lang].weekly} · ${str(s.week)}`, R.label, { x: X0, y: 0, w: 1300, lines: 1, color: p.accent, caps: true, name: 'label' }, (r) => d.problem(`${at}.slots.week`, r))
  const title = place(str(s.title), R.display, { x: X0, y: 0, w: 1300, lines: 2, color: p.ink, accent: p.accent, name: 'title' }, (r) => d.problem(`${at}.slots.title`, r))
  let y = Math.round(Math.max(260, 520 - (kicker.h + 36 + title.h) / 2))
  kicker.item.y = y; out.push(kicker.item); y += kicker.h + 36
  title.item.y = y; out.push(title.item)
  out.push({ t: 'line', x1: X0, y1: 900, x2: X1, y2: 900, color: p.line, width: 2 })
  if (s.meta) out.push(place(str(s.meta), R.body, { x: X0, y: 930, w: 1100, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.slots.meta`, r)).item)
  if (s.overall && p.footer.confidential) {
    const t = place(WORDS[d.lang].confidential, R.foot, { x: X1 - 300, y: 942, w: 300, lines: 1, color: p.status.late.text, align: 'r', name: 'footer' })
    t.item.weight = 700
    out.push(t.item)
  }
  return out
}

function slide(d: Deck, sl: SlidesContent['slides'][number], i: number, week: string): Page {
  const p = d.pal
  const s = sl.slots as S
  const at = `slides[${i}]`
  const n = i + 1
  const kicker = week ? `${WORDS[d.lang].weekly} · ${week}` : WORDS[d.lang].weekly
  const content = (items: Item[]) => page(d, sl.layout, str(s.title), [...items, ...footer(d, n)], { ground: p.paper, dark: p.dark, notes: sl.notes })
  switch (sl.layout) {
    case 'cover':
      return page(d, 'cover', str(s.title), cover(d, s, at), { ground: p.paper, dark: p.dark, notes: sl.notes })
    case 'closing': {
      const out: Item[] = [...rings(alpha(p.onCover, 0.16), [300, 460, 620, 780])]
      out.push(...logoItem(p, { x: X0, y: 96, w: 280, h: 64, anchor: 'l' }, p.onCover))
      const t = place(str(s.title), R.closing, { x: X0, y: 400, w: 1400, lines: 2, color: p.onCover, name: 'title' }, (r) => d.problem(`${at}.slots.title`, r))
      out.push(t.item)
      if (s.subtitle) out.push(place(str(s.subtitle), R.body, { x: X0, y: 400 + t.h + 32, w: 1400, lines: 2, color: p.onCoverMuted, name: 'body' }, (r) => d.problem(`${at}.slots.subtitle`, r)).item)
      if (s.contact) out.push(place(str(s.contact), R.body, { x: X0, y: 932, w: 1400, lines: 1, color: p.onCoverMuted, name: 'note' }, (r) => d.problem(`${at}.slots.contact`, r)).item)
      return page(d, 'closing', str(s.title), out, { ground: p.cover, dark: p.coverDark, notes: sl.notes })
    }
    case 'update': {
      const out = head(d, str(s.title), at, { kicker })
      const gap = 40, colW = (CW - gap * 2) / 3
      const cols: [string, string, string, string[]][] = [
        ['done', WORDS[d.lang].done, p.status['on-track'].dot, list(s.done)],
        ['next', WORDS[d.lang].next, p.mark, list(s.next)],
        ['risks', WORDS[d.lang].risks, p.status['at-risk'].dot, list(s.risks)],
      ]
      cols.forEach(([key, label, dot, items], k) => {
        const x = X0 + k * (colW + gap)
        out.push({ t: 'rect', x, y: TOP, w: colW, h: BOTTOM - TOP, fill: { solid: p.panel }, radius: 20 })
        out.push({ t: 'rect', x: x + 40, y: TOP + 52, w: 18, h: 18, fill: { solid: dot }, radius: 9, ellipse: true })
        out.push(place(label, R.cellHead, { x: x + 72, y: TOP + 44, w: colW - 112, lines: 1, color: p.ink, name: 'label' }).item)
        out.push({ t: 'line', x1: x + 40, y1: TOP + 104, x2: x + colW - 40, y2: TOP + 104, color: p.line, width: 2 })
        if (!items.length) {
          out.push(place(WORDS[d.lang].none, R.body, { x: x + 40, y: TOP + 132, w: colW - 80, lines: 1, color: p.muted, name: 'body' }).item)
          return
        }
        const end = bulletList(d, items, { x: x + 40, y: TOP + 132, w: colW - 80 - 44, lines: 3, gap: 22, color: p.ink, marker: dot, at: `${at}.slots.${key}` }, out)
        if (end > BOTTOM - 36) d.problem(`${at}.slots.${key}`, `the items run ${Math.round(end - BOTTOM + 36)} px below the column: fewer or shorter items`)
      })
      return content(out)
    }
    case 'status': {
      const out = head(d, str(s.title), at, { kicker })
      const tv = s.table as TableValue
      const counts = new Map<StatusValue, number>()
      for (const r of tv.rows) for (const c of r) { const st = statusOf(c); if (st) counts.set(st, (counts.get(st) ?? 0) + 1) }
      if (!counts.size) d.problem(`${at}.slots.table`, 'no status in the table: give each row a status cell, on-track, at-risk, late or done (정상, 주의, 지연, 완료)')
      // the counts above the table, right to left in the order late, at risk, on track, done
      let right = X1
      for (const st of ['done', 'on-track', 'at-risk', 'late'] as StatusValue[]) {
        const k = counts.get(st)
        if (!k) continue
        const items = pill(d, st, right, TOP - 8, `${WORDS[d.lang].status[st]} ${k}`)
        out.push(...items)
        right = (items[0] as { x: number }).x - 16
      }
      const noteH = s.note ? 56 : 0
      const tb = layoutTable(d, tv, { x: X0, y: TOP + 84, w: CW, maxH: BOTTOM - TOP - 84 - noteH }, `${at}.slots.table`, { status: true })
      out.push(tb.item)
      if (s.note) out.push(place(str(s.note), R.small, { x: X0, y: TOP + 84 + tb.h + 24, w: CW, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.slots.note`, r)).item)
      return content(out)
    }
    case 'timeline': {
      const out = head(d, str(s.title), at, { kicker })
      const tv = s.milestones as TableValue
      const rows = tv.rows
      const n0 = rows.length
      const step = (CW - 40) / n0
      const axisY = 560
      const xs = rows.map((_, k) => Math.round(X0 + 20 + step * (k + 0.5)))
      const sts = rows.map((r) => r.map(statusOf).find(Boolean) ?? null)
      const lastDone = sts.reduce<number>((a, st, k) => (st === 'done' ? k : a), -1)
      out.push({ t: 'line', x1: X0, y1: axisY, x2: X1, y2: axisY, color: p.line, width: 6, cap: 'round' })
      if (lastDone >= 0) out.push({ t: 'line', x1: X0, y1: axisY, x2: xs[lastDone]!, y2: axisY, color: p.mark, width: 6, cap: 'round' })
      rows.forEach((r, k) => {
        const x = xs[k]!
        const st = sts[k]
        const w = Math.round(step - 28)
        out.push(place(String(r[0] ?? ''), R.cellHead, { x: x - w / 2, y: axisY - 92, w, lines: 1, color: p.accent, align: 'c', tabular: true, name: 'label' }, (why) => d.problem(`${at}.slots.milestones.rows[${k}][0]`, why)).item)
        const color = st ? (st === 'done' ? p.mark : p.status[st].dot) : p.mark
        const filled = st === 'done' || st === 'late'
        out.push({ t: 'rect', x: x - 18, y: axisY - 18, w: 36, h: 36, fill: { solid: filled ? color : p.paper }, radius: 18, ellipse: true, stroke: { color, width: 6 } })
        const label = place(String(r[1] ?? ''), R.cell, { x: x - w / 2, y: axisY + 52, w, lines: 3, color: p.ink, align: 'c', name: 'body' }, (why) => d.problem(`${at}.slots.milestones.rows[${k}][1]`, why))
        out.push(label.item)
        if (st) out.push(place(WORDS[d.lang].status[st], R.cellHead, { x: x - w / 2, y: axisY + 52 + label.h + 16, w, lines: 1, color: p.status[st].text, align: 'c', name: 'label' }).item)
      })
      if (s.note) out.push(place(str(s.note), R.small, { x: X0, y: BOTTOM - 34, w: CW, lines: 1, color: p.muted, name: 'note' }, (r) => d.problem(`${at}.slots.note`, r)).item)
      return content(out)
    }
    default:
      return content([])
  }
}

export interface S3Out extends Rendered { issues: { path: string; reason: string }[] }

export const S3_ENGINE: Template<SlidesContent, S3Out> = {
  id: 'S3', version: 1, kind: 'slides',
  layout(c: SlidesContent, o?: LayoutOptions): S3Out {
    const pal = paletteOf(o?.tokens)
    // measured for the deck's face (text.ts measuredIn): a wider brand font steps down or wraps, never out of its box
    return measuredIn(pal.font, () => {
      const d = new Deck(pal, langOf(c), c.slides.length)
      const week = str((c.slides.find((s) => s.layout === 'cover')?.slots as S | undefined)?.week)
      const slides = c.slides.map((sl, i) => slide(d, sl, i, week))
      return { slides, font: d.pal.font, issues: d.issues }
    })
  },
  problems: (out) => out.issues,
}

export const S3: ArtifactTemplate = {
  id: 'S3', version: 1, kind: 'slides',
  name: { ko: '주간 보고', en: 'Weekly status', ja: '週次報告', zh: '周报', es: 'Informe semanal', id: 'Laporan mingguan' },
  use: 'a weekly status report: a cover with the week and its overall status, done / next / risks, a status table (a status cell per row: on-track, at-risk, late or done), a timeline of milestones (columns: date, milestone, status?) and a closing slide.',
  order: { first: ['cover'], last: ['closing'], max: 20 },
  layouts: S3_LAYOUTS,
  engine: S3_ENGINE as unknown as Template<SlidesContent, Rendered>,
}
