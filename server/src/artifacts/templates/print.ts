// What the document and dashboard templates (D1 보고서, B1 KPI 대시보드; artifacts PR 10, docs/design/artifacts.md §8)
// share: their fixed words in Korean or English, the language rule over their own visible text, pictures inlined by the
// type their bytes say (never by a file name), and a chart of the display list as an inline SVG (D1's figures: the
// same drawing as the slides' charts, templates/chart.ts, scaled into the page). Only numbers, checked colours and
// escaped text reach the markup.
import { BRAND_FONT_FACES } from '@mycel/shared/brand-tokens'
import type { DeckFont, Drawn } from '../engine/display'
import { css, esc, teamUrl } from '../engine/html'
import { extOf } from '../engine/pptx'
import { baselineIn } from '../engine/text'
import { vectorSvg } from '../engine/vector'
import type { DashboardContent, DocumentContent, NumberValue } from '../model'
import { langOfText, type Lang } from './kit'

/** The fixed words of the document and the dashboard. */
export const PRINT_WORDS = {
  ko: { figure: '그림', table: '표', contents: '목차', docNo: '문서 번호', date: '작성일', author: '작성', approval: '결재', page: '쪽', filters: '조건', updated: '기준', none: '데이터 없음' },
  en: { figure: 'Figure', table: 'Table', contents: 'Contents', docNo: 'Document no.', date: 'Date', author: 'Author', approval: 'Approval', page: 'Page', filters: 'Filters', updated: 'As of', none: 'No data' },
} as const

/** A document's own words: the title, headings, paragraphs, bullets and callouts (not table cells, chart labels or the
 * names of a signature row: a Korean name in an English report does not make it Korean). */
export function langOfDoc(c: DocumentContent): Lang {
  const out: string[] = [c.meta.title]
  for (const b of c.blocks) {
    if (b.t === 'heading' || b.t === 'para' || b.t === 'callout') out.push(b.text)
    else if (b.t === 'bullets') out.push(...b.items)
    else if (b.t === 'table' && b.caption) out.push(b.caption)
    else if (b.t === 'chart' && b.title) out.push(b.title)
  }
  return langOfText(out.join(' '))
}

/** A dashboard's own words: the tiles' titles and notes, the KPIs' labels and the filters (not table cells or chart
 * labels). */
export function langOfBoard(c: DashboardContent): Lang {
  const out: string[] = [...(c.filters ?? [])]
  for (const t of c.tiles) for (const v of Object.values(t.slots)) {
    if (typeof v === 'string') out.push(v)
    else if (v && typeof v === 'object' && typeof (v as NumberValue).label === 'string' && 'value' in v) out.push((v as NumberValue).label)
  }
  return langOfText(out.join(' '))
}

const MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
/** A picture's address in a page: with `read`, a data: address of the type its bytes say (null when they are not a
 * PNG, JPEG, GIF or WebP, or cannot be read: the picture is left out); without, its team path (the panel inlines it). */
export function picSrc(src: string, read?: (src: string) => Uint8Array | null): string | null {
  if (!read) return teamUrl(src)
  const b = read(src)
  const ext = b ? extOf(b) : null
  return b && ext ? `data:${MIME[ext]};base64,${Buffer.from(b).toString('base64')}` : null
}
/** Every team address of `srcs` in a page made by the engine's html.ts (src="…" and the logo's mask url) replaced by
 * its data: address; a picture whose bytes are not a picture is left out (its address becomes empty). */
export function inlinePictures(html: string, srcs: readonly string[], read?: (src: string) => Uint8Array | null): string {
  if (!read) return html
  let out = html
  for (const src of new Set(srcs)) {
    const from = esc(teamUrl(src))
    const to = picSrc(src, read) ?? ''
    out = out.split(`src="${from}"`).join(`src="${to}"`).split(`url(&quot;${from}&quot;)`).join(`url(&quot;${to}&quot;)`)
  }
  return out
}

/** The CSS font stack of a brand kit font. */
export const fontCssOf = (font: DeckFont) => BRAND_FONT_FACES[font]?.css ?? BRAND_FONT_FACES.pretendard.css

const r2 = (n: number) => Math.round(n * 100) / 100
/** A chart's drawing (its items in the display list's px, inside `box`) as one inline SVG that scales to its container's
 * width: the vector items through the engine's vector.ts (numbers and checked colours only), the texts as SVG text with
 * every character escaped. `id` makes its ids unique in the page; `family`, the texts' font families (typst draws an
 * SVG's text with its own fonts; the page's CSS gives them in the preview). */
export function chartSvg(items: readonly Drawn[], box: { x: number; y: number; w: number; h: number }, id: string, label: string, family?: string): string {
  const parts: string[] = []
  let run: Drawn[] = []
  const flush = () => { if (run.length) parts.push(vectorSvg(run, `${id}v${parts.length}`)); run = [] }
  for (const it of items) {
    if (it.t !== 'text') { if (it.t !== 'image' && it.t !== 'svg') run.push(it); continue }
    flush()
    const anchor = it.align === 'r' ? 'end' : it.align === 'c' ? 'middle' : 'start'
    const x = it.align === 'r' ? it.x + it.w : it.align === 'c' ? it.x + it.w / 2 : it.x
    it.lines.forEach((line, i) => {
      const y = it.y + i * it.lh + baselineIn(it.size, it.lh)
      const runs = line.map((r) => `<tspan fill="${css(r.color)}"${r.weight ? ` font-weight="${r.weight}"` : ''}>${esc(r.text)}</tspan>`).join('')
      parts.push(`<text x="${r2(x)}" y="${r2(y)}" font-size="${r2(it.size)}" font-weight="${it.weight}" text-anchor="${anchor}"${it.tracking ? ` letter-spacing="${r2(it.tracking * it.size)}"` : ''}${it.tabular ? ' style="font-variant-numeric:tabular-nums"' : ''} xml:space="preserve">${runs}</text>`)
    })
  }
  flush()
  return `<svg class="chart" viewBox="${r2(box.x)} ${r2(box.y)} ${r2(box.w)} ${r2(box.h)}" role="img" aria-label="${esc(label)}"${family ? ` font-family="${esc(family)}"` : ''} xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`
}
