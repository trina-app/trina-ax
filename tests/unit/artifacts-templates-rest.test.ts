// The rest of the built-in templates (artifacts PR 12; plan docs/AGENTS/plan/20261209-1956-artifacts-templates-rest.md):
// S2 KPI·데이터, D2 제안서, D3 회의록, D4 SOP·업무 매뉴얼 and B2 프로젝트 트래커. Every layout, block and tile in Korean
// and English lays out with no problem and keeps its hashes (golden: display lists, previews, typst sources, PPTX and
// DOCX entries; a change has to be explained in its PR with the snapshot); overflow and broken rules are problems with
// exact paths; a budget's total is the server's sum; hostile text in every field stays text in HTML, typst and Word; the
// artifact_doc tool creates each and reads it back; the documents and the dashboard compile with the real typst.
// Made-up companies and people only (tests/lib/artifact-rest-fixtures.ts).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { makeHandler } from '../../server/src/mcp/protocol'
import { which } from '../../server/src/config'
import { pdfPageCount } from '../../server/src/files/html-pdf'
import { pretendardDir } from '../../server/src/artifacts/engine/fonts'
import { renderAvailable } from '../../server/src/artifacts/engine/raster'
import { artifactTemplate, catalogueText } from '../../server/src/artifacts/catalogue'
import { flat, type Rendered } from '../../server/src/artifacts/engine/display'
import { deckHtml, slidePage } from '../../server/src/artifacts/engine/html'
import { buildPptx } from '../../server/src/artifacts/engine/pptx'
import { buildTypst } from '../../server/src/artifacts/engine/typst'
import { readZip } from '../../server/src/files/zip-write'
import type { DashboardContent, DocumentContent, PrintRenderer, DocxWriter, SlidesContent } from '../../server/src/artifacts/model'
import { validateArtifact } from '../../server/src/artifacts/validate'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { S2, S2_ENGINE } from '../../server/src/artifacts/templates/s2'
import { D2, D2_PRINT, D2_STYLE, D2_WORD, D3, D3_PRINT, D3_STYLE, D3_WORD, D4, D4_PRINT, D4_STYLE, D4_WORD } from '../../server/src/artifacts/templates/docs'
import { D1, planDoc, type GridBlock } from '../../server/src/artifacts/templates/d1'
import { B2, B2_PRINT, B2_SPEC } from '../../server/src/artifacts/templates/b2'
import { layoutBoard } from '../../server/src/artifacts/templates/b1'
import { langOfDoc } from '../../server/src/artifacts/templates/print'
import { b2Board, b2BoardTasks, d2Doc, d3Doc, d4Doc, s2Deck } from '../lib/artifact-rest-fixtures'
import { d1Doc } from '../lib/artifact-d1b1-fixtures'
import { LOGO_PATH, logoPng, tokensOf } from '../lib/artifact-s1s3-fixtures'
import { sha, shaZipEntries } from '../lib/intro-deck-golden'
import { makeCApp, type CApp } from '../lib/c-app'

setDefaultTimeout(60_000)
registerBuiltInTemplates()
const logo = logoPng()
const read = (src: string) => (src === LOGO_PATH ? logo : null)
const OK = { canRead: () => true }
const texts = (items: Parameters<typeof flat>[0]) => flat(items).flatMap((i) => (i.t === 'text' ? i.lines.flat().map((r) => r.text) : []))
type SOut = Rendered & { issues: { path: string; reason: string }[] }
const s2 = (c: SlidesContent, tokens = tokensOf()) => S2_ENGINE.layout(c, { tokens }) as SOut

const DOCS = { D2: [D2_PRINT, D2_WORD, d2Doc, D2_STYLE], D3: [D3_PRINT, D3_WORD, d3Doc, D3_STYLE], D4: [D4_PRINT, D4_WORD, d4Doc, D4_STYLE] } as const
type DocId = keyof typeof DOCS
const docOf = (id: DocId, lang: 'ko' | 'en' = 'ko') => (DOCS[id][2] as (l: 'ko' | 'en') => DocumentContent)(lang)
const printOf = (id: DocId) => DOCS[id][0] as PrintRenderer<DocumentContent>
const wordOf = (id: DocId) => DOCS[id][1] as DocxWriter<DocumentContent>

