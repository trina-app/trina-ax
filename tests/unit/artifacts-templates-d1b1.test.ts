// The built-in report (D1 보고서) and dashboard (B1 KPI 대시보드) templates (artifacts PR 10; plan
// docs/AGENTS/plan/20261209-1714-artifacts-templates-d1-b1.md): every block and tile kind in Korean and English lays out
// with no problem, and its outputs keep their hashes (golden: the preview, the typst source of the PDF, the DOCX entries,
// the dashboard's display list; a change has to be explained in its PR with the snapshot); overflow
// becomes a problem with an exact path; charts stay bounded; the fixed words follow the visible language; the Word file
// has its headings, tables, charts and footer; pictures go in only by their bytes; the artifact_doc tool creates both
// and reads them back. Made-up companies and people only (tests/lib/artifact-d1b1-fixtures.ts).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { makeHandler } from '../../server/src/mcp/protocol'
import { which } from '../../server/src/config'
import { pdfPageCount } from '../../server/src/files/html-pdf'
import { pretendardDir } from '../../server/src/artifacts/engine/fonts'
import { renderAvailable } from '../../server/src/artifacts/engine/raster'
import { artifactDocPages } from '../../server/src/artifacts/http'
import { artifactTemplate, catalogueText } from '../../server/src/artifacts/catalogue'
import { flat } from '../../server/src/artifacts/engine/display'
import { readZip } from '../../server/src/files/zip-write'
import type { DashboardContent, DocumentContent } from '../../server/src/artifacts/model'
import { validateArtifact } from '../../server/src/artifacts/validate'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { D1, D1_PRINT, D1_WORD, planDoc } from '../../server/src/artifacts/templates/d1'
import { B1, B1_PRINT, layoutBoard } from '../../server/src/artifacts/templates/b1'
import { langOfBoard, langOfDoc } from '../../server/src/artifacts/templates/print'
import { b1Board, d1Doc } from '../lib/artifact-d1b1-fixtures'
import { LOGO_PATH, logoPng, tokensOf } from '../lib/artifact-s1s3-fixtures'
import { sha, shaZipEntries } from '../lib/intro-deck-golden'
import { makeCApp, type CApp } from '../lib/c-app'

setDefaultTimeout(60_000)
registerBuiltInTemplates()
const logo = logoPng()
const read = (src: string) => (src === LOGO_PATH ? logo : null)
const OK = { canRead: () => true }
const texts = (items: Parameters<typeof flat>[0]) => flat(items).flatMap((i) => (i.t === 'text' ? i.lines.flat().map((r) => r.text) : []))

const D_CASES: { name: string; lang: 'ko' | 'en'; tokens: Parameters<typeof tokensOf>[0]; logo?: boolean }[] = [
  { name: 'D1 ko', lang: 'ko', tokens: {} },
  { name: 'D1 en', lang: 'en', tokens: { footer: 'Hanbit Solutions · internal', confidential: false } },
  { name: 'D1 ko serif no logo', lang: 'ko', tokens: { font: 'noto-serif-kr', primary: '#7048e8' }, logo: false },
]
const B_CASES: { name: string; lang: 'ko' | 'en'; tokens: Parameters<typeof tokensOf>[0] }[] = [
  { name: 'B1 ko', lang: 'ko', tokens: {} },
  { name: 'B1 en', lang: 'en', tokens: { footer: 'Hanbit Solutions · internal', confidential: false } },
  { name: 'B1 ko ink', lang: 'ko', tokens: { theme: 'ink', primary: '#7048e8', secondary: '#f59f00' } },
]

