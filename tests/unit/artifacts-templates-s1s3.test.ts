// The built-in slide templates S1 (보고·발표) and S3 (주간 보고) (artifacts PR 4; plan
// docs/AGENTS/plan/20261209-1224-artifacts-templates-s1-s3.md): every layout in Korean and English lays out with no
// problem, and its display list, HTML preview, PowerPoint entries and typst source keep their hashes (golden; a change
// has to be explained in its PR with the snapshot); overflow becomes a problem with an exact path; the PowerPoint file
// holds a native table and native charts with their workbooks; the artifact_doc tool creates S1 from content and reads
// it back. Made-up companies and people only (tests/lib/artifact-s1s3-fixtures.ts).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { makeHandler } from '../../server/src/mcp/protocol'
import { artifactTemplate, catalogueText } from '../../server/src/artifacts/catalogue'
import { flat, type Rendered } from '../../server/src/artifacts/engine/display'
import { deckHtml, slidePage } from '../../server/src/artifacts/engine/html'
import { buildPptx } from '../../server/src/artifacts/engine/pptx'
import { buildTypst } from '../../server/src/artifacts/engine/typst'
import { readZip } from '../../server/src/files/zip-write'
import type { SlidesContent } from '../../server/src/artifacts/model'
import { validateArtifact } from '../../server/src/artifacts/validate'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { S1, S1_ENGINE } from '../../server/src/artifacts/templates/s1'
import { S3, S3_ENGINE } from '../../server/src/artifacts/templates/s3'
import { paletteOf } from '../../server/src/artifacts/templates/theme'
import { langOf } from '../../server/src/artifacts/templates/kit'
import { extOf } from '../../server/src/artifacts/engine/pptx'
import { niceAxis } from '../../server/src/artifacts/templates/chart'
import { LOGO_PATH, logoPng, s1Charts, s1Deck, s3Deck, tokensOf } from '../lib/artifact-s1s3-fixtures'
import { sha, shaZipEntries } from '../lib/intro-deck-golden'
import { makeCApp, type CApp } from '../lib/c-app'
import { charWidth } from '../../server/src/promo-video/metrics'

setDefaultTimeout(60_000)
registerBuiltInTemplates()
const logo = logoPng()
const read = (src: string) => (src === LOGO_PATH ? logo : null)
type Out = Rendered & { issues: { path: string; reason: string }[] }
const layout = (id: 'S1' | 'S3', c: SlidesContent, tokens = tokensOf()) => (id === 'S1' ? S1_ENGINE : S3_ENGINE).layout(c, { tokens }) as Out

const CASES: { name: string; id: 'S1' | 'S3'; content: () => SlidesContent; tokens?: Parameters<typeof tokensOf>[0]; logo?: boolean }[] = [
  { name: 'S1 ko', id: 'S1', content: () => s1Deck('ko') },
  { name: 'S1 en', id: 'S1', content: () => s1Deck('en'), tokens: { confidential: false, footer: 'Hanbit Solutions · internal' } },
  { name: 'S1 ko charts', id: 'S1', content: s1Charts },
  { name: 'S1 ko ink serif', id: 'S1', content: () => s1Deck('ko'), tokens: { theme: 'ink', primary: '#7048e8', secondary: '#f59f00', font: 'noto-serif-kr' } },
  { name: 'S3 ko', id: 'S3', content: () => s3Deck('ko'), tokens: { primary: '#0b7285', secondary: '#f08c00' } },
  { name: 'S3 en', id: 'S3', content: () => s3Deck('en'), tokens: { primary: '#0b7285', secondary: '#f08c00', pageNumbers: false } },
  { name: 'S3 ko no logo', id: 'S3', content: () => s3Deck('ko'), logo: false },
]