describe('S2, D2, D3, D4 and B2: every layout, block and tile, golden', () => {
  const S_CASES = [
    { name: 'S2 ko', lang: 'ko' as const, tokens: {} },
    { name: 'S2 en', lang: 'en' as const, tokens: { confidential: false, footer: 'Hanbit Solutions · internal' } },
    { name: 'S2 ko ink', lang: 'ko' as const, tokens: { theme: 'ink' as const, primary: '#7048e8', secondary: '#f59f00' } },
  ]
  for (const c of S_CASES) {
    test(c.name, () => {
      const out = s2(s2Deck(c.lang), tokensOf(c.tokens))
      expect(out.issues).toEqual([])
      const pages = Object.fromEntries(out.slides.map((s, i) => [`${i + 1} ${s.kind}`, { list: sha(JSON.stringify(s)), html: sha(slidePage(s, '/vendor/fonts/pretendard.css', '', out.font)) }]))
      expect({
        pages,
        deck: sha(deckHtml(out, { fontCss: '/vendor/fonts/pretendard.css', lang: c.lang, title: c.name })),
        pptx: shaZipEntries(buildPptx(out, { title: c.name, lang: c.lang, read, fonts: null, created: '2026-12-10T00:00:00Z' })),
        typst: sha(buildTypst(out, { title: c.name, lang: c.lang, read }).source),
      }).toMatchSnapshot()
    })
  }
  for (const id of ['D2', 'D3', 'D4'] as const) {
    for (const [lang, tk] of [['ko', {}], ['en', { footer: 'Hanbit Solutions · internal', confidential: false }]] as const) {
      test(`${id} ${lang}`, async () => {
        const tokens = tokensOf(tk)
        const doc = docOf(id, lang)
        expect(planDoc(doc, tokens, DOCS[id][3]).issues).toEqual([])
        const o = { tokens, lang, title: `${id} ${lang}`, fontCss: '/vendor/fonts/pretendard.css' }
        expect({
          html: sha(printOf(id).html(doc, o)),
          typst: sha(printOf(id).typst!(doc, { ...o, read }).source),
          docx: shaZipEntries(await wordOf(id).docx(doc, { ...o, read, created: '2026-12-10T00:00:00Z' })),
        }).toMatchSnapshot()
      })
    }
  }
  for (const [name, board, lang, tk] of [
    ['B2 ko', b2Board('ko'), 'ko', {}], ['B2 en', b2Board('en'), 'en', { footer: 'Hanbit Solutions · internal', confidential: false }],
    ['B2 ko tasks', b2BoardTasks('ko'), 'ko', {}], ['B2 en tasks ink', b2BoardTasks('en'), 'en', { theme: 'ink', primary: '#7048e8', secondary: '#f59f00' }],
  ] as const) {
    test(name, () => {
      const tokens = tokensOf(tk)
      const out = layoutBoard(board, { tokens, title: name }, B2_SPEC)
      expect(out.issues).toEqual([])
      const o = { tokens, lang, title: name, fontCss: '/vendor/fonts/pretendard.css' }
      expect({
        html: sha(B2_PRINT.html(board, o)),
        list: sha(JSON.stringify(out.slides[0])),
        typst: sha(B2_PRINT.typst!(board, { ...o, read }).source),
      }).toMatchSnapshot()
    })
  }

  test('the content passes the server\'s whole check (schema, fit, layout)', async () => {
    const all = [[S2, s2Deck('ko')], [S2, s2Deck('en')], [D2, d2Doc('ko')], [D2, d2Doc('en')], [D3, d3Doc('ko')], [D3, d3Doc('en')], [D4, d4Doc('ko')], [D4, d4Doc('en')], [B2, b2Board('ko')], [B2, b2Board('en')], [B2, b2BoardTasks('ko')], [B2, b2BoardTasks('en')]] as const
    for (const [t, c] of all) {
      const r = await validateArtifact(t, c, OK)
      expect(r.ok, `${t.id} ${JSON.stringify(r)}`).toBe(true)
    }
  })

  test('registered in the catalogue in order, with their layouts and blocks', () => {
    for (const t of [S2, D2, D3, D4, B2]) expect(artifactTemplate(t.id)).toBe(t)
    expect(Object.keys(S2.layouts)).toEqual(['cover', 'big-number', 'chart', 'table', 'comparison', 'closing'])
    expect(Object.keys(B2.layouts)).toEqual(['kpi', 'status', 'burndown', 'tasks', 'milestones'])
    const all = catalogueText()
    const order = ['S1@1', 'S2@1', 'S3@1', 'D1@1', 'D2@1', 'D3@1', 'D4@1', 'B1@1', 'B2@1'].map((id) => all.indexOf(`${id} (`))
    expect(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1]!))).toBe(true)
    const docs = catalogueText('document')
    // D1's line is the one it had (its prompt pin does not move)
    expect(docs).toContain('D1@1 (document) Report / 보고서')
    expect(docs).toContain('  blocks: heading {level 1-3, text}, para {text}, bullets {items}, table {columns, rows, caption?}, chart {type, labels, series}, callout {text, tone?}, signature {names}, pagebreak\nD2@1')
    expect(docs).toContain('D2@1 (document) Proposal / 제안서')
    expect(docs).toContain('budget {columns, rows, caption?, unit?} (number cells; the server adds the total row)')
    expect(docs).toContain('  rules: needs budget, signature')
    expect(docs).toContain('  rules: first facts; needs facts, actions')
    expect(docs).toContain('raci {roles, rows: [{task, cells: one of R|A|C|I|A/R|"" per role}]} (exactly one A a row)')
    expect(catalogueText('slides')).toContain('  - comparison: title: text ≤ 40 chars; left: number {value, label, delta?, unit?}; right: number')
    expect(catalogueText('dashboard')).toContain('  - milestones: title: text ≤ 40 chars; milestones: table {columns, rows} 2–3 cols × 2–8 rows')
    for (const t of [D2, D3, D4]) { expect(typeof t.word!.docx).toBe('function'); expect(typeof t.print!.typst).toBe('function') }
    expect(B2.word).toBeUndefined()
    expect(S2.engine).toBeDefined()
  })

  test('each document has its own first page and contents rule', () => {
    const o = { tokens: tokensOf(), lang: 'ko' as const, title: 't', read }
    const d2 = D2_PRINT.html(d2Doc('ko'), o), d3 = D3_PRINT.html(d3Doc('ko'), o), d4 = D4_PRINT.html(d4Doc('ko'), o)
    expect(d2).toContain('class="sheet cover pcover"')
    expect(d2).toContain('<nav class="sheet toc"')
    expect(d3).not.toContain('class="sheet cover')
    expect(d3).not.toContain('<nav class="sheet toc"')
    expect(d3).toContain('<header class="mh"><span class="kick">회의록</span>')
    expect(d4).toContain('class="sheet cover scover"')
    // the SOP's control sheet shows the newest revision (the last one)
    expect(d4).toContain('<tr><th scope="row">현재 버전</th><td>2.0</td></tr>')
    for (const h of [d2, d3, d4]) expect(h).not.toContain('<script')
    // typst: a memo's footer is on page 1 too, a cover's from page 2
    expect(D3_PRINT.typst!(d3Doc('ko'), o).source).toContain('footer: context { block(')
    expect(D2_PRINT.typst!(d2Doc('ko'), o).source).toContain('footer: context { if here().page() > 1 {')
    expect(D2_PRINT.typst!(d2Doc('ko'), o).source).toContain('#outline(title: none')
    expect(D3_PRINT.typst!(d3Doc('ko'), o).source).not.toContain('#outline(')
  })
})