describe('D1 and B1: every block and tile, golden', () => {
  for (const c of D_CASES) {
    test(c.name, async () => {
      const tokens = tokensOf(c.tokens, c.logo !== false)
      const doc = d1Doc(c.lang)
      expect(planDoc(doc, tokens).issues).toEqual([])
      // pages with pictures by team path: an inlined PNG's deflate bytes differ between Bun versions (the DOCX entries
      // are hashed by their pixels)
      const o = { tokens, lang: c.lang, title: c.name, fontCss: '/vendor/fonts/pretendard.css' }
      const hashes = {
        html: sha(D1_PRINT.html(doc, o)),
        typst: sha(D1_PRINT.typst!(doc, { ...o, read }).source),
        docx: shaZipEntries(await D1_WORD.docx(doc, { ...o, read, created: '2026-12-09T00:00:00Z' })),
      }
      expect(hashes).toMatchSnapshot()
    })
  }
  for (const c of B_CASES) {
    test(c.name, () => {
      const tokens = tokensOf(c.tokens)
      const board = b1Board(c.lang)
      const out = layoutBoard(board, { tokens, title: c.name })
      expect(out.issues).toEqual([])
      const o = { tokens, lang: c.lang, title: c.name, read, fontCss: '/vendor/fonts/pretendard.css' }
      const hashes = {
        html: sha(B1_PRINT.html(board, { ...o, read: undefined })),
        list: sha(JSON.stringify(out.slides[0])),
        typst: sha(B1_PRINT.typst!(board, o).source),
      }
      expect(hashes).toMatchSnapshot()
    })
  }

  test('the same content gives the same Word file', async () => {
    const o = { tokens: tokensOf(), lang: 'ko' as const, title: 't', read, created: '2026-12-09T00:00:00Z' }
    expect(shaZipEntries(await D1_WORD.docx(d1Doc('ko'), o))).toBe(shaZipEntries(await D1_WORD.docx(d1Doc('ko'), o)))
  })

  test('the content passes the server\'s whole check (schema, fit, layout)', async () => {
    for (const [t, c] of [[D1, d1Doc('ko')], [D1, d1Doc('en')], [B1, b1Board('ko')], [B1, b1Board('en')]] as const) {
      const r = await validateArtifact(t, c, OK)
      expect(r.ok, JSON.stringify(r)).toBe(true)
    }
  })

  test('registered in the catalogue', () => {
    expect(artifactTemplate('D1')).toBe(D1)
    expect(artifactTemplate('B1')).toBe(B1)
    expect(Object.keys(B1.layouts)).toEqual(['kpi', 'trend', 'breakdown', 'table'])
    expect(catalogueText('document')).toContain('D1@1 (document) Report / 보고서')
    const board = catalogueText('dashboard')
    expect(board).toContain('B1@1 (dashboard) KPI dashboard / KPI 대시보드')
    expect(board).toContain('  - kpi: stat: number {value, label, delta?, unit?}')
    // the export offers Word for a template with a writer (D1), PDF through typst for both
    expect(D1.word).toBe(D1_WORD as never)
    expect(B1.word).toBeUndefined()
    expect(typeof D1.print!.typst).toBe('function')
    expect(typeof B1.print!.typst).toBe('function')
  })

  test('the preview runs no script; the PDF is typst with the running header, footer and contents', () => {
    const o = { tokens: tokensOf(), lang: 'ko' as const, title: '보고', read }
    const html = D1_PRINT.html(d1Doc('ko'), o)
    expect(html).not.toContain('<script')
    expect(html).toContain('<h2 class="h l1" id="h-0"><span class="n">1</span><span>요약</span></h2>')
    expect(html).toContain('표 1.')
    expect(html).toContain('그림 3.')
    const t = D1_PRINT.typst!(d1Doc('ko'), o)
    expect(t.source).toContain('#set page(paper: "a4"')
    expect(t.source).toContain('header: context { if here().page() > 1 {')
    expect(t.source).toContain('counter(page).display()')
    expect(t.source).toContain('#outline(title: none, depth: 2')
    expect(t.source).toContain('"한빛솔루션 · 사내 자료"')
    expect(t.source).toContain('"대외비"')
    expect(t.source).toContain('"표 1."')
    expect(t.source).toContain('"그림 3."')
    expect(t.files.map(([n]) => n)).toEqual(['logo.png', 'fig8.svg', 'fig15.svg', 'fig16.svg'])
    expect(B1_PRINT.html(b1Board('ko'), o)).not.toContain('<script')
  })

  // review of #1318: every field the typst source carries, and a colour that is no colour
  const PROBE = '") #panic("x") ] #eval("1") \\ $x$ <lab> @ref #link("http://x") */ //'
  const hostile = (): DocumentContent => ({
    meta: { title: `*${PROBE}*`, date: PROBE, author: PROBE, docNo: PROBE },
    blocks: [
      { t: 'heading', level: 1, text: PROBE },
      { t: 'heading', level: 2, text: `*${PROBE}*` },
      { t: 'heading', level: 3, text: PROBE },
      { t: 'para', text: `${PROBE}\n*${PROBE}*` },
      { t: 'bullets', items: [PROBE, `*${PROBE}*`] },
      { t: 'table', caption: PROBE, columns: [PROBE, 'n'], rows: [[PROBE, 1], ['서울', PROBE]] },
      { t: 'chart', type: 'bar', title: PROBE, labels: [PROBE, 'b'], series: [{ name: PROBE, values: [1, 2] }] },
      { t: 'callout', text: PROBE, tone: 'warn' },
      { t: 'callout', text: `*${PROBE}*` },
      { t: 'signature', names: [PROBE, '팀장'] },
      { t: 'pagebreak' },
      { t: 'para', text: 'end' },
    ],
  })
  const hostileTokens = () => tokensOf({ primary: 'red") #panic("c', secondary: '#12b886") #eval("2', footer: PROBE })
  /** the source with every string literal emptied: what typst reads as markup and code */
  const outsideLiterals = (src: string) => src.replace(/"(?:[^"\\]|\\.)*"/g, '""')
  test('content never becomes typst markup or code: every field, the footer and a bad colour', () => {
    const t = D1_PRINT.typst!(hostile(), { tokens: hostileTokens(), lang: 'en', title: PROBE, read })
    const outside = outsideLiterals(t.source)
    for (const bad of ['panic', 'eval', 'link(', 'http', '$x', '<lab>', '@ref', '*/', '//', 'red', '\\ ']) expect(outside).not.toContain(bad)
    // the probe is there, as data: whole as one escaped literal in the fields set as one string (the document and header
    // title, date, author, footer, caption, cells, a signature name; a running text is split into its words)
    const literal = '"\\") #panic(\\"x\\") ] #eval(\\"1\\") \\\\ $x$ <lab> @ref #link(\\"http://x\\") */ //"'
    expect(t.source.split(literal).length - 1).toBeGreaterThanOrEqual(10)
    expect(t.source).toContain('"#panic(\\"x\\")"')
    // colours only as checked rgb("#rrggbb")
    for (const m of t.source.matchAll(/rgb\(("[^"]*")\)/g)) expect(m[1]).toMatch(/^"#[0-9a-f]{6}"$/i)
    // the chart's SVG: the probe escaped as text, no markup of its own
    const svg = new TextDecoder().decode(t.files.find(([n]) => n.endsWith('.svg'))![1])
    expect(svg).not.toContain('<lab>')
    expect(svg).toContain('&lt;lab&gt;')
  })
  test('the old probe in the title, a paragraph and a cell', () => {
    const doc = d1Doc('en')
    const evil = '#import "/etc/passwd": * ") #panic("x") ]#eval("1") \\ $x$ <l> @r'
    doc.meta.title = evil.slice(0, 60)
    doc.blocks[1] = { t: 'para', text: evil }
    ;(doc.blocks[10] as { rows: (string | number)[][] }).rows[0]![0] = '"]) #panic("x")'
    const outside = outsideLiterals(D1_PRINT.typst!(doc, { lang: 'en', title: '") #panic("t' }).source)
    for (const bad of ['panic', 'import', 'eval']) expect(outside).not.toContain(bad)
  })

  // the real typst (skipped where it or the bundled Pretendard is missing): the fixture compiles to its pages with the
  // running header and footer, and the hostile document compiles too (an escape would be a typst error or a panic)
  const typstPdf = (doc: { source: string; files: [string, Uint8Array][] }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd1-typst-'))
    try {
      fs.writeFileSync(path.join(dir, 'main.typ'), doc.source)
      for (const [n, b] of doc.files) fs.writeFileSync(path.join(dir, n), b)
      const bin = process.env.MYCEL_TYPST_BIN ?? which('typst')!
      const r = Bun.spawnSync([bin, 'compile', '--font-path', pretendardDir()!, '--root', dir, path.join(dir, 'main.typ'), path.join(dir, 'out.pdf')], { stderr: 'pipe' })
      if (r.exitCode !== 0) throw new Error(`typst failed: ${r.stderr.toString().slice(-800)}`)
      const pdf = fs.readFileSync(path.join(dir, 'out.pdf'))
      const pdftotext = which('pdftotext')
      const text = pdftotext ? Bun.spawnSync([pdftotext, '-layout', path.join(dir, 'out.pdf'), '-']).stdout.toString() : null
      return { pdf, text }
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }
  /** every character a PDF's fonts map back to Unicode (typst writes a ToUnicode map for the glyphs it used) */
  const usedChars = (pdf: Buffer) => {
    const out = new Set<string>()
    const raw = pdf.toString('latin1')
    for (const m of raw.matchAll(/stream\r?\n/g)) {
      const start = m.index! + m[0].length
      const end = raw.indexOf('endstream', start)
      let body: Buffer
      try { body = zlib.inflateSync(pdf.subarray(start, end)) } catch { continue }
      const t = body.toString('latin1')
      if (!t.includes('beginbfchar') && !t.includes('beginbfrange')) continue
      for (const h of t.matchAll(/<([0-9A-Fa-f]{4,})>\s*(?=[\r\n<])/g)) {
        const hex = h[1]!
        for (let i = 0; i + 4 <= hex.length; i += 4) out.add(String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16)))
      }
    }
    return out
  }
  test.skipIf(!renderAvailable())('the D1 fixture compiles with the real typst: six A4 pages, the header and the footer on them', () => {
    const title = 'Quarterly review Zephyr'
    const { pdf, text } = typstPdf(D1_PRINT.typst!(d1Doc('en'), { tokens: tokensOf({ footer: 'Hanbit Solutions · internal' }), lang: 'en', title, read }))
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(pdfPageCount(pdf)).toBe(6)
    expect(pdf.toString('latin1')).toMatch(/\/MediaBox\s*\[0 0 595\.\d+ 841\.\d+\]/)
    if (text) {
      const pages = text.split('\f').filter((p) => p.trim())
      expect(pages.length).toBe(6)
      // not on the cover; on every page after it: the title, the footer, the confidential mark and the page number
      expect(pages[0]).not.toContain(title)
      pages.slice(1).forEach((p, i) => {
        expect(p).toContain(title)
        expect(p).toContain('Hanbit Solutions · internal')
        expect(p).toContain('Confidential')
        expect(p).toMatch(new RegExp(`\\b${i + 2}\\s*$`))
      })
      expect(pages[1]).toContain('Contents')
      expect(pages[1]).toMatch(/Summary[\s.\u2060]+3/)
    } else {
      // no pdftotext here: the header's and footer's characters are among the glyphs the PDF uses
      const used = usedChars(pdf)
      for (const ch of new Set([...'Zephyr Hanbit Confidential'.replace(/ /g, '')])) expect(used.has(ch)).toBe(true)
    }
  })
  test.skipIf(!renderAvailable())('the hostile document compiles too, to pages that show the probe as text', () => {
    const { pdf, text } = typstPdf(D1_PRINT.typst!(hostile(), { tokens: hostileTokens(), lang: 'en', title: PROBE, read }))
    expect(pdfPageCount(pdf)).toBeGreaterThanOrEqual(3)
    if (text) expect(text).toContain('#panic("x")')
  })

  test('text from the content is escaped everywhere', async () => {
    const doc = d1Doc('en')
    doc.blocks[1] = { t: 'para', text: '<img src=x onerror=alert(1)> & "quotes"' }
    ;(doc.blocks[10] as { rows: (string | number)[][] }).rows[0]![0] = '</td><script>x</script>'
    const html = D1_PRINT.html(doc, { lang: 'en', title: '<b>t</b>' })
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<script>x')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quotes&quot;')
    expect(html).toContain('<title>&lt;b&gt;t&lt;/b&gt;</title>')
    const board = b1Board('en')
    board.filters = ['<i>x</i>']
    expect(B1_PRINT.html(board, { lang: 'en', title: 'x' })).not.toContain('<i>x</i>')
  })
})