describe('S1 and S3: every layout, golden', () => {
  for (const c of CASES) {
    test(c.name, () => {
      const out = layout(c.id, c.content(), tokensOf(c.tokens, c.logo !== false))
      expect(out.issues).toEqual([])
      const lang = c.name.includes(' en') ? 'en' : 'ko'
      const pages = Object.fromEntries(out.slides.map((s, i) => [`${i + 1} ${s.kind}`, { list: sha(JSON.stringify(s)), html: sha(slidePage(s, '/vendor/fonts/pretendard.css', '', out.font)) }]))
      const hashes = {
        pages,
        deck: sha(deckHtml(out, { fontCss: '/vendor/fonts/pretendard.css', lang, title: c.name })),
        pptx: shaZipEntries(buildPptx(out, { title: c.name, lang, read, fonts: null, created: '2026-12-09T00:00:00Z' })),
        typst: sha(buildTypst(out, { title: c.name, lang, read }).source),
      }
      expect(hashes).toMatchSnapshot()
    })
  }

  test('the content passes the server\'s whole check (schema, fit, layout)', async () => {
    const g = { canRead: () => true }
    for (const [t, c] of [[S1, s1Deck('ko')], [S1, s1Deck('en')], [S1, s1Charts()], [S3, s3Deck('ko')], [S3, s3Deck('en')]] as const) {
      const r = await validateArtifact(t, c, g)
      expect(r.ok, JSON.stringify(r)).toBe(true)
    }
  })

  test('registered in the catalogue with their layouts', () => {
    expect(artifactTemplate('S1')).toBe(S1)
    expect(artifactTemplate('S3')).toBe(S3)
    expect(Object.keys(S1.layouts)).toEqual(['cover', 'agenda', 'section', 'bullets', 'two-column', 'chart', 'table', 'closing'])
    expect(Object.keys(S3.layouts)).toEqual(['cover', 'update', 'status', 'timeline', 'closing'])
    const text = catalogueText('slides')
    expect(text).toContain('S1@1 (slides) Report / pitch deck / 보고·발표')
    expect(text).toContain('S3@1 (slides) Weekly status / 주간 보고')
    expect(text).toContain('  - chart: title: text ≤ 40 chars; chart: chart {type: bar|line|donut|stacked')
  })

  test('the brand reaches the pages: colours, the face, the logo, the footer', () => {
    const out = layout('S1', s1Deck('ko'), tokensOf({ font: 'noto-serif-kr' }))
    const p = paletteOf(tokensOf())
    expect(out.font).toBe('noto-serif-kr')
    expect(out.slides[0]!.ground).toBe(p.cover)
    const items = flat(out.slides[3]!.items)
    expect(items.some((i) => i.t === 'image' && i.src === LOGO_PATH)).toBe(true)
    const texts = items.flatMap((i) => (i.t === 'text' ? i.lines.flat().map((r) => r.text) : []))
    expect(texts).toContain('한빛솔루션 · 사내 자료')
    expect(texts).toContain('대외비')
    expect(texts).toContain('04')
    // the serif face in the three outputs; only Pretendard is ever embedded
    expect(deckHtml(out, { fontCss: 'x', lang: 'ko', title: 't' })).toContain('"Noto Serif KR"')
    expect(buildTypst(out, { title: 't', lang: 'ko', read }).source).toContain('#set text(font: ("Noto Serif KR", "Noto Serif CJK KR", "Pretendard"')
    const slide = new TextDecoder().decode(readZip(buildPptx(out, { title: 't', lang: 'ko', read, fonts: null })).find((e) => e.name === 'ppt/slides/slide4.xml')!.data)
    expect(slide).toContain('<a:latin typeface="Noto Serif KR"')
    expect(slide).toContain('<a:ea typeface="Noto Serif KR" pitchFamily="34" charset="-127"/>')
  })

  test('no brand kit: Trina\'s neutral ink, still every layout', () => {
    const out = layout('S3', s3Deck('ko'), undefined as never)
    expect(out.issues).toEqual([])
    expect(out.font).toBe('pretendard')
  })

  test('the value axis is a nice one from zero', () => {
    expect(niceAxis(21, 33)).toEqual({ min: 0, max: 40, step: 10 })
    expect(niceAxis(-12, 47)).toEqual({ min: -20, max: 60, step: 20 })
    expect(niceAxis(0, 0.9)).toEqual({ min: 0, max: 1, step: 0.25 })
  })
})