describe('the blocks a template takes, needs and starts with', () => {
  test('D1 refuses the new blocks; D2, D3 and D4 refuse each other\'s', async () => {
    const c = d1Doc('ko')
    c.blocks.splice(2, 0, { t: 'budget', columns: ['a', 'b'], rows: [['x', 1]] })
    const r = await validateArtifact(D1, c, OK)
    expect(r.ok).toBe(false)
    if (!r.ok) { expect(r.stage).toBe('schema'); expect(r.problems).toEqual([{ path: 'blocks[2].t', message: 'D1 has no "budget" block; it takes heading, para, bullets, table, chart, callout, signature, pagebreak' }]) }
    const d3 = d3Doc('ko')
    d3.blocks.push({ t: 'steps', items: [{ text: 'x' }] })
    const r3 = await validateArtifact(D3, d3, OK)
    expect(!r3.ok && r3.problems.map((p) => p.path)).toEqual([`blocks[${d3.blocks.length - 1}].t`])
  })
  test('a needed block missing, and D3 not starting with its facts', async () => {
    const d2 = d2Doc('ko')
    d2.blocks = d2.blocks.filter((b) => b.t !== 'budget' && b.t !== 'signature')
    const r = await validateArtifact(D2, d2, OK)
    expect(!r.ok && r.problems).toEqual([{ path: 'blocks', message: 'D2 needs a "budget" block' }, { path: 'blocks', message: 'D2 needs a "signature" block' }])
    const d3 = d3Doc('ko')
    d3.blocks.push(d3.blocks.shift()!)
    const r3 = await validateArtifact(D3, d3, OK)
    expect(!r3.ok && r3.problems).toEqual([{ path: 'blocks[0].t', message: 'D3 starts with a "facts" block' }])
    const d4 = d4Doc('en')
    d4.blocks = d4.blocks.filter((b) => b.t !== 'revisions')
    const r4 = await validateArtifact(D4, d4, OK)
    expect(!r4.ok && r4.problems.map((p) => p.message)).toEqual(['D4 needs a "revisions" block'])
  })
  test('RACI: exactly one A and at least one R a row, a cell per role, only R/A/C/I', async () => {
    const d4 = d4Doc('ko')
    const raci = d4.blocks.find((b) => b.t === 'raci') as Extract<DocumentContent['blocks'][number], { t: 'raci' }>
    const at = d4.blocks.indexOf(raci)
    raci.rows[0]!.cells = ['R', 'A', 'A', 'C']
    raci.rows[1]!.cells = ['C', 'A', 'I', '']
    raci.rows[2]!.cells = ['I', 'C']
    raci.rows[3]!.cells = ['A/R', 'X', '', '']
    const r = await validateArtifact(D4, d4, OK)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problems).toEqual([
      { path: `blocks[${at}].rows[3].cells[1]`, message: 'R, A, C or I (joined by "/", e.g. "A/R"), or "" for none' },
      { path: `blocks[${at}].rows[0].cells`, message: '2 roles marked A; exactly one role is accountable (A) for a task' },
      { path: `blocks[${at}].rows[1].cells`, message: 'no role marked R; at least one role does the task (R, or "A/R")' },
      { path: `blocks[${at}].rows[2].cells`, message: '2 cells, the block has 4 roles' },
    ])
  })
})