describe('overflow and order are problems with a path and a reason', () => {
  const docIssues = (c: DocumentContent) => planDoc(c, tokensOf()).issues
  test('a table cell with a word wider than its column', () => {
    const c = d1Doc('ko')
    ;(c.blocks[10] as { rows: (string | number)[][] }).rows[1]![0] = 'https://example.com/reports/2026/q4/regions/busan/sales-detail-by-month'
    expect(docIssues(c).map((i) => i.path)).toContain('blocks[10].rows[1][0]')
  })
  test('a heading longer than two lines', () => {
    const c = d1Doc('ko')
    c.blocks[0] = { t: 'heading', level: 1, text: '이번 분기 영업 실적과 지역별 매출, 재계약률, 신규 고객 유입 경로와 다음 분기에 이어서 해야 할 일과 남은 과제와 담당자별 일정과 예산, 그리고 협력사 계약 조건 정리' }
    const iss = docIssues(c)
    expect(iss[0]!.path).toBe('blocks[0].text')
    expect(iss[0]!.reason).toMatch(/characters do not fit 2 lines \(about \d+ fit\): shorten it/)
  })
  test('a level 2 heading before any level 1, a level 3 without a level 2', () => {
    const c: DocumentContent = { meta: { title: 't', date: 'd', author: 'a' }, blocks: [{ t: 'heading', level: 2, text: 'A' }, { t: 'heading', level: 1, text: 'B' }, { t: 'heading', level: 3, text: 'C' }] }
    expect(docIssues(c).map((i) => i.path)).toEqual(['blocks[0].level', 'blocks[2].level'])
  })
  test('a chart label too long for its place on the axis', () => {
    const c = d1Doc('ko')
    ;(c.blocks[8] as { labels: string[] }).labels[0] = '7월첫째주부터셋째주까지의합계금액'
    expect(docIssues(c).map((i) => i.path)).toContain('blocks[8].labels[0]')
  })
  test('more than 40 pages, a page break at the end, a cover title over three lines', () => {
    const c = d1Doc('ko')
    const para = { t: 'para' as const, text: '하반기 모든 달의 매출이 지난해보다 높았습니다. '.repeat(120) }
    c.blocks.push(...Array.from({ length: 60 }, () => para), { t: 'pagebreak' })
    c.meta.title = '2026년 4분기 영업 실적과 지역별 매출 분석, 재계약률 개선 결과, 신규 고객 유입 경로별 성과와 2027년 1분기 영업 계획 및 담당자 충원 요청'
    const iss = docIssues(c)
    expect(iss.find((i) => i.path === 'blocks')?.reason).toMatch(/^about \d+ A4 pages; a report holds at most 40/)
    expect(iss.map((i) => i.path)).toContain(`blocks[${c.blocks.length - 1}]`)
    expect(iss.map((i) => i.path)).toContain('meta.title')
  })
  test('the problems stop a save', async () => {
    const c = d1Doc('en')
    ;(c.blocks[8] as { labels: string[] }).labels[0] = 'JulyFirstThroughThirdWeekTotal'
    const r = await validateArtifact(D1, c, OK)
    expect(r.ok).toBe(false)
    if (!r.ok) { expect(r.stage).toBe('fit'); expect(r.problems.map((p) => p.path)).toEqual(['blocks[8].labels[0]']) }
  })

  const boardIssues = (c: DashboardContent) => layoutBoard(c, { tokens: tokensOf(), title: 't' }).issues
  test('a tile wider or narrower than its kind', () => {
    const c = b1Board('ko')
    c.tiles[0]!.w = 2
    c.tiles[4]!.w = 1
    const paths = boardIssues(c).map((i) => i.path)
    expect(paths).toContain('tiles[0].w')
    expect(paths).toContain('tiles[4].w')
  })
  test('a KPI value too long for its tile, a breakdown label too long, a table too tall', () => {
    const c = b1Board('ko')
    ;(c.tiles[0]!.slots.stat as { value: number }).value = 123456789012345
    ;(c.tiles[5]!.slots.chart as { labels: string[] }).labels[0] = '서울특별시강남구테헤란로본사영업소'
    const t = c.tiles[6]!.slots.table as { rows: (string | number)[][] }
    t.rows.push(['프리미엄 플러스 연간 계약 묶음 상품', 1, '1%'], ['스타터 라이트 월간', 1, '1%'], ['교육 패키지 심화 과정', 1, '1%'])
    const paths = boardIssues(c).map((i) => i.path)
    expect(paths).toContain('tiles[0].slots.stat.value')
    expect(paths).toContain('tiles[5].slots.chart.labels[0]')
    expect(paths).toContain('tiles[6].slots.table.rows')
  })
  test('more rows than one page holds', () => {
    const c = b1Board('ko')
    c.tiles.push({ ...c.tiles[4]!, w: 4 }, { ...c.tiles[4]!, w: 4 })
    expect(boardIssues(c).find((i) => i.path === 'tiles')?.reason).toMatch(/rows of tiles do not fit one page/)
  })
  test('an unknown tile layout or slot is a schema problem', async () => {
    const c = b1Board('en') as unknown as { tiles: { layout: string; slots: Record<string, unknown> }[] }
    c.tiles[0]!.layout = 'gauge'
    c.tiles[1]!.slots.colour = '#ff0000'
    const r = await validateArtifact(B1, c, OK)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problems.map((p) => p.path)).toEqual(['tiles[0].layout', 'tiles[1].slots'])
  })
})