// A brand kit in Noto Serif KR (decision docs/decisions/20261214-artifacts-project-brand.md): its Hangul is 966/1000 em
// against Pretendard's 864, more than the fitter's 10 % room (engine/text.ts SLACK). A text the AI wrote to just fit in
// Pretendard must still stay inside its box when the deck is drawn in the serif face (text.ts measuredIn, FONT_WIDTH).
describe('a wider brand font keeps every line inside its box', () => {
  const serif = tokensOf({ font: 'noto-serif-kr' })
  /** a line's width in Noto Serif KR: its Hangul syllables at their advance (NotoSerifKR, 966/1000 em), the rest at
   * Pretendard's times 1.13 */
  const serifWidth = (text: string, size: number, weight: 400 | 700 | 800, tracking: number) => {
    let sum = 0
    for (const ch of [...text]) { const cp = ch.codePointAt(0)!; sum += cp >= 0xac00 && cp <= 0xd7a3 ? 966 : charWidth(ch, weight) * 1.13 }
    return (sum / 1000) * size + [...text].length * tracking * size
  }
  const escaping = (out: Rendered) => out.slides.flatMap((s, si) => flat(s.items).flatMap((it) => it.t !== 'text' ? [] : it.lines.flatMap((l) => {
    const text = l.map((r) => r.text).join('')
    const w = serifWidth(text, it.size, it.weight as 400 | 700 | 800, it.tracking)
    return w > it.w + 0.5 ? [`slide ${si + 1} ${it.role}: "${text}" ${Math.round(w)} px in a ${Math.round(it.w)} px box`] : []
  })))
  const WORDS = ['이번', '분기', '핵심', '성과와', '다음', '분기에', '이어서', '해야', '할', '일을', '함께', '정리한', '내용입니다']
  /** the longest text of WORDS that `set` still fits in Pretendard (no problem at `at`), as the AI would write it */
  const longest = (id: 'S1' | 'S3', set: (text: string) => SlidesContent, at: string) => {
    let best = ''
    for (let n = 1; n < 80; n++) {
      const text = Array.from({ length: n }, (_, i) => WORDS[i % WORDS.length]).join(' ')
      if (layout(id, set(text)).issues.some((i) => i.path.startsWith(at))) break
      best = text
    }
    expect(best.length).toBeGreaterThan(4)
    return set(best)
  }
  const cases: { name: string; id: 'S1' | 'S3'; make: () => SlidesContent }[] = [
    { name: 'S1: titles as long as Pretendard fits (cover, section, bullets), and bullets as long', id: 'S1', make: () => {
      let c = s1Deck('ko')
      for (const i of [0, 2, 3]) { const from = c; c = longest('S1', (t) => { const x = structuredClone(from); x.slides[i]!.slots.title = t; return x }, `slides[${i}].slots.title`) }
      const from = c
      return longest('S1', (t) => { const x = structuredClone(from); x.slides[3]!.slots.points = [t, t, t]; return x }, 'slides[3].slots.points')
    } },
    { name: 'S3: a cover title, a done item and a risk as long as Pretendard fits', id: 'S3', make: () => {
      const a = longest('S3', (t) => { const c = s3Deck('ko'); c.slides[0]!.slots.title = t; return c }, 'slides[0].slots.title')
      const b = longest('S3', (t) => { const c = structuredClone(a); (c.slides[1]!.slots.done as string[])[0] = t; return c }, 'slides[1].slots.done')
      return longest('S3', (t) => { const c = structuredClone(b); (c.slides[1]!.slots.risks as string[])[0] = t; return c }, 'slides[1].slots.risks')
    } },
  ]
  for (const c of cases) {
    test(c.name, () => {
      const content = c.make()
      // in Pretendard it fits (that is what the AI was told); drawn in the serif face no line leaves its box and the
      // fitter reports nothing (it steps the size down or wraps within the slot's lines)
      expect(layout(c.id, content).issues).toEqual([])
      const out = layout(c.id, content, serif)
      expect(out.font).toBe('noto-serif-kr')
      expect(escaping(out)).toEqual([])
      expect(out.issues).toEqual([])
    })
  }
})

