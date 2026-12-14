// Artifacts content model and validation (docs/design/artifacts.md §3.3, §4.2, §9; artifacts PR 3): the schema per
// kind and template (unknown slots refused, limits), the fit with the engine's fitter in Korean and English, grounding
// (pictures the person can read, the numbers hook), and content that cannot become markup in the engine's HTML.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { deckHtml } from '../../server/src/artifacts/engine/html'
import { catalogueText, hasArtifactTemplates } from '../../server/src/artifacts/catalogue'
import { applyPatch, PatchError } from '../../server/src/artifacts/patch'
import { checkFit, checkSchema, validateArtifact, problemsText, type Grounding } from '../../server/src/artifacts/validate'
import type { ArtifactContent, SlidesContent } from '../../server/src/artifacts/model'
import { deck, dropTestTemplates, TEST_BOARD, TEST_DOC, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'

const all: Grounding = { canRead: () => true }
const paths = (r: Awaited<ReturnType<typeof validateArtifact>>) => (r.ok ? [] : r.problems.map((p) => p.path))

beforeAll(() => useTestTemplates())
afterAll(() => dropTestTemplates())

describe('schema', () => {
  test('a Korean and an English deck pass all three steps', async () => {
    expect((await validateArtifact(TEST_SLIDES, deck('ko'), all)).ok).toBe(true)
    expect((await validateArtifact(TEST_SLIDES, deck('en'), all)).ok).toBe(true)
  })

  test('an unknown slot or layout is refused with its path, never dropped', async () => {
    const c = deck('en')
    ;(c.slides[1]!.slots as Record<string, unknown>).html = '<b>x</b>'
    c.slides[2] = { layout: 'freeform', slots: {} } as never
    c.slides.push({ layout: 'closing', slots: { title: 'end' } })
    const r = await validateArtifact(TEST_SLIDES, c, all)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.stage).toBe('schema')
    expect(r.problems.find((p) => p.path === 'slides[1].slots')?.message).toMatch(/html/)
    expect(r.problems.find((p) => p.path === 'slides[2].layout')?.message).toMatch(/unknown layout "freeform"/)
  })

  test('limits: slide count, text length, bullets, table and chart sizes, one chart or table a slide', async () => {
    expect(paths(await validateArtifact(TEST_SLIDES, { slides: deck('en').slides.slice(0, 2) }, all))).toEqual(['slides'])
    const long = deck('en')
    long.slides[0]!.slots.title = 'x'.repeat(41)
    long.slides[1]!.slots.points = Array.from({ length: 7 }, (_, i) => `p${i}`)
    expect(paths(await validateArtifact(TEST_SLIDES, long, all)).sort()).toEqual(['slides[0].slots.title', 'slides[1].slots.points'])
    const heavy = deck('ko')
    const k = heavy.slides[2]!.slots
    k.table = { columns: Array.from({ length: 9 }, (_, i) => `c${i}`), rows: [Array.from({ length: 9 }, () => 1)] }
    // (the chart is there too: one chart or table a slide is a problem of its own)
    expect(paths(await validateArtifact(TEST_SLIDES, heavy, all)).sort()).toEqual(['slides[2]', 'slides[2].slots.table.columns'])
    k.table = { columns: ['a', 'b'], rows: [[1, 2], [3]] }
    expect(paths(await validateArtifact(TEST_SLIDES, heavy, all)).sort()).toEqual(['slides[2]', 'slides[2].slots.table.rows[1]'])
    k.table = { columns: ['a', 'b'], rows: [[1, 2]] }
    const r = await validateArtifact(TEST_SLIDES, heavy, all)
    expect(r.ok ? null : r.problems[0]).toEqual({ path: 'slides[2]', message: '2 charts or tables; one a slide (split it into two slides)' })
    delete k.table
    k.trend = { type: 'bar', labels: Array.from({ length: 13 }, (_, i) => `${i}`), series: [{ name: 's', values: Array.from({ length: 13 }, () => 1) }] }
    expect(paths(await validateArtifact(TEST_SLIDES, heavy, all))).toEqual(['slides[2].slots.trend.labels'])
    k.trend = { type: 'pie', labels: ['a', 'b'], series: [{ name: 's', values: [1] }] }
    expect(paths(await validateArtifact(TEST_SLIDES, heavy, all)).sort()).toEqual(['slides[2].slots.trend.type'])
    k.trend = { type: 'line', labels: ['a', 'b'], series: [{ name: 's', values: [1] }] }
    expect(paths(await validateArtifact(TEST_SLIDES, heavy, all))).toEqual(['slides[2].slots.trend.series[0].values'])
  })

  test('order: the first and last layouts', async () => {
    const c = deck('en')
    c.slides.reverse()
    expect(paths(await validateArtifact(TEST_SLIDES, c, all)).sort()).toEqual(['slides[0].layout', 'slides[2].layout'])
  })

  test('a picture is a Drive path, never a web or data address or a path with ".."', async () => {
    const c = deck('en')
    c.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Office', photo: { path: 'https://example.com/a.png' } } })
    expect(paths(await validateArtifact(TEST_SLIDES, c, all))).toEqual(['slides[1].slots.photo.path'])
    c.slides[1]!.slots.photo = { path: 'users/alice/../bob/a.png' }
    expect(paths(await validateArtifact(TEST_SLIDES, c, all))).toEqual(['slides[1].slots.photo.path'])
  })

  test('document: blocks, table size, chart count', async () => {
    const ok = { meta: { title: '주간 보고', date: '2026-12-09', author: '김지민' }, blocks: [{ t: 'heading', level: 1, text: '요약' }, { t: 'para', text: '이번 주 매출이 늘었습니다.' }, { t: 'table', columns: ['지역', '매출'], rows: [['서울', 12], ['부산', 8]] }, { t: 'pagebreak' }] }
    expect((await validateArtifact(TEST_DOC, ok, all)).ok).toBe(true)
    const bad = structuredClone(ok) as { blocks: unknown[] }
    bad.blocks.push({ t: 'table', columns: Array.from({ length: 13 }, (_, i) => `c${i}`), rows: [] })
    bad.blocks.push({ t: 'table', columns: ['a'], rows: [['x', 'y']] })
    bad.blocks.push({ t: 'script', text: 'x' })
    const r = await validateArtifact(TEST_DOC, bad, all)
    expect(r.ok).toBe(false)
    expect(paths(r)).toContain('blocks[6].t')
    const charts = structuredClone(ok) as { blocks: unknown[] }
    for (let i = 0; i < 21; i++) charts.blocks.push({ t: 'chart', type: 'bar', labels: ['a'], series: [{ name: 's', values: [1] }] })
    const r2 = await validateArtifact(TEST_DOC, charts, all)
    expect(r2.ok ? '' : r2.problems.map((p) => p.message).join()).toContain('21 charts, at most 20')
    const rows = structuredClone(ok) as { blocks: unknown[] }
    rows.blocks.push({ t: 'table', columns: ['a', 'b'], rows: [['x']] })
    expect(paths(await validateArtifact(TEST_DOC, rows, all))).toEqual(['blocks[4].rows[0]'])
  })

  test('dashboard: tiles and widths, a 2,000-row table', async () => {
    const tiles = [{ layout: 'kpi', w: 1, slots: { label: '매출', value: { value: 12, label: '억 원' } } }, { layout: 'table', w: 4, slots: { title: 'Orders', data: { columns: ['id'], rows: Array.from({ length: 2000 }, (_, i) => [i]) } } }]
    expect((await validateArtifact(TEST_BOARD, { tiles }, all)).ok).toBe(true)
    expect(paths(await validateArtifact(TEST_BOARD, { tiles: [{ ...tiles[0], w: 5 }] }, all))).toEqual(['tiles[0].w'])
    expect(paths(await validateArtifact(TEST_BOARD, { tiles: Array.from({ length: 25 }, () => tiles[0]) }, all))).toEqual(['tiles'])
  })
})