describe('charts stay bounded', () => {
  const extreme = [1.7e308, -1.7e308]
  test('the schema refuses values beyond ±1e15 with their path', async () => {
    const d = d1Doc('ko')
    d.blocks[8] = { t: 'chart', type: 'bar', labels: ['a', 'b'], series: [{ name: 'x', values: extreme }] }
    const r = await validateArtifact(D1, d, OK)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problems.map((p) => p.path)).toContain('blocks[8].series[0].values[0]')
    const b = b1Board('ko')
    ;(b.tiles[4]!.slots.chart as { series: { values: number[] }[] }).series[0]!.values = [1e308, 1, 2, 3, 4, 5]
    const rb = await validateArtifact(B1, b, OK)
    expect(rb.ok).toBe(false)
    if (!rb.ok) expect(rb.problems.map((p) => p.path)).toContain('tiles[4].slots.chart.series[0].values[0]')
  })
  test('a layout of unchecked content still draws finite numbers (column, area, bars)', () => {
    const d = d1Doc('ko')
    d.blocks[8] = { t: 'chart', type: 'stacked', labels: ['a', 'b'], series: [{ name: 'x', values: [1.7e308, 1.7e308] }] }
    const plan = planDoc(d, tokensOf())
    const chart = plan.blocks[8] as { chart: { draw: unknown[] } }
    expect(JSON.stringify(chart.chart.draw)).not.toMatch(/NaN|Infinity|null/)
    const b = b1Board('ko')
    ;(b.tiles[4]!.slots.chart as { series: { values: number[] }[] }).series[0]!.values = [Number.NaN, 1e308, -1e308, 0, 1, 2]
    ;(b.tiles[5]!.slots.chart as { series: { values: number[] }[] }).series[0]!.values = [1.7e308, 1, 2, 3, Infinity]
    const page = layoutBoard(b, { tokens: tokensOf(), title: 't' }).slides[0]!
    expect(JSON.stringify(page)).not.toMatch(/NaN|Infinity|null/)
    expect(texts(page.items).join(' ')).not.toMatch(/NaN|Infinity|∞/)
  })
  test('the trend draws an area under its line; the breakdown draws bars from zero on a nice axis', () => {
    const page = layoutBoard(b1Board('ko'), { tokens: tokensOf(), title: 't' }).slides[0]!
    const charts = page.items.filter((i) => i.t === 'chart') as { draw: { t: string; role?: string }[]; data: { axis?: unknown } }[]
    expect(charts[0]!.draw.some((d) => d.t === 'path' && d.role === 'area')).toBe(true)
    expect(charts[1]!.data.axis).toEqual({ min: 0, max: 15, step: 5 })
  })
})