describe('overflow is a problem with a path and a reason', () => {
  const issuesOf = (id: 'S1' | 'S3', c: SlidesContent) => layout(id, c).issues
  test('a title too long for its line, before layout (the fit step)', async () => {
    const c = s1Deck('ko'); c.slides[3]!.slots.title = '이번 분기 핵심성과와 다음분기에 이어서 해야할 일과 남은과제 정리'
    const r = await validateArtifact(S1, c, { canRead: () => true })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.stage).toBe('fit')
      expect(r.problems[0]!.path).toBe('slides[3].slots.title')
      expect(r.problems[0]!.message).toMatch(/characters do not fit 1 line \(about \d+ fit\): shorten it/)
    }
  })
  test('a table cell that does not fit two lines', () => {
    const c = s1Deck('ko')
    const t = c.slides[6]!.slots.table as { rows: (string | number)[][] }
    t.rows[2]![0] = '대구·경북 지역 영업소와 대리점 세 곳을 합친 실적이며 지난달 새로 문을 연 포항 지점과 구미 지점의 첫 달 매출까지 모두 포함한 숫자입니다. '.repeat(2) + '반품과 할인은 빼고, 부가세도 뺀 금액입니다.'
    expect(issuesOf('S1', c).map((i) => i.path)).toContain('slides[6].slots.table.rows[2][0]')
  })
  test('points that run below the slide\'s area', () => {
    const c = s1Deck('ko')
    c.slides[3]!.slots.points = Array.from({ length: 6 }, (_, i) => `${i + 1}번째 성과: 신규고객 확대와 재계약률 개선, 제안서 발송기간 단축을 함께 이뤄낸 지역별 영업활동의 결과이며 다음 분기에도 같은 방식으로 이어갈 계획입니다`)
    const iss = issuesOf('S1', c)
    expect(iss.find((i) => i.path === 'slides[3].slots.points')?.reason).toMatch(/px below the slide's area: fewer or shorter points/)
  })
  test('a chart label too long for its place on the axis', () => {
    const c = s1Deck('ko')
    const ch = c.slides[5]!.slots.chart as { labels: string[] }
    ch.labels[0] = '7월첫째주부터 셋째주까지의 합계금액'
    expect(issuesOf('S1', c).map((i) => i.path)).toContain('slides[5].slots.chart.labels[0]')
  })
  test('a takeaway longer than its panel', () => {
    const c = s1Deck('ko')
    c.slides[5]!.slots.takeaway = '하반기 매출이 전년보다 18% 늘었고 11월에 최고치를 기록했으며 특히 서울과 부산 지역의 신규계약이 크게 늘어 전체성장을 이끌었고 대구지역은 목표에 조금 못미쳤지만 12월에는 뚜렷한 회복세를 보였고 내년에도 이어집니다'
    expect(issuesOf('S1', c).map((i) => i.path)).toContain('slides[5].slots.takeaway')
  })
  test('a milestone label longer than its column, a status table with no status', () => {
    const c = s3Deck('ko')
    const m = c.slides[3]!.slots.milestones as { rows: string[][] }
    m.rows[1]![1] = '디자인 시안 승인과 개발팀 인수인계, 접근성 검토, 다국어 문구 확정, 앱 아이콘 최종 결정, 스토어 스크린샷 촬영과 소개 영상 편집까지 모두 마치는 날'
    const st = c.slides[2]!.slots.table as { rows: string[][] }
    for (const r of st.rows) r[2] = '확인 중'
    const paths = issuesOf('S3', c).map((i) => i.path)
    expect(paths).toContain('slides[3].slots.milestones.rows[1][1]')
    expect(paths).toContain('slides[2].slots.table')
  })
  test('the problems stop a save (layout step of validate)', async () => {
    const c = s3Deck('en')
    const st = c.slides[2]!.slots.table as { rows: string[][] }
    for (const r of st.rows) r[2] = 'checking'
    const r = await validateArtifact(S3, c, { canRead: () => true })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problems.map((p) => p.path)).toEqual(['slides[2].slots.table'])
  })
})