describe('fit (the engine\'s fitter)', () => {
  test('a Korean title too long for its box: the problem says how many characters and about how many fit', () => {
    const c = deck('ko')
    // within the slot's 60 characters, but not within one line of the title role at 1600 px
    c.slides[1]!.slots.title = '이번 주 영업 현황과 다음 주 계획을 한 장에 정리한 요약 슬라이드입니다 정말로'
    const s = checkSchema(TEST_SLIDES, c)
    expect(s.problems).toEqual([])
    const p = checkFit(TEST_SLIDES, s.content!)
    expect(p.length).toBe(1)
    expect(p[0]!.path).toBe('slides[1].slots.title')
    expect(p[0]!.message).toMatch(/^\d+ characters do not fit 1 line \(about \d+ fit\): shorten it$/)
  })

  test('an English bullet too long for two lines; a short one fits', () => {
    const c = deck('en')
    c.slides[1]!.slots.points = ['Fine', 'A much longer bullet point that keeps on going well past what two lines of body text can hold at this narrow width here']
    const s = checkSchema(TEST_SLIDES, c)
    expect(checkFit(TEST_SLIDES, s.content!).map((p) => p.path)).toEqual(['slides[1].slots.points[1]'])
  })

  test('then the template\'s own layout problems, with their paths', async () => {
    const c = deck('en')
    c.slides[1]!.notes = 'n'.repeat(501)
    const r = await validateArtifact(TEST_SLIDES, c, all)
    expect(r.ok ? null : { stage: r.stage, problems: r.problems }).toEqual({ stage: 'fit', problems: [{ path: 'slides[1].notes', message: 'longer than this layout keeps (500 characters)' }] })
  })

  test('the problems text tells the AI that nothing was saved and lists each one', async () => {
    const c = deck('en')
    c.slides[0]!.slots.title = 'x'.repeat(41)
    const r = await validateArtifact(TEST_SLIDES, c, all)
    if (r.ok) throw new Error('expected problems')
    expect(problemsText(r.stage, r.problems)).toBe('The content does not match the template. Nothing was saved. Fix every problem and send the call again:\n- slides[0].slots.title: longer than 40 characters')
  })
})