describe('the fixed words follow the visible language', () => {
  test('an English report with Korean names in a table and a signature row stays English', () => {
    const c = d1Doc('en')
    ;(c.blocks[10] as { rows: (string | number)[][] }).rows.forEach((r) => { r[0] = '서울 본사 영업팀' })
    c.blocks[c.blocks.length - 1] = { t: 'signature', names: ['김하늘', '박서준', '이도윤'] }
    expect(langOfDoc(c)).toBe('en')
    const html = D1_PRINT.html(c, { lang: 'en', title: 't' })
    expect(html).toContain('Table 1.')
    expect(html).not.toContain('표 1.')
  })
  test('a Korean report with English product names is Korean', () => {
    const c = d1Doc('ko')
    c.blocks[1] = { t: 'para', text: 'Trina AX Enterprise Plan 매출이 크게 늘었습니다.' }
    expect(langOfDoc(c)).toBe('ko')
  })
  test('an English dashboard with Korean table cells and chart labels stays English', () => {
    const c = b1Board('en')
    ;(c.tiles[5]!.slots.chart as { labels: string[] }).labels = ['서울', '부산', '대구', '광주', '대전']
    ;(c.tiles[6]!.slots.table as { rows: (string | number)[][] }).rows.forEach((r) => { r[0] = '프리미엄' })
    expect(langOfBoard(c)).toBe('en')
    expect(langOfBoard(b1Board('ko'))).toBe('ko')
  })
})