describe('a budget adds up its own total', () => {
  const budgetOf = (c: DocumentContent) => planDoc(c, tokensOf(), D2_STYLE).blocks.find((b) => b.t === 'grid' && b.kind === 'budget') as GridBlock
  test('the total row sums the number columns, never the AI\'s figure', () => {
    const g = budgetOf(d2Doc('ko'))
    expect(g.no).toBe(1)
    expect(g.total!.map((c) => c.text)).toEqual(['합계', '80', '70,000,000'])
    expect(g.align).toEqual(['l', 'r', 'r'])
    expect(D2_PRINT.html(d2Doc('ko'), { lang: 'ko', title: 't' })).toContain('<tr class="sum"><td><b>합계</b></td><td class="n"><b>80</b></td><td class="n"><b>70,000,000</b></td></tr>')
  })
  test('an amount written as text in a column of numbers, and no column of numbers at all', () => {
    const c = d2Doc('ko')
    const i = c.blocks.findIndex((b) => b.t === 'budget')
    const b = c.blocks[i] as { rows: (string | number)[][] }
    b.rows[1]![2] = '18,000,000'
    const iss = planDoc(c, tokensOf(), D2_STYLE).issues
    expect(iss).toEqual([{ path: `blocks[${i}].rows[1][2]`, reason: 'write the amount as a number (1200000, not "1,200,000"), so the total row adds it up; leave the cell "" when there is none' }])
    b.rows = b.rows.map((r) => r.map(String))
    expect(planDoc(c, tokensOf(), D2_STYLE).issues.map((x) => x.path)).toContain(`blocks[${i}].rows`)
  })
})

describe('a budget\'s numbers stay bounded and add up as shown (review of #1325)', () => {
  const withRows = (rows: (string | number)[][]) => {
    const c = d2Doc('ko')
    const i = c.blocks.findIndex((b) => b.t === 'budget')
    ;(c.blocks[i] as { rows: (string | number)[][] }).rows = rows
    return { c, i }
  }
  const budgetOf = (c: DocumentContent) => planDoc(c, tokensOf(), D2_STYLE).blocks.find((b) => b.t === 'grid' && b.kind === 'budget') as GridBlock
  test('the schema refuses an amount beyond ±1e15 with its path', async () => {
    for (const v of [1e308, 1e21, -2e15]) {
      const { c, i } = withRows([['a', 1, v], ['b', 2, 3]])
      const r = await validateArtifact(D2, c, OK)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.problems.map((p) => p.path)).toEqual([`blocks[${i}].rows[0][2]`])
    }
    const { c } = withRows([['a', 1, 1e15], ['b', 2, -1e15]])
    expect((await validateArtifact(D2, c, OK)).ok).toBe(true)
  })
  test('a total beyond the bound is a problem, and nothing shows Infinity or lost digits', () => {
    const big = withRows(Array.from({ length: 3 }, (_, k) => [`r${k}`, 1, 9e14]))
    const iss = planDoc(big.c, tokensOf(), D2_STYLE).issues
    expect(iss).toEqual([{ path: `blocks[${big.i}].rows`, reason: 'column 3\'s total is beyond 1e+15: give the amounts in a larger unit, such as thousands or millions' }])
    // unchecked content (no schema in front): still finite text
    const inf = withRows([['a', 1, 1e308], ['b', 2, 1e308]])
    const p = planDoc(inf.c, tokensOf(), D2_STYLE)
    expect(p.issues.map((x) => x.path)).toContain(`blocks[${inf.i}].rows`)
    expect(JSON.stringify(budgetOf(inf.c))).not.toMatch(/∞|Infinity|NaN|e\+/)
  })
  test('the total is the sum of the shown values; -0 shows as 0', () => {
    const r = withRows([['a', 1, 1.005], ['b', 1, 1.005], ['c', 1, 1.005]])
    const g = budgetOf(r.c)
    expect(g.rows.map((x) => x[2]!.text)).toEqual(['1', '1', '1'])
    expect(g.total![2]!.text).toBe('3')
    const z = withRows([['a', 1, -0.001], ['b', 1, 0.004]])
    const gz = budgetOf(z.c)
    expect(gz.rows.map((x) => x[2]!.text)).toEqual(['0', '0'])
    expect(gz.total![2]!.text).toBe('0')
  })
})

describe('RACI and S2 bounds (review of #1325)', () => {
  test('a letter twice in one RACI cell is refused', async () => {
    const d4 = d4Doc('ko')
    const at = d4.blocks.findIndex((b) => b.t === 'raci')
    const raci = d4.blocks[at] as { rows: { cells: string[] }[] }
    raci.rows[0]!.cells = ['R', 'A/A', '', 'C']
    raci.rows[1]!.cells = ['R/R/R/R', 'A', 'I', '']
    const r = await validateArtifact(D4, d4, OK)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problems.filter((p) => p.message.startsWith('a letter once'))).toEqual([
      { path: `blocks[${at}].rows[0].cells[1]`, message: 'a letter once in a cell ("A/R", not "A/A")' },
      { path: `blocks[${at}].rows[1].cells[0]`, message: 'a letter once in a cell ("A/R", not "A/A")' },
    ])
  })
  test('a number slot beyond ±1e15 is refused; an unchecked one never draws "∞"', async () => {
    const c = s2Deck('ko')
    ;(c.slides[4]!.slots.right as { value: number }).value = 1.7e308
    const r = await validateArtifact(S2, c, OK)
    expect(!r.ok && r.problems.map((p) => p.path)).toEqual(['slides[4].slots.right.value'])
    ;(c.slides[4]!.slots.left as { value: number }).value = -1.7e308
    const page = s2(c).slides[4]!
    expect(texts(page.items).join(' ')).not.toMatch(/∞|Infinity|NaN/)
  })
})