describe('grounding', () => {
  const withPicture = (): SlidesContent => {
    const c = deck('en')
    c.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Office', photo: { path: 'users/alice/office.png' } } })
    return c
  }

  test('a picture the person cannot read is refused; one they can read passes', async () => {
    const r = await validateArtifact(TEST_SLIDES, withPicture(), { canRead: () => false })
    expect(r.ok ? null : { stage: r.stage, paths: r.problems.map((p) => p.path) }).toEqual({ stage: 'grounding', paths: ['slides[1].slots.photo.path'] })
    expect((await validateArtifact(TEST_SLIDES, withPicture(), { canRead: (p) => p === 'users/alice/office.png' })).ok).toBe(true)
  })

  test('only pictures: a readable PDF is not a picture', async () => {
    const c = withPicture()
    c.slides[1]!.slots.photo = { path: 'users/alice/report.pdf' }
    const r = await validateArtifact(TEST_SLIDES, c, all)
    expect(r.ok ? '' : r.problems[0]!.message).toMatch(/not a picture/)
  })

  test('the numbers hook is called with the checked content (wired to the read record in PR 8)', async () => {
    const calls: { content: ArtifactContent; kind: string }[] = []
    const g: Grounding = { canRead: () => true, numbers: (content, kind) => { calls.push({ content, kind }); return [{ path: 'slides[2].slots.revenue.value', message: 'not in the material' }] } }
    const r = await validateArtifact(TEST_SLIDES, deck('ko'), g)
    expect(calls.length).toBe(1)
    expect(calls[0]!.kind).toBe('slides')
    expect((calls[0]!.content as SlidesContent).slides.length).toBe(4)
    expect(r.ok ? null : r.stage).toBe('grounding')
    // not called when an earlier step failed
    const bad = deck('ko'); bad.slides[0]!.slots.title = ''
    await validateArtifact(TEST_SLIDES, bad, g)
    expect(calls.length).toBe(1)
  })
})

describe('content never becomes markup', () => {
  test('a script in a slot is text in the engine\'s HTML', async () => {
    const c = deck('en')
    c.slides[0]!.slots.title = '<script>alert(1)</script>'
    c.slides[1]!.slots.title = '"><img src=x onerror=alert(2)>'
    const r = await validateArtifact(TEST_SLIDES, c, all)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const html = deckHtml(TEST_SLIDES.engine!.layout(r.content as SlidesContent), { fontCss: '', lang: 'en', title: '<script>alert(3)</script>' })
    expect(html).not.toContain('<script>alert')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
})

describe('patch', () => {
  test('set, insert, remove and move on a copy', () => {
    const c = deck('en')
    const n = applyPatch(c, [
      { op: 'set', path: '/slides/0/slots/title', value: 'New title' },
      { op: 'insert', path: '/slides/2', value: { layout: 'bullets', slots: { title: 'Next', points: ['a'] } } },
      { op: 'move', from: '/slides/1', path: '/slides/2' },
      { op: 'remove', path: '/slides/0/slots/subtitle' },
    ])
    expect(n.slides.map((s) => s.slots.title)).toEqual(['New title', 'Next', 'This week', 'Thank you'])
    expect(n.slides[0]!.slots.subtitle).toBeUndefined()
    expect(c.slides[0]!.slots.title).toBe('Q4 2026 sales review')
  })

  test('bad paths fail with the operation\'s index; never the prototype', () => {
    const c = deck('en')
    expect(() => applyPatch(c, [{ op: 'set', path: '/slides/9/slots/title', value: 'x' }])).toThrow(PatchError)
    expect(() => applyPatch(c, [{ op: 'set', path: '/slides/0/slots/title', value: 'ok' }, { op: 'remove', path: '/nope' }])).toThrow(/^patch\[1\] \(remove \/nope\): nothing at \/nope$/)
    expect(() => applyPatch(c, [{ op: 'set', path: '/__proto__/polluted', value: 1 }])).toThrow(/not allowed/)
    expect(() => applyPatch(c, [{ op: 'set', path: '', value: {} }])).toThrow(/whole content/)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe('catalogue', () => {
  test('lists the templates with their layouts and slot limits', () => {
    expect(hasArtifactTemplates()).toBe(true)
    const t = catalogueText('slides')
    expect(t).toContain('T0@1 (slides) Test deck / 테스트 덱')
    expect(t).toContain('order: first cover, last closing, at most 12')
    expect(t).toContain('- kpi: title: text ≤ 40 chars; revenue: number')
    expect(catalogueText('document')).toContain('blocks: heading')
  })
})
