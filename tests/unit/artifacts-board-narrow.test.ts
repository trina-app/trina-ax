// Artifacts follow-ups (decision docs/decisions/20261211-artifacts-followups.md): a dashboard's narrow page for a phone
// (templates/b1.ts layoutBoardNarrow: the same tiles, one a row, 720 px wide), the static page that carries both pages
// (only the wide one reaches PowerPoint, the PDF and thumbnails: their hashes are the goldens' in
// artifacts-templates-d1b1 / -rest), the KPI unit set as a run right after its number, and Word charts in the brand
// kit's colours (the preview's: templates/chart.ts).
import { describe, expect, test } from 'bun:test'
import type { TextItem } from '../../server/src/artifacts/engine/display'
import { readZip } from '../../server/src/files/zip-write'
import { B1_PRINT, NARROW_W, layoutBoard, layoutBoardNarrow } from '../../server/src/artifacts/templates/b1'
import { B2_PRINT, B2_SPEC } from '../../server/src/artifacts/templates/b2'
import { donutColorOf } from '../../server/src/artifacts/templates/chart'
import { D1_WORD, planDoc } from '../../server/src/artifacts/templates/d1'
import { b1Board, d1Doc } from '../lib/artifact-d1b1-fixtures'
import { b2Board, b2BoardTasks } from '../lib/artifact-rest-fixtures'
import { LOGO_PATH, logoPng, tokensOf } from '../lib/artifact-s1s3-fixtures'

const logo = logoPng()
const read = (src: string) => (src === LOGO_PATH ? logo : null)

describe('a dashboard on a phone', () => {
  for (const [name, board, spec] of [['B1', b1Board('ko'), undefined], ['B2', b2Board('en'), B2_SPEC], ['B2 tasks', b2BoardTasks('ko'), B2_SPEC]] as const) {
    test(`${name}: every tile in one column, full width, in order, none overlapping`, () => {
      const out = layoutBoardNarrow(board, { tokens: tokensOf(), title: 'Board' }, spec)
      const page = out.slides[0]!
      expect(page.size).toEqual({ w: NARROW_W, h: out.h })
      // the tile cards: the rects with the card radius, as many as tiles
      const cards = page.items.filter((it) => it.t === 'rect' && it.radius === 20 && it.w > NARROW_W / 2)
      expect(cards.length).toBe(board.tiles.length)
      let bottom = 0
      for (const c of cards) {
        if (c.t !== 'rect') throw new Error('rect')
        expect(c.x).toBe(cards[0]!.t === 'rect' ? cards[0]!.x : -1)
        expect(c.w).toBe(NARROW_W - 56)
        expect(c.y).toBeGreaterThanOrEqual(bottom)
        bottom = c.y + c.h
      }
      expect(out.h).toBeGreaterThan(bottom)
      // nothing drawn past the page's right edge, except the B2 stripe (clipped by the page)
      for (const it of page.items) if (it.t === 'text') expect(it.x + it.w).toBeLessThanOrEqual(NARROW_W)
    })
  }

  test('the narrow pass never changes the wide page', () => {
    const before = JSON.stringify(layoutBoard(b1Board('ko'), { tokens: tokensOf(), title: 't' }))
    layoutBoardNarrow(b1Board('ko'), { tokens: tokensOf(), title: 't' })
    expect(JSON.stringify(layoutBoard(b1Board('ko'), { tokens: tokensOf(), title: 't' }))).toBe(before)
    expect(layoutBoard(b1Board('ko'), { tokens: tokensOf(), title: 't' }).slides[0]!.size).toBeUndefined()
  })

  test('the static page carries both pages; the CSS shows the narrow one under 760 px; no script', () => {
    for (const pr of [B1_PRINT, B2_PRINT]) {
      const html = pr.html((pr === B1_PRINT ? b1Board('ko') : b2Board('ko')) as never, { tokens: tokensOf(), lang: 'ko', title: 't', fontCss: '/vendor/fonts/pretendard.css', read })
      expect(html).toContain('<div class="one w">')
      expect(html).toMatch(/<div class="one n" style="aspect-ratio:720\/\d+">/)
      expect(html).toContain('--u:calc(100cqw/720)')
      expect(html).toContain('@media (max-width:759px){.bd{padding:0}.one.w{display:none}.one.n{display:block')
      expect(html).not.toContain('<script')
      // the logo is inlined in both pages (never a team path left in the page)
      expect(html).not.toContain(LOGO_PATH)
    }
  })
})

describe('the KPI unit', () => {
  test('is a run of the value\'s own line (set after the number as drawn, on its baseline)', () => {
    const page = layoutBoard(b2Board('ko'), { tokens: tokensOf(), title: 't' }, B2_SPEC).slides[0]!
    const stats = page.items.filter((it): it is TextItem => it.t === 'text' && it.role === 'stat')
    const withUnit = stats.find((s) => s.lines[0]!.some((r) => r.text === '건'))!
    expect(withUnit).toBeTruthy()
    const runs = withUnit.lines[0]!
    expect(runs.at(-2)).toMatchObject({ text: ' ' })
    expect(runs.at(-2)!.size).toBeUndefined()
    expect(runs.at(-1)).toMatchObject({ text: '건', size: 30, weight: 700 })
    // no separate unit item any more
    expect(page.items.some((it) => it.t === 'text' && it.role === 'label' && it.lines.length === 1 && it.lines[0]!.map((r) => r.text).join('') === '건')).toBe(false)
  })
})

describe('Word charts in the brand kit\'s colours', () => {
  test('series fills and donut slices are the palette\'s, as in the preview', async () => {
    const tokens = tokensOf({ primary: '#7048e8', secondary: '#f59f00' })
    // the document's own palette (its plan: the kit on white paper), the one its preview and PDF draw with
    const p = planDoc(d1Doc('en'), tokens).pal
    const files = readZip(await D1_WORD.docx(d1Doc('en'), { tokens, lang: 'en', title: 'Q4', read }))
    const charts = files.filter((f) => /^word\/charts\/chart\d+\.xml$/.test(f.name)).map((f) => new TextDecoder().decode(f.data))
    expect(charts.length).toBe(3)
    const hex = (c: string) => c.slice(1, 7).toUpperCase()
    const bar = charts.find((x) => x.includes('<c:barChart>'))!
    const sers = bar.split('<c:ser>').slice(1)
    expect(sers.length).toBe(2)
    sers.forEach((s, i) => expect(s).toContain(`<c:spPr><a:solidFill><a:srgbClr val="${hex(p.series[i]!)}"/></a:solidFill></c:spPr><c:invertIfNegative`))
    const line = charts.find((x) => x.includes('<c:lineChart>'))!
    expect(line).toContain(`<a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${hex(p.series[0]!)}"/>`)
    const pie = charts.find((x) => x.includes('<c:pieChart>'))!
    for (let i = 0; i < 4; i++) expect(pie).toContain(`<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${hex(donutColorOf(p, i))}"/>`)
    // the schema's order: tx, spPr, then the rest
    expect(pie.indexOf('</c:tx>')).toBeLessThan(pie.indexOf('<c:dPt>'))
    expect(pie.indexOf('<c:dPt>')).toBeLessThan(pie.indexOf('<c:cat>'))
  })
})
