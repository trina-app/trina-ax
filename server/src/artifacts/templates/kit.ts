// What the built-in slide templates (S1 보고·발표, S3 주간 보고) share (artifacts PR 4): the page grid, the type roles
// on top of the engine's (engine/text.ts), placing a fitted text, the chrome of a content slide (title, logo, footer,
// page number, the "대외비" mark), the fixed words in Korean or English, and the layout's problems. Every text is broken
// here by the engine's fitter (keep-all in Hangul, 10 % room for a substitute face), never by a viewer; a text that
// does not fit its box is drawn anyway (one size down, more lines) and reported as a problem with its exact path, so
// the AI shortens it and nothing is saved until it fits (docs/design/artifacts.md §4.2).
import { ROLES, fitText, labelCase, marked, perLine, type Role } from '../engine/text'
import type { Item, Page, TextItem } from '../engine/display'
import type { LayoutProblem } from '../engine/template'
import type { SlidesContent } from '../model'
import { alpha, type Palette } from './theme'

/** the page's margins on the 1920 × 1080 grid */
export const X0 = 128
export const X1 = 1792
export const CW = X1 - X0
/** where content starts under a content slide's title, and where it must end above the footer */
export const TOP = 264
export const BOTTOM = 948

/** roles the templates add to the engine's scale */
export const R = {
  ...ROLES,
  cell: { size: 28, min: 24, weight: 400, tracking: -0.01, lh: 1.4 },
  cellHead: { size: 24, min: 22, weight: 700, tracking: 0, lh: 1.35 },
  tick: { size: 22, min: 20, weight: 400, tracking: 0, lh: 1.3 },
  foot: { size: 22, min: 22, weight: 400, tracking: 0, lh: 1.3 },
  item: { size: 30, min: 26, weight: 400, tracking: -0.01, lh: 1.5 },
  numeral: { size: 40, min: 40, weight: 800, tracking: -0.02, lh: 1.2 },
  big: { size: 200, min: 200, weight: 800, tracking: -0.05, lh: 1 },
} satisfies Record<string, Role>

export type Lang = 'ko' | 'en'
/** A deck in which any text is Hangul gets the Korean fixed words; else English. */
/** The text a viewer reads as the deck's own words: the text and bullet slots (titles, subtitles, points, takeaways).
 * Speaker notes, table cells, chart labels and series names are left out: a Korean name in a table or Korean notes do
 * not make an English deck Korean. */
function visibleText(c: SlidesContent): string {
  const out: string[] = []
  for (const s of c.slides) for (const v of Object.values(s.slots)) {
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') out.push(x)
  }
  return out.join(' ')
}
/** Korean fixed words when more than 30 % of the letters in the visible text are Hangul; else English. */
export function langOf(c: SlidesContent): Lang { return langOfText(visibleText(c)) }
/** The same rule over any text (the document and dashboard templates pick their own visible text: templates/print.ts). */
export function langOfText(text: string): Lang {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  const hangul = text.match(/\p{Script=Hangul}/gu)?.length ?? 0
  return letters > 0 && hangul / letters > 0.3 ? 'ko' : 'en'
}
export const WORDS = {
  ko: { agenda: '목차', takeaway: '핵심', source: '출처', total: '합계', confidential: '대외비', weekly: '주간 보고', done: '이번 주 완료', next: '다음 주 계획', risks: '리스크·이슈', none: '없음', overall: '전체 상태', status: { 'on-track': '정상', 'at-risk': '주의', 'late': '지연', 'done': '완료' } },
  en: { agenda: 'Agenda', takeaway: 'Key takeaway', source: 'Source', total: 'Total', confidential: 'Confidential', weekly: 'Weekly report', done: 'Done this week', next: 'Next week', risks: 'Risks & issues', none: 'None', overall: 'Overall', status: { 'on-track': 'On track', 'at-risk': 'At risk', 'late': 'Late', 'done': 'Done' } },
} as const

/** The pages being made and the problems found, with the slide's path prefix. */
export class Deck {
  readonly issues: LayoutProblem[] = []
  constructor(readonly pal: Palette, readonly lang: Lang, readonly total: number) {}
  problem(path: string, reason: string) { this.issues.push({ path, reason }) }
}

export interface Placed { item: TextItem; h: number; lines: number }
export interface TextOpts {
  x: number; y: number; w: number
  lines: number
  color: string
  /** colour of *starred* words */
  accent?: string
  align?: 'l' | 'r' | 'c'
  tabular?: boolean
  balanced?: boolean
  /** the display list's role name (PowerPoint keeps one-line roles from wrapping) */
  name: string
  /** labels in Latin script in capitals */
  caps?: boolean
  /** a fixed line pitch (px) instead of the role's */
  lh?: number
}

/** A text fitted to its box. When it does not fit `lines` lines (even one size down), `onMiss` is called with a
 * reason and the text is drawn in as many lines as it takes, so the preview shows what is wrong. */