describe('the PowerPoint file: a native table and native charts', () => {
  const entries = (c: SlidesContent, id: 'S1' | 'S3' = 'S1') => {
    const files = readZip(buildPptx(layout(id, c), { title: 't', lang: 'ko', read, fonts: null, created: '2026-12-09T00:00:00Z' }))
    const text = (name: string) => { const e = files.find((f) => f.name === name); return e ? new TextDecoder().decode(e.data) : null }
    return { files, text }
  }
  test('the table slide is one editable table: its grid, its header, Hangul kept whole, no style', () => {
    const { text } = entries(s1Deck('ko'))
    const slide = text('ppt/slides/slide7.xml')!
    expect(slide).toContain('<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="0"/>')
    expect(slide.match(/<a:gridCol /g)!.length).toBe(4)
    expect(slide.match(/<a:tr /g)!.length).toBe(6)
    expect(slide).toContain('<a:t>서울</a:t>')
    expect(slide).toContain('<a:t>42.5</a:t>')
    const cell = /<a:tc>[\s\S]*?<\/a:tc>/.exec(slide)![0]
    expect(cell).toContain('eaLnBrk="0"')
    expect(cell).toContain('charset="-127"')
    expect(cell).toMatch(/<a:tcPr marL="\d+" marR="\d+" marT="0" marB="0" anchor="ctr">/)
    expect(slide).not.toContain('tableStyleId')
  })
  test('a chart is a native chart with its numbers and its own workbook', () => {
    const { files, text } = entries(s1Deck('ko'))
    const slide = text('ppt/slides/slide6.xml')!
    expect(slide).toContain('<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart')
    const rels = text('ppt/slides/_rels/slide6.xml.rels')!
    expect(rels).toContain('relationships/chart" Target="../charts/chart1.xml"')
    const chart = text('ppt/charts/chart1.xml')!
    expect(chart).toContain('<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>')
    expect(chart.match(/<c:ser>/g)!.length).toBe(2)
    expect(chart).toContain('<c:pt idx="0"><c:v>7월</c:v></c:pt>')
    expect(chart).toContain('<c:pt idx="4"><c:v>33</c:v></c:pt>')
    expect(chart).toContain('<c:max val="40"/><c:min val="0"/>')
    expect(chart).toContain('<c:externalData r:id="rId1">')
    expect(text('ppt/charts/_rels/chart1.xml.rels')).toContain('Target="../embeddings/Microsoft_Excel_Worksheet1.xlsx"')
    const wb = files.find((f) => f.name === 'ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx')!
    const sheet = readZip(wb.data).map((e) => new TextDecoder().decode(e.data)).join('')
    expect(sheet).toContain('2026년')
    const types = text('[Content_Types].xml')!
    expect(types).toContain('<Override PartName="/ppt/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>')
    expect(types).toContain('<Default Extension="xlsx"')
  })
  test('line, donut and stacked charts', () => {
    const { text } = entries(s1Charts())
    expect(text('ppt/charts/chart1.xml')).toContain('<c:lineChart><c:grouping val="standard"/>')
    const donut = text('ppt/charts/chart2.xml')!
    expect(donut).toContain('<c:doughnutChart><c:varyColors val="1"/>')
    expect(donut.match(/<c:dPt>/g)!.length).toBe(4)
    expect(donut).toContain('<c:holeSize val="62"/>')
    expect(text('ppt/charts/chart3.xml')).toContain('<c:grouping val="stacked"/>')
    expect(text('ppt/charts/chart3.xml')).toContain('<c:overlap val="100"/>')
  })
  test('the status table and the timeline in S3', () => {
    const { text } = entries(s3Deck('ko'), 'S3')
    const status = text('ppt/slides/slide3.xml')!
    expect(status).toContain('<a:tbl>')
    expect(status).toContain('<a:t>지연</a:t>')
    // the status cell is tinted in the cell itself (moves with the table)
    expect(/<a:tc>(?:(?!<\/a:tc>)[\s\S])*<a:t>지연<\/a:t>(?:(?!<\/a:tc>)[\s\S])*<a:solidFill>/.test(status)).toBe(true)
  })
})