describe('overflow is a problem with its exact path', () => {
  const issues = (id: DocId, c: DocumentContent) => planDoc(c, tokensOf(), DOCS[id][3]).issues.map((i) => i.path)
  const long = 'https://example.com/projects/2027/website-renewal/tracking/requirements-and-acceptance-criteria-v2'
  test('facts, timeline, steps, decisions, actions, RACI and revisions', () => {
    const d2 = d2Doc('ko')
    const fi = d2.blocks.findIndex((b) => b.t === 'facts'), ti = d2.blocks.findIndex((b) => b.t === 'timeline')
    ;(d2.blocks[fi] as { rows: { label: string }[] }).rows[0]!.label = '고객사 담당 부서와 계약 주체 법인명'
    ;(d2.blocks[ti] as { items: { when: string; what: string }[] }).items[1]!.when = '2027년 2월 첫째 주부터'
    ;(d2.blocks[ti] as { items: { what: string }[] }).items[2]!.what = long
    expect(issues('D2', d2)).toEqual([`blocks[${fi}].rows[0].label`, `blocks[${ti}].items[1].when`, `blocks[${ti}].items[2].what`])
    const d3 = d3Doc('en')
    const ai = d3.blocks.findIndex((b) => b.t === 'actions'), di = d3.blocks.findIndex((b) => b.t === 'decisions')
    ;(d3.blocks[ai] as { items: { owner: string }[] }).items[1]!.owner = 'Morgan-Lee-Kim-Choi-Park-Han-Jung'
    ;(d3.blocks[di] as { items: string[] }).items[0] = long.repeat(2)
    expect(issues('D3', d3)).toEqual([`blocks[${di}].items[0]`, `blocks[${ai}].items[1].owner`])
    const d4 = d4Doc('ko')
    const si = d4.blocks.findIndex((b) => b.t === 'steps'), vi = d4.blocks.findIndex((b) => b.t === 'revisions')
    ;(d4.blocks[si] as { items: { warn?: string }[] }).items[2]!.warn = long.repeat(2)
    ;(d4.blocks[vi] as { items: { change: string }[] }).items[0]!.change = long.repeat(2)
    expect(issues('D4', d4)).toEqual([`blocks[${si}].items[2].warn`, `blocks[${vi}].items[0].change`])
  })
  test('too many RACI roles to leave room for the tasks; a memo title over two lines; the page limit', () => {
    const d4 = d4Doc('en')
    const ri = d4.blocks.findIndex((b) => b.t === 'raci')
    const raci = d4.blocks[ri] as { roles: string[]; rows: { cells: string[] }[] }
    raci.roles = ['Customer agent', 'Support lead', 'Finance team', 'Logistics team', 'Legal counsel', 'Security office', 'Head of sales', 'Data protection']
    raci.rows.forEach((r) => { r.cells = ['R', 'A', '', '', '', '', '', ''] })
    expect(issues('D4', d4)).toContain(`blocks[${ri}].roles`)
    const d3 = d3Doc('ko')
    d3.meta.title = '홈페이지 개편 착수 회의와 배송 조회 화면 요구 사항, 일정과 검토 방식, 성과 지표 합의를 위한 고객사 합동 회의 결과 정리'
    expect(planDoc(d3, tokensOf(), D3_STYLE).issues[0]!.reason).toMatch(/do not fit 2 lines at the top of the first page/)
    const d2 = d2Doc('ko')
    d2.blocks.push(...Array.from({ length: 60 }, () => ({ t: 'para' as const, text: '제안 범위와 일정에 관한 설명입니다. '.repeat(120) })))
    expect(planDoc(d2, tokensOf(), D2_STYLE).issues.find((i) => i.path === 'blocks')?.reason).toMatch(/a proposal holds at most 40: make it shorter, or split it into two proposals$/)
  })
  test('S2: a hero number too long, a comparison label, a takeaway over its lines', () => {
    const c = s2Deck('ko')
    ;(c.slides[1]!.slots.stat as { value: number }).value = 123456789012345
    ;(c.slides[4]!.slots.left as { label: string }).label = '이전 분기 제안서 평균 발송 기간 (3분기 전체 영업팀 기준)'
    c.slides[2]!.slots.takeaway = '7월부터 모든 달이 지난해보다 높고 11월은 프로모션 뒤 최고치를 기록했으며 12월에도 같은 흐름이 이어질 것으로 보여 1분기 목표를 다시 잡아야 합니다 그리고 다음 분기에도 같은 추세가 이어질 것입니다'.repeat(2).slice(0, 140)
    const out = s2(c)
    expect(out.issues.map((i) => i.path)).toEqual(['slides[1].slots.stat.value', 'slides[2].slots.takeaway', 'slides[4].slots.left.label'])
  })
  test('B2: widths of its kinds, a milestone too long, too many milestones, a task table with no state', () => {
    const c = b2Board('ko')
    c.tiles[0]!.w = 2
    ;(c.tiles[6]!.slots.milestones as { rows: (string | number)[][] }).rows[1]![1] = '디자인 시안 2차 수정본에 대한 고객사 최종 승인과 개발 착수 회의 및 일정 재조정'
    const paths = layoutBoard(c, { tokens: tokensOf(), title: 't' }, B2_SPEC).issues.map((i) => i.path)
    expect(paths).toContain('tiles[0].w')
    const c2 = b2Board('ko')
    ;(c2.tiles[6]!.slots.milestones as { rows: (string | number)[][] }).rows[1]![1] = '디자인 시안 2차 수정본에 대한 고객사 최종 승인과 개발 착수 회의 및 일정 재조정'
    expect(layoutBoard(c2, { tokens: tokensOf(), title: 't' }, B2_SPEC).issues.map((i) => i.path)).toEqual(['tiles[6].slots.milestones.rows[1][1]'])
    const t = b2BoardTasks('ko')
    const ms = t.tiles[2]!.slots.milestones as { rows: (string | number)[][] }
    ms.rows.push(['4월 3일', '안정화'], ['4월 10일', '회고'], ['4월 17일', '종료'])
    const tasks = t.tiles[3]!.slots.table as { rows: (string | number)[][] }
    tasks.rows.forEach((r) => { r[3] = '확인 필요' })
    const p2 = layoutBoard(t, { tokens: tokensOf(), title: 't' }, B2_SPEC).issues
    expect(p2.map((i) => i.path)).toEqual(expect.arrayContaining(['tiles[2].slots.milestones.rows', 'tiles[3].slots.table']))
    expect(p2.find((i) => i.path === 'tiles[3].slots.table')!.reason).toMatch(/^no state column/)
  })
  test('B2: the status donut takes its states\' colours; the plan of a burndown is dashed', () => {
    const page = layoutBoard(b2Board('ko'), { tokens: tokensOf(), title: 't' }, B2_SPEC).slides[0]!
    const charts = page.items.filter((i) => i.t === 'chart') as { data: { type: string; pointColors?: string[] }; draw: { t: string; stroke?: { dash?: number[] } }[] }[]
    const burndown = charts.find((c) => c.data.type === 'line')!
    expect(burndown.draw.filter((d) => d.t === 'path' && d.stroke?.dash).length).toBe(1)
    const donut = charts.find((c) => c.data.type === 'donut')!
    const pal = (page as unknown as { items: unknown[] }) && donut.data.pointColors!
    expect(new Set(pal).size).toBe(4)
    expect(texts(page.items)).toEqual(expect.arrayContaining(['완료', '진행 중', '예정', '주의']))
  })
})

