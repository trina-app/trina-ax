// make_file xlsx sheets print one page wide (audit 12-02 #21: a sheet and its chart printed cut over two pages, and the
// AI wrote the cut into its answer instead of fixing it). Landscape when the columns are wider than a portrait page.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { makeHandler } from '../../server/src/mcp/protocol'
import { readZip } from '../../server/src/files/zip-write'
import { PORTRAIT_COLUMN_UNITS, printFit } from '../../server/src/tools/make-file'
import { makeCApp, type CApp } from '../lib/c-app'

setDefaultTimeout(30_000)
let A: CApp
beforeAll(async () => { A = await makeCApp('make-file-xlsx-print') })
afterAll(async () => { await A.close() })

async function make(content: string, out: string, extra: Record<string, unknown> = {}) {
  const h = makeHandler(A.ctx.files, A.ctx.db, A.toolCtx('alice', null))
  const r = await h({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'make_file', arguments: { content, format: 'xlsx', output: out, ...extra } } })
  expect(r.result.isError, r.result.content[0].text).toBeFalsy()
  return new Map(readZip(new Uint8Array(fs.readFileSync(path.join(A.team, out)))).map((e) => [e.name, new TextDecoder().decode(e.data)]))
}

describe('make_file xlsx: one page wide', () => {
  test('a narrow sheet: fit to one page wide, portrait; the chart sheet keeps its drawing', async () => {
    const p = await make('| Month | Sales |\n|---|---|\n| Jul | 10 |\n| Aug | 12 |\n', 'users/alice/print/narrow.xlsx', { charts: [{ type: 'column', range: 'A1:B3' }] })
    const s = p.get('xl/worksheets/sheet1.xml')!
    expect(s).toContain('<pageSetUpPr fitToPage="1"/>')
    expect(s).toMatch(/<pageSetup[^>]*orientation="portrait"[^>]*fitToWidth="1"[^>]*fitToHeight="0"/)
    expect(s).toContain('<drawing r:id="rIdChart1"/>')
  })

  test('a wide sheet: landscape', async () => {
    const head = Array.from({ length: 12 }, (_, i) => `Quarterly revenue column ${i + 1}`)
    const md = `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n| ${head.map((_, i) => i).join(' | ')} |\n`
    const s = (await make(md, 'users/alice/print/wide.xlsx')).get('xl/worksheets/sheet1.xml')!
    expect(s).toMatch(/<pageSetup[^>]*orientation="landscape"/)
    expect(s).toContain('<pageSetUpPr fitToPage="1"/>')
  })

  test('printFit by column widths', () => {
    expect(printFit({ columns: [{ width: 30 }, { width: 30 }] }).orientation).toBe('portrait')
    expect(printFit({ columns: [{ width: 50 }, { width: PORTRAIT_COLUMN_UNITS - 49 }] }).orientation).toBe('landscape')
    expect(printFit({ columns: null })).toEqual({ fitToPage: true, fitToWidth: 1, fitToHeight: 0, orientation: 'portrait' })
  })
})

// the same for files built with the document skills, and #22: a page made only for a PDF is not saved next to it
describe('the instructions', () => {
  test('skills: fix rather than describe, Excel one page wide, only the finished file saved; HTML to PDF from the work folder', async () => {
    const { DOC_SKILLS_RULE, makeFileRule } = await import('../../server/src/chat/prompt')
    expect(DOC_SKILLS_RULE).toContain('a problem you can fix is fixed, not described in your answer')
    expect(DOC_SKILLS_RULE).toContain('ws.page_setup.fitToWidth = 1')
    expect(DOC_SKILLS_RULE).toContain('what you made only to build it stays in $TRINA_WORK')
    expect(makeFileRule(false, true)).toContain('A page you write only to make that PDF goes in chat:work/ when you can write there (box_shell), so only the PDF is saved.')
  })
})