describe('artifact_doc creates S1 from content and reads it back', () => {
  let A: CApp
  let rpc = 0
  beforeAll(async () => { A = await makeCApp('artifacts-s1s3') })
  afterAll(async () => { await A.close() })
  const call = async (args: Record<string, unknown>) => {
    const h = makeHandler(A.ctx.files, A.ctx.db, A.toolCtx('alice', null))
    const r = await h({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name: 'artifact_doc', arguments: args } })
    return { text: r.result.content[0].text as string, isError: !!r.result.isError }
  }
  test('templates, create, read', async () => {
    const list = await call({ action: 'templates' })
    expect(list.text).toContain('S1@1 (slides)')
    expect(list.text).toContain('S3@1 (slides)')
    const made = await call({ action: 'create', template: 'S1', title: '4분기 영업 보고', content: s1Deck('ko') })
    expect(made.isError, made.text).toBe(false)
    const id = /\(id ([A-Za-z0-9_-]{22}),/.exec(made.text)![1]!
    expect(made.text).toContain('saved as users/alice/Artifacts/4분기 영업 보고.tslides')
    const back = await call({ action: 'read', id })
    expect(back.isError).toBe(false)
    expect(back.text).toContain('Showing version 1 of 1')
    expect(back.text).toContain('"4분기 영업 실적과 *내년 계획*"')
    expect(back.text).toContain('"layout": "two-column"')
  })
  test('content that does not fit comes back as problems and saves nothing', async () => {
    const c = s3Deck('ko')
    ;(c.slides[3]!.slots.milestones as { rows: string[][] }).rows[0]![1] = '요구사항 확정과 함께 일정, 예산, 담당자, 외부 협력사 계약 조건, 보안 검토 결과와 개인정보 처리 방침까지 모두 정리해 경영진 승인을 받는 날'
    const r = await call({ action: 'create', template: 'S3', title: '주간 보고', content: c })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Some text does not fit its box. Nothing was saved.')
    expect(r.text).toContain('- slides[3].slots.milestones.rows[0][1]:')
  })
})