describe('charts stay bounded in the new tiles and slides', () => {
  test('unchecked extreme values draw finite numbers', () => {
    const b = b2Board('ko')
    ;(b.tiles[4]!.slots.chart as { series: { values: number[] }[] }).series[1]!.values = [Number.NaN, 1e308, -1e308, 0, 1, Infinity]
    ;(b.tiles[5]!.slots.chart as { series: { values: number[] }[] }).series[0]!.values = [1.7e308, Number.NaN, -5, Infinity]
    const page = layoutBoard(b, { tokens: tokensOf(), title: 't' }, B2_SPEC).slides[0]!
    expect(JSON.stringify(page)).not.toMatch(/NaN|Infinity|null/)
    const c = s2Deck('en')
    ;(c.slides[2]!.slots.chart as { series: { values: number[] }[] }).series[0]!.values = [1.7e308, -1.7e308, 1, 2, 3]
    expect(JSON.stringify(s2(c).slides)).not.toMatch(/NaN|Infinity|null/)
  })
})

describe('the fixed words follow the visible language', () => {
  test('an English SOP with Korean names in its RACI, actions and revisions stays English', () => {
    const c = d4Doc('en')
    const raci = c.blocks.find((b) => b.t === 'raci') as { roles: string[] }
    raci.roles = ['상담원', '팀장', '재무팀', '물류팀']
    const rev = c.blocks.find((b) => b.t === 'revisions') as { items: { author: string }[] }
    rev.items.forEach((it) => { it.author = '박서준' })
    expect(langOfDoc(c)).toBe('en')
    expect(D4_PRINT.html(c, { lang: 'en', title: 't' })).toContain('<th>Version</th>')
    const d3 = d3Doc('en')
    ;(d3.blocks[0] as { rows: { value: string }[] }).rows[2]!.value = '김하늘, 박서준, 이도윤, 최민서'
    expect(langOfDoc(d3)).toBe('en')
    expect(langOfDoc(d3Doc('ko'))).toBe('ko')
  })
})

// hostile text: every field the new blocks, slides and tiles carry, in the HTML, the typst source and the Word file
const PROBE = '") #panic("x") ] #eval("1") \\ $x$ <lab> @ref #link("http://x") */ //'
const HTML_PROBE = '<img src=x onerror=alert(1)>'
const outsideLiterals = (src: string) => src.replace(/"(?:[^"\\]|\\.)*"/g, '""')
const BAD = ['panic', 'eval', 'link(', 'http', '$x', '<lab>', '@ref', '*/', '//', '\\ ']
function hostileDoc(p: string): DocumentContent {
  return {
    meta: { title: `*${p}*`, date: p, author: p, docNo: p },
    blocks: [
      { t: 'facts', rows: [{ label: p.slice(0, 30), value: p }, { label: 'x', value: `*${p}*` }] },
      { t: 'heading', level: 1, text: p },
      { t: 'timeline', caption: p, items: [{ when: p.slice(0, 30), what: p, status: 'done' }, { when: 'b', what: `*${p}*` }] },
      { t: 'budget', caption: p, unit: p.slice(0, 30), columns: [p.slice(0, 60), 'n'], rows: [[p, 1], ['b', 2]] },
      { t: 'decisions', items: [p, `*${p}*`] },
      { t: 'actions', items: [{ task: p, owner: p.slice(0, 40), due: p.slice(0, 30), status: 'late' }] },
      { t: 'steps', items: [{ text: p, note: p, warn: `*${p}*` }] },
      { t: 'raci', roles: [p.slice(0, 30), 'b'], rows: [{ task: p, cells: ['A/R', 'C'] }] },
      { t: 'revisions', items: [{ version: p.slice(0, 20), date: p.slice(0, 30), author: p.slice(0, 40), change: p }] },
      { t: 'signature', names: [p.slice(0, 40)] },
    ],
  }
}
const hostileTokens = () => tokensOf({ primary: 'red") #panic("c', secondary: '#12b886") #eval("2', footer: PROBE })
const STYLES = [['D2 proposal', D2_STYLE], ['D3 memo', D3_STYLE], ['D4 sop', D4_STYLE]] as const