describe('the Word file', () => {
  const docx = async (lang: 'ko' | 'en' = 'ko', r: (s: string) => Uint8Array | null = read) => {
    const files = readZip(await D1_WORD.docx(d1Doc(lang), { tokens: tokensOf(), lang, title: lang === 'ko' ? '4분기 영업 보고' : 'Q4 report', read: r }))
    const text = (name: string) => { const e = files.find((f) => f.name === name); return e ? new TextDecoder().decode(e.data) : '' }
    return { files, text }
  }
  test('opens as a Word file with headings, a contents field, tables, native charts, header and footer', async () => {
    const { files, text } = await docx()
    const doc = text('word/document.xml')
    expect(doc.match(/<w:pStyle w:val="Heading1"\/>/g)!.length).toBe(4)
    expect(doc.match(/<w:pStyle w:val="Heading2"\/>/g)!.length).toBe(3)
    expect(doc).toContain('<w:pStyle w:val="Heading3"/>')
    expect(doc).toContain('TOC \\h \\o &quot;1-2&quot;')
    expect(doc).toContain('<w:t xml:space="preserve">요약</w:t>')
    // the region table (5 rows and the header, repeated on a new page) and the signature table
    expect(doc.match(/<w:tbl>/g)!.length).toBe(2)
    expect(doc).toContain('<w:tblHeader/>')
    expect(doc).toContain('<w:t xml:space="preserve">서울</w:t>')
    expect(doc).toContain('<w:t xml:space="preserve">42.5</w:t>')
    expect(files.filter((f) => /^word\/charts\/chart\d+\.xml$/.test(f.name)).length).toBe(3)
    expect(files.some((f) => f.name.startsWith('word/embeddings/') && f.name.endsWith('.xlsx'))).toBe(true)
    expect(doc).not.toContain('[[chart-')
    const footer = files.filter((f) => /^word\/footer\d+\.xml$/.test(f.name)).map((f) => new TextDecoder().decode(f.data)).join('')
    expect(footer).toContain('한빛솔루션 · 사내 자료')
    expect(footer).toContain('대외비')
    expect(footer).toContain('PAGE')
    const header = files.filter((f) => /^word\/header\d+\.xml$/.test(f.name)).map((f) => new TextDecoder().decode(f.data)).join('')
    expect(header).toContain('4분기 영업 보고')
    expect(header).toContain('<a:blip r:embed=')
    expect(text('word/settings.xml')).toContain('<w:updateFields/>')
    // Latin in Pretendard; Hangul in Malgun Gothic, so a reader without Pretendard still sees the Korean text
    expect(text('word/styles.xml')).toContain('w:ascii="Pretendard"')
    expect(text('word/styles.xml')).toContain('w:eastAsia="Malgun Gothic"')
    expect(text('word/fontTable.xml')).toContain('<w:font w:name="Pretendard"><w:altName w:val="Malgun Gothic"/><w:charset w:val="81"/>')
    expect(text('word/styles.xml')).toContain('w:eastAsia="ko-KR"')
    expect(text('docProps/core.xml')).toContain('>2026-01-01T00:00:00Z</dcterms:created>')
  })
  test('the logo goes in by its bytes: a WebP or bytes that are no picture are left out', async () => {
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ' + 'x'.repeat(40))
    for (const bytes of [webp, new TextEncoder().encode('not a picture at all')]) {
      const { files } = await docx('ko', () => bytes)
      expect(files.some((f) => f.name.startsWith('word/media/'))).toBe(false)
    }
    // the page: a WebP is inlined as WebP (its bytes say so), bytes that are no picture are left out
    const o = { tokens: tokensOf(), lang: 'ko' as const, title: 't' }
    expect(D1_PRINT.html(d1Doc('ko'), { ...o, read: () => webp })).toContain('src="data:image/webp;base64,')
    const none = D1_PRINT.html(d1Doc('ko'), { ...o, read: () => new TextEncoder().encode('<svg onload=alert(1)>') })
    expect(none).not.toContain('data:image')
    expect(none).not.toContain('onload')
    expect(B1_PRINT.html(b1Board('ko'), { ...o, read: () => new TextEncoder().encode('GIxx') })).not.toContain('data:image')
    expect(B1_PRINT.html(b1Board('ko'), { ...o, read })).toContain('src="data:image/png;base64,')
  })
  // review of #1318: a fixed chart marker could be forged by the content (the chart moved, or a misleading error)
  test('content equal to an old fixed marker stays text and moves no chart', async () => {
    const c = d1Doc('ko')
    c.blocks.splice(1, 0, { t: 'para', text: '[[chart-1]]' }, { t: 'para', text: '앞에 [[chart-2]] 뒤에 MYCELDOCCHART' })
    const files = readZip(await D1_WORD.docx(c, { tokens: tokensOf(), lang: 'ko', title: 't', read }))
    const doc = new TextDecoder().decode(files.find((f) => f.name === 'word/document.xml')!.data)
    expect(doc).toContain('<w:t xml:space="preserve">[[chart-1]]</w:t>')
    expect(doc).toContain('앞에 [[chart-2]] 뒤에 MYCELDOCCHART')
    expect(doc).not.toMatch(/MYCELDOCCHART[0-9a-f]{24}N/)
    // the three charts stay where their blocks are: the first right after the paragraph before it, after both forged texts
    const firstChart = doc.indexOf('<c:chart ')
    expect(firstChart).toBeGreaterThan(doc.indexOf('11월에는 연말 프로모션'))
    expect(firstChart).toBeGreaterThan(doc.indexOf('[[chart-1]]'))
    expect(doc.match(/<c:chart /g)!.length).toBe(3)
  })
  test('the Word file\'s dates are the version\'s (a value that is no date: the fixed one)', async () => {
    const o = { tokens: tokensOf(), lang: 'ko' as const, title: 't', read }
    const core = async (created?: string) => new TextDecoder().decode(readZip(await D1_WORD.docx(d1Doc('ko'), { ...o, created })).find((f) => f.name === 'docProps/core.xml')!.data)
    expect(await core('2026-12-09T14:02:11.345Z')).toContain('>2026-12-09T14:02:11Z</dcterms:created>')
    expect(await core('2026-12-09T14:02:11.345Z')).toContain('>2026-12-09T14:02:11Z</dcterms:modified>')
    expect(await core('<x>not a date</x>')).toContain('>2026-01-01T00:00:00Z</dcterms:created>')
    expect(await core()).toContain('>2026-01-01T00:00:00Z</dcterms:created>')
  })
})