describe('extreme numbers never reach the page as NaN or Infinity', () => {
  const withChart = (chart: unknown) => { const c = s1Deck('ko'); c.slides[5]!.slots.chart = chart; return c }
  const cases: [string, unknown, string][] = [
    ['stacked [1.7e308, 1.7e308]', { type: 'stacked', labels: ['a', 'b'], series: [{ name: 'x', values: [1.7e308, 1.7e308] }] }, 'slides[5].slots.chart.series[0].values[0]'],
    ['bar [1.7e308, -1.7e308]', { type: 'bar', labels: ['a', 'b'], series: [{ name: 'x', values: [1.7e308, -1.7e308] }] }, 'slides[5].slots.chart.series[0].values[1]'],
    ['donut whose sum overflows', { type: 'donut', labels: ['a', 'b', 'c'], series: [{ name: 'x', values: [1e308, 1e308, 1e308] }] }, 'slides[5].slots.chart.series[0].values[2]'],
  ]
  for (const [name, chart, path] of cases) {
    test(`${name}: refused with its path`, async () => {
      const r = await validateArtifact(S1, withChart(chart), { canRead: () => true })
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.stage).toBe('schema')
        expect(r.problems.map((p) => p.path)).toContain(path)
        expect(r.problems[0]!.message).toMatch(/at (most|least) -?1e\+15/)
      }
    })
    test(`${name}: a layout of unchecked content still draws finite numbers`, () => {
      const out = layout('S1', withChart(chart))
      const json = JSON.stringify(out.slides[5])
      expect(json).not.toContain('null')
      expect(json).not.toMatch(/NaN|Infinity|∞/)
      const texts = flat(out.slides[5]!.items).flatMap((i) => (i.t === 'text' ? i.lines.flat().map((r) => r.text) : []))
      expect(texts.join(' ')).not.toMatch(/NaN|Infinity|∞/)
    })
  }
  test('bar [5e-324, 0]: within bounds, drawn on a 0..1 axis', async () => {
    const c = withChart({ type: 'bar', labels: ['a', 'b'], series: [{ name: 'x', values: [5e-324, 0] }] })
    expect((await validateArtifact(S1, c, { canRead: () => true })).ok).toBe(true)
    const out = layout('S1', c)
    expect(out.issues).toEqual([])
    expect(JSON.stringify(out.slides[5])).not.toMatch(/null|NaN|Infinity/)
    expect((out.slides[5]!.items.find((i) => i.t === 'chart') as { data: { axis: unknown } }).data.axis).toEqual({ min: 0, max: 1, step: 0.25 })
  })
  test('niceAxis stays finite on anything', () => {
    for (const [lo, hi] of [[1.7e308, 1.7e308], [-1.7e308, 1.7e308], [5e-324, 0], [Number.NaN, 3], [0, Infinity]] as const) {
      const a = niceAxis(lo, hi)
      expect(Number.isFinite(a.min) && Number.isFinite(a.max) && a.step > 0 && a.max > a.min).toBe(true)
    }
  })
})

describe('the fixed words follow the deck\'s visible language', () => {
  test('an English deck with Korean speaker notes stays English', () => {
    const c = s1Deck('en')
    for (const s of c.slides) s.notes = '발표할 때 이 숫자를 천천히 읽어 주세요. 질문은 마지막에 받습니다.'
    expect(langOf(c)).toBe('en')
    const out = layout('S1', c)
    const words = out.slides.flatMap((s) => flat(s.items)).flatMap((i) => (i.t === 'text' ? i.lines.flat().map((r) => r.text) : []))
    expect(words).toContain('KEY TAKEAWAY')
    expect(words).not.toContain('핵심')
  })
  test('an English deck with a Korean name in a table and one in a bullet stays English', () => {
    const c = s1Deck('en')
    ;(c.slides[6]!.slots.table as { rows: (string | number)[][] }).rows[0]![0] = '서울 본사'
    ;(c.slides[3]!.slots.points as string[])[0] = 'Revenue of 9.0 billion won (김하늘 team), up 18%'
    expect(langOf(c)).toBe('en')
  })
  test('a Korean deck with English product names is Korean', () => {
    const c = s1Deck('ko')
    ;(c.slides[3]!.slots.points as string[])[0] = 'Trina AX Enterprise Plan 매출 증가'
    expect(langOf(c)).toBe('ko')
  })
})

describe('pictures are recognised by their full signature', () => {
  test('PNG, JPEG, GIF and WebP; a truncated or look-alike header is not', () => {
    expect(extOf(logo)).toBe('png')
    expect(extOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
    expect(extOf(new Uint8Array([0x89, 0x50, 0x00, 0x00, 0x0d, 0x0a, 0x1a, 0x0a]))).toBeNull()
    expect(extOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).toBe('jpeg')
    expect(extOf(new Uint8Array([0xff, 0xd8, 0x00]))).toBeNull()
    expect(extOf(new TextEncoder().encode('GIF89a....'))).toBe('gif')
    expect(extOf(new TextEncoder().encode('GIF87a....'))).toBe('gif')
    expect(extOf(new TextEncoder().encode('GIxx'))).toBeNull()
    expect(extOf(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp')
    expect(extOf(new TextEncoder().encode('XXXX\0\0\0\0WEBPVP8 '))).toBeNull()
  })
})