describe('content never becomes markup, typst code or a Word field', () => {
  for (const [name, style] of STYLES) {
    test(`${name}: typst source, every field of every new block`, () => {
      const id = name.slice(0, 2) as DocId
      const t = printOf(id).typst!(hostileDoc(PROBE), { tokens: hostileTokens(), lang: 'en', title: PROBE, read })
      const outside = outsideLiterals(t.source)
      for (const bad of [...BAD, 'red']) expect(outside).not.toContain(bad)
      for (const m of t.source.matchAll(/rgb\(("[^"]*")\)/g)) expect(m[1]).toMatch(/^"#[0-9a-f]{6}"$/i)
      expect(t.source).toContain('"#panic(\\"x\\")"')
      void style
    })
    test(`${name}: the preview escapes every field`, () => {
      const id = name.slice(0, 2) as DocId
      const html = printOf(id).html(hostileDoc(HTML_PROBE), { tokens: tokensOf({ footer: HTML_PROBE }), lang: 'en', title: HTML_PROBE, read })
      expect(html).not.toContain('<img src=x')
      expect(html.split('&lt;img src=x onerror=alert(1)&gt;').length - 1).toBeGreaterThanOrEqual(15)
    })
    test(`${name}: the Word file keeps every field as text, with no field code or chart marker of its own`, async () => {
      const id = name.slice(0, 2) as DocId
      const doc = hostileDoc('{ PAGE } MYCELDOCCHART0N1 <w:t>x</w:t> & "q"')
      doc.blocks.push({ t: 'chart', type: 'bar', labels: ['a', 'b'], series: [{ name: 's', values: [1, 2] }] })
      const files = readZip(await wordOf(id).docx(doc, { tokens: tokensOf(), lang: 'en', title: 't', read }))
      const xml = new TextDecoder().decode(files.find((f) => f.name === 'word/document.xml')!.data)
      expect(xml).not.toContain('<w:t>x</w:t>')
      expect(xml).toContain('&lt;w:t&gt;x&lt;/w:t&gt;')
      expect(xml).toContain('{ PAGE } MYCELDOCCHART0N1')
      // the only field codes are ours (the contents and its page references; page numbers live in the footer), never a
      // word from the content
      for (const m of xml.matchAll(/<w:instrText[^>]*>([^<]*)<\/w:instrText>/g)) expect(m[1]).toMatch(/^\s*(TOC \\h \\o &quot;1-2&quot;|PAGEREF _Toc\d+ \\h)\s*$/)
      expect(xml).not.toContain('fldSimple')
      expect(xml.match(/<c:chart /g)!.length).toBe(1)
    })
  }
  test('S2 and B2: every slot through the deck\'s typst and HTML', () => {
    const c = s2Deck('en')
    const set = (o: Record<string, unknown>) => { for (const k of Object.keys(o)) if (typeof o[k] === 'string') o[k] = PROBE.slice(0, 30) }
    for (const s of c.slides) {
      set(s.slots)
      for (const v of Object.values(s.slots)) if (v && typeof v === 'object' && !Array.isArray(v)) {
        const o = v as Record<string, unknown>
        if ('label' in o) { o.label = PROBE.slice(0, 40); o.delta = PROBE.slice(0, 24); o.unit = PROBE.slice(0, 12); o.value = PROBE.slice(0, 24) }
        if (Array.isArray(o.columns)) { o.columns = (o.columns as string[]).map(() => PROBE.slice(0, 60)); o.rows = (o.rows as unknown[][]).map((r) => r.map(() => PROBE)) }
        if (Array.isArray(o.labels)) { o.labels = (o.labels as string[]).map(() => PROBE.slice(0, 40)); (o.series as { name: string }[]).forEach((x) => { x.name = PROBE.slice(0, 40) }) }
      }
    }
    const out = s2(c, hostileTokens())
    const typ = outsideLiterals(buildTypst(out, { title: PROBE, lang: 'en', read }).source)
    for (const bad of BAD) expect(typ).not.toContain(bad)
    const b = b2BoardTasks('en')
    b.filters = [PROBE.slice(0, 40)]
    for (const t of b.tiles) {
      t.slots.title = HTML_PROBE
      const tv = (t.slots.table ?? t.slots.milestones) as { columns: string[]; rows: unknown[][] } | undefined
      if (tv) { tv.columns = tv.columns.map(() => HTML_PROBE); tv.rows = tv.rows.map((r) => r.map(() => HTML_PROBE)) }
      const ch = t.slots.chart as { labels: string[]; series: { name: string }[] } | undefined
      if (ch) { ch.labels = ch.labels.map(() => HTML_PROBE); ch.series.forEach((x) => { x.name = HTML_PROBE }) }
    }
    const html = B2_PRINT.html(b, { tokens: tokensOf(), lang: 'en', title: HTML_PROBE })
    expect(html).not.toContain('<img src=x')
    const bt = outsideLiterals(B2_PRINT.typst!(b, { tokens: hostileTokens(), lang: 'en', title: PROBE, read }).source)
    for (const bad of BAD) expect(bt).not.toContain(bad)
  })
})

// the real typst: each document and the dashboard compiles (an escape would be a typst error or a panic)
const typstPdf = (doc: { source: string; files: [string, Uint8Array][] }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rest-typst-'))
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
describe('the real typst', () => {
  const pagesOf: Record<DocId, number> = { D2: 4, D3: 1, D4: 3 }
  for (const id of ['D2', 'D3', 'D4'] as const) {
    test.skipIf(!renderAvailable())(`${id} compiles to its A4 pages; the hostile ${id} compiles too`, () => {
      const { pdf, text } = typstPdf(printOf(id).typst!(docOf(id, 'ko'), { tokens: tokensOf(), lang: 'ko', title: `${id} 시험`, read }))
      expect(pdfPageCount(pdf)).toBe(pagesOf[id])
      expect(pdf.toString('latin1')).toMatch(/\/MediaBox\s*\[0 0 595\.\d+ 841\.\d+\]/)
      if (text) expect(text).toContain('한빛솔루션 · 사내 자료')
      const bad = typstPdf(printOf(id).typst!(hostileDoc(PROBE), { tokens: hostileTokens(), lang: 'en', title: PROBE, read }))
      expect(pdfPageCount(bad.pdf)).toBeGreaterThanOrEqual(1)
      if (bad.text) expect(bad.text).toContain('#panic("x")')
    })
  }
  test.skipIf(!renderAvailable())('D3 en spills onto a second page with the running header', () => {
    const { pdf, text } = typstPdf(D3_PRINT.typst!(d3Doc('en'), { tokens: tokensOf({ footer: 'Hanbit Solutions · internal' }), lang: 'en', title: 'Kickoff notes Zephyr', read }))
    expect(pdfPageCount(pdf)).toBe(2)
    if (text) {
      const pages = text.split('\f').filter((p) => p.trim())
      expect(pages[0]).toContain('Hanbit Solutions · internal')
      expect(pages[0]).not.toContain('Kickoff notes Zephyr')
      expect(pages[1]).toContain('Kickoff notes Zephyr')
    }
  })
  test.skipIf(!renderAvailable())('B2 compiles to one 16:9 page, both views', () => {
    for (const board of [b2Board('ko'), b2BoardTasks('en')] as DashboardContent[]) {
      const { pdf } = typstPdf(B2_PRINT.typst!(board, { tokens: tokensOf(), lang: 'ko', title: '프로젝트', read }))
      expect(pdfPageCount(pdf)).toBe(1)
    }
  })
})

describe('artifact_doc creates each template and reads it back', () => {
  let A: CApp
  let rpc = 0
  beforeAll(async () => { A = await makeCApp('artifacts-rest') })
  afterAll(async () => { await A.close() })
  const call = async (args: Record<string, unknown>) => {
    const h = makeHandler(A.ctx.files, A.ctx.db, A.toolCtx('alice', null))
    const r = await h({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name: 'artifact_doc', arguments: args } })
    return { text: r.result.content[0].text as string, isError: !!r.result.isError }
  }
  const CASES = [
    ['S2', '11월 KPI 보고', s2Deck('ko'), '.tslides', '"layout": "comparison"'],
    ['D2', '다온물류 제안서', d2Doc('ko'), '.tdoc', '"t": "budget"'],
    ['D3', '착수 회의록', d3Doc('ko'), '.tdoc', '"t": "actions"'],
    ['D4', '환불 처리 절차', d4Doc('ko'), '.tdoc', '"t": "raci"'],
    ['B2', '프로젝트 현황', b2Board('ko'), '.tboard', '"layout": "milestones"'],
  ] as const
  for (const [id, title, content, ext, want] of CASES) {
    test(id, async () => {
      const made = await call({ action: 'create', template: id, title, content })
      expect(made.isError, made.text).toBe(false)
      expect(made.text).toContain(`saved as users/alice/Artifacts/${title}${ext}`)
      const docId = /\(id ([A-Za-z0-9_-]{22}),/.exec(made.text)![1]!
      const back = await call({ action: 'read', id: docId })
      expect(back.text).toContain(`template ${id}@1`)
      expect(back.text).toContain(want)
    })
  }
  test('a rule broken comes back as a problem and saves nothing', async () => {
    const c = d3Doc('ko')
    c.blocks.shift()
    const r = await call({ action: 'create', template: 'D3', title: '회의', content: c })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Nothing was saved.')
    expect(r.text).toContain('- blocks[0].t: D3 starts with a "facts" block')
  })
})