export function place(raw: string, role: Role, o: TextOpts, onMiss?: (reason: string) => void): Placed {
  const src = o.caps ? labelCase(raw) : raw
  let f = fitText(src, role, o.w, o.lines, { balanced: o.balanced })
  if (!f) {
    onMiss?.(`${[...marked(src).text].length} characters do not fit ${o.lines} line${o.lines > 1 ? 's' : ''} (about ${perLine(role, o.w) * o.lines} fit): shorten it`)
    f = fitText(src, role, o.w, 30, { balanced: false }) ?? { size: role.min, lines: [[{ text: marked(src).text, accent: false }]], widths: [0] }
  }
  const lh = o.lh ?? Math.round(f.size * role.lh)
  const item: TextItem = {
    t: 'text', x: o.x, y: o.y, w: o.w, size: f.size, weight: role.weight, tracking: role.tracking, lh,
    align: o.align ?? 'l',
    lines: f.lines.map((l) => l.map((r) => ({ text: r.text, color: r.accent && o.accent ? o.accent : o.color }))),
    ...(o.tabular ? { tabular: true } : {}),
    role: o.name,
  }
  return { item, h: lh * f.lines.length, lines: f.lines.length }
}

/** "3" → "03" */
export const two = (n: number) => String(n).padStart(2, '0')

/** The logo in a box (its proportions kept, at most w × h), anchored right or left; recoloured when asked. */
export function logoItem(p: Palette, box: { x: number; y: number; w: number; h: number; anchor: 'l' | 'r' }, recolor?: string): Item[] {
  if (!p.logo) return []
  const { width, height } = p.logo.info
  const k = Math.min(box.w / width, box.h / height)
  const w = Math.round(width * k), h = Math.round(height * k)
  const x = box.anchor === 'r' ? box.x + box.w - w : box.x
  return [{ t: 'image', x, y: box.y + Math.round((box.h - h) / 2), w, h, src: p.logo.src, natural: { width, height }, crop: { x: 0, y: 0, w: width, h: height }, radius: 0, logo: true, ...(recolor ? { recolor } : {}) }]
}

/** The bottom of a slide: a hairline, the footer text, the "대외비" mark, the page number. `on`: the text colour on a
 * dark ground (covers, section slides), else the page's. */
export function footer(d: Deck, n: number, o: { ground?: string; on?: string; rule?: boolean } = {}): Item[] {
  const p = d.pal
  const ink = o.on ?? p.muted
  const out: Item[] = []
  if (o.rule !== false) out.push({ t: 'line', x1: X0, y1: 988, x2: X1, y2: 988, color: o.on ? alpha(o.on, 0.22) : p.line, width: 2 })
  let right = X1
  if (p.footer.pageNumbers) {
    const num = place(two(n), R.foot, { x: X1 - 120, y: 1010, w: 120, lines: 1, color: ink, align: 'r', tabular: true, name: 'footer' })
    num.item.weight = 700
    out.push(num.item)
    right = X1 - 72
  }
  if (p.footer.confidential) {
    const word = WORDS[d.lang].confidential
    const t = place(word, R.foot, { x: right - 260, y: 1010, w: 236, lines: 1, color: o.on ?? p.status.late.text, align: 'r', name: 'footer' })
    t.item.weight = 700
    out.push(t.item)
    right -= 280
  }
  if (p.footer.text) {
    const t = place(p.footer.text, R.foot, { x: X0, y: 1010, w: Math.max(200, right - X0 - 40), lines: 1, color: ink, name: 'footer' })
    out.push(t.item)
  }
  return out
}

/** A content slide's head: its title (one line) and the logo top right. */
export function head(d: Deck, title: string, at: string, o: { kicker?: string } = {}): Item[] {
  const p = d.pal
  const out: Item[] = []
  let y = 104
  if (o.kicker) {
    out.push(place(o.kicker, R.label, { x: X0, y: 96, w: 1300, lines: 1, color: p.accent, caps: true, name: 'label' }).item)
    y = 140
  }
  out.push(place(title, R.title, { x: X0, y, w: 1400, lines: 1, color: p.ink, accent: p.accent, name: 'title' }, (r) => d.problem(`${at}.slots.title`, r)).item)
  // on the ink look a logo is drawn in the page's text colour (a dark logo would vanish on the dark page)
  out.push(...logoItem(p, { x: X1 - 220, y: 104, w: 220, h: 56, anchor: 'r' }, p.dark ? p.ink : undefined))
  return out
}

/** A page of the display list. */
export function page(d: Deck, kind: string, label: string, items: Item[], o: { ground: string; dark: boolean; notes?: string }): Page {
  return { kind, variant: d.pal.look, ground: o.ground, dark: o.dark, label, items, notes: o.notes ? [o.notes] : [] }
}

/** Quarter rings in the bottom right corner (a cover's and a closing slide's mark), as one editable group. */
export function rings(color: string, radii: number[], cx = 1920, cy = 1080, width = 3): Item[] {
  const k = 0.5523
  return radii.map((r) => ({
    t: 'path' as const,
    d: `M ${cx - r} ${cy} C ${cx - r} ${cy - k * r} ${cx - k * r} ${cy - r} ${cx} ${cy - r}`,
    stroke: { color, width, cap: 'round' as const },
    group: 'rings',
    role: 'mark',
  }))
}