describe('artifact_doc creates D1 and B1 and reads them back', () => {
  let A: CApp
  let rpc = 0
  beforeAll(async () => { A = await makeCApp('artifacts-d1b1') })
  afterAll(async () => { await A.close() })
  const call = async (args: Record<string, unknown>) => {
    const h = makeHandler(A.ctx.files, A.ctx.db, A.toolCtx('alice', null))
    const r = await h({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name: 'artifact_doc', arguments: args } })
    return { text: r.result.content[0].text as string, isError: !!r.result.isError }
  }
  test('templates, create, read', async () => {
    const list = await call({ action: 'templates' })
    expect(list.text).toContain('D1@1 (document)')
    expect(list.text).toContain('B1@1 (dashboard)')
    const doc = await call({ action: 'create', template: 'D1', title: '4분기 영업 보고서', content: d1Doc('ko') })
    expect(doc.isError, doc.text).toBe(false)
    expect(doc.text).toContain('saved as users/alice/Artifacts/4분기 영업 보고서.tdoc')
    const docId = /\(id ([A-Za-z0-9_-]{22}),/.exec(doc.text)![1]!
    const back = await call({ action: 'read', id: docId })
    expect(back.text).toContain('Showing version 1 of 1')
    expect(back.text).toContain('template D1@1')
    expect(back.text).toContain('"text": "지역별 실적"')
    const board = await call({ action: 'create', template: 'B1', title: '11월 영업 KPI', content: b1Board('ko') })
    expect(board.isError, board.text).toBe(false)
    expect(board.text).toContain('saved as users/alice/Artifacts/11월 영업 KPI.tboard')
    const boardId = /\(id ([A-Za-z0-9_-]{22}),/.exec(board.text)![1]!
    const b2 = await call({ action: 'read', id: boardId })
    expect(b2.text).toContain('template B1@1')
    expect(b2.text).toContain('"layout": "breakdown"')
    // the viewer (#1312) draws both from their print renderer: one scrolling page, static (no script), with the font
    for (const [id, want] of [[docId, '표 1.'], [boardId, '11월 영업 KPI']] as const) {
      const pages = await artifactDocPages(A.ctx, 'alice', id, undefined, 'ko')
      expect(pages.layout).toBe('scroll')
      expect(pages.pages.length).toBe(1)
      expect(pages.pages[0]!.html).toContain(want)
      expect(pages.pages[0]!.html).not.toContain('<script')
      expect(pages.pages[0]!.html).toContain('<link rel="stylesheet" href="/vendor/fonts/')
    }
  })
  test('content that does not fit comes back as problems and saves nothing', async () => {
    const c = b1Board('ko')
    c.tiles[0]!.w = 3
    const r = await call({ action: 'create', template: 'B1', title: 'KPI', content: c })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Nothing was saved.')
    expect(r.text).toContain('- tiles[0].w: a kpi tile is 1 unit wide')
  })
})
