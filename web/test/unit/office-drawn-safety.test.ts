// Client review W-1 (2026-12-02): an office preview draws a file someone else made into the app page. A crafted .xlsx
// put its own markup there through a rich-text cell (SheetJS cell.h, built from the file's <sz val> unescaped). The
// class fix: the preview never writes cell HTML from a file (lib/sheetPreview.ts), and every drawn document (xlsx, docx,
// pptx) loses the elements and attributes a document must not carry (lib/safeLinks.ts sanitizeDrawn).
import { describe, expect, test } from 'bun:test'
import * as XLSX from 'xlsx'
import { SHEET_PREVIEW_ROWS, SHEET_READ_OPTIONS, sheetTableHtml } from '../../src/lib/sheetPreview'
import { safeCss, sanitizeDrawn } from '../../src/lib/safeLinks'

const PAYLOAD = `<sz val='11"><form action="/api/x" method="post"><button>Sign in again</button></form><img src="/api/auth/logout">'/>`

/** A workbook whose one cell is a rich-text shared string with the review's payload in its run properties. */
function craftedBook(): Uint8Array {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['MARKER']]), 'S')
  const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx', bookSST: true }) as ArrayBuffer)
  const zip = XLSX.CFB.read(bytes, { type: 'array' }) as { FullPaths: string[]; FileIndex: { content: Uint8Array; size: number }[] }
  const i = zip.FullPaths.findIndex((p) => /sharedStrings\.xml$/i.test(p))
  expect(i).toBeGreaterThanOrEqual(0)
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1"><si><r><rPr>${PAYLOAD}</rPr><t>hi</t></r></si></sst>`
  const content = new TextEncoder().encode(xml)
  zip.FileIndex[i]!.content = content
  zip.FileIndex[i]!.size = content.length
  return new Uint8Array(XLSX.CFB.write(zip as never, { fileType: 'zip', type: 'array' }) as ArrayBuffer)
}

describe('spreadsheet preview: no cell HTML from the file', () => {
  test('the payload works with SheetJS defaults (so the test means something)', () => {
    const wb = XLSX.read(craftedBook(), { type: 'array', dense: true, sheetRows: SHEET_PREVIEW_ROWS, sheetStubs: true, cellNF: true })
    expect(XLSX.utils.sheet_to_html(wb.Sheets.S!, { header: '', footer: '' })).toContain('<form')
  })

  test('the preview read and table give only escaped text', () => {
    const wb = XLSX.read(craftedBook(), { ...SHEET_READ_OPTIONS })
    const html = sheetTableHtml(XLSX, wb.Sheets.S!)
    expect(html).toContain('>hi</td>')
    for (const bad of ['<form', '<img', '<button', '<span style']) expect(html).not.toContain(bad)
  })

  test('cell HTML set by any other path is dropped too (dense and sparse sheets)', () => {
    const dense = XLSX.utils.aoa_to_sheet([['a']], { dense: true } as never)
    ;((dense as { '!data': { h?: string }[][] })['!data'][0]![0]!).h = '<iframe src="/api/me"></iframe>'
    expect(sheetTableHtml(XLSX, dense)).not.toContain('<iframe')
    const sparse = XLSX.utils.aoa_to_sheet([['a']])
    ;(sparse.A1 as { h?: string }).h = '<iframe src="/api/me"></iframe>'
    const html = sheetTableHtml(XLSX, sparse)
    expect(html).not.toContain('<iframe')
    expect(html).toContain('>a</td>')
  })

  test('a number format from the file (cell.z) never reaches an attribute (review: data-z)', () => {
    const ws = XLSX.utils.aoa_to_sheet([[1234]])
    ws.A1!.z = '0"><img src=/api/auth/logout>'
    // SheetJS's own sheet_to_html writes it unescaped (so the test means something)
    expect(XLSX.utils.sheet_to_html(ws, { header: '', footer: '' })).toContain('<img')
    const html = sheetTableHtml(XLSX, ws)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('data-z')
  })

  test('the table keeps what the preview reads: ids, types, merges, shown text, links', () => {
    const ws = XLSX.utils.aoa_to_sheet([['a <b>', 2, null], ['x', 'y', 'z']])
    ws['!merges'] = [{ s: { r: 0, c: 1 }, e: { r: 0, c: 2 } }]
    ws.A2!.l = { Target: 'https://example.com/?a=1&b=2' }
    expect(sheetTableHtml(XLSX, ws)).toBe('<table><tr><td data-t="s" id="sjs-A1">a &lt;b&gt;</td><td colspan="2" data-t="n" id="sjs-B1">2</td></tr>'
      + '<tr><td data-t="s" id="sjs-A2"><a href="https://example.com/?a=1&amp;b=2">x</a></td><td data-t="s" id="sjs-B2">y</td><td data-t="s" id="sjs-C2">z</td></tr></table>')
  })

  test('a cell link target is escaped, never markup', () => {
    const ws = XLSX.utils.aoa_to_sheet([['x']])
    ws.A1!.l = { Target: 'https://e.com/"><img src=/api/x>' }
    expect(sheetTableHtml(XLSX, ws)).not.toContain('<img')
  })
})

// A small element tree (the shared fake DOM has no getAttributeNames): enough for sanitizeDrawn's walk.
class El {
  attrs = new Map<string, string>()
  kids: El[] = []
  parent: El | null = null
  text = ''
  constructor(public localName: string, attrs: Record<string, string> = {}, kids: El[] = []) {
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v)
    for (const k of kids) { k.parent = this; this.kids.push(k) }
  }
  get children() { return this.kids }
  get textContent() { return this.text }
  set textContent(v: string) { this.text = v }
  getAttributeNames() { return [...this.attrs.keys()] }
  getAttribute(n: string) { return this.attrs.get(n) ?? null }
  setAttribute(n: string, v: string) { this.attrs.set(n, v) }
  removeAttribute(n: string) { this.attrs.delete(n) }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((k) => k !== this) }
  find(name: string): El[] { return [...(this.localName === name ? [this] : []), ...this.kids.flatMap((k) => k.find(name))] }
}
const run = (root: El) => sanitizeDrawn(root as unknown as Element)

describe('drawn documents (xlsx, docx, pptx): what a file must not carry into the app page', () => {
  test('active, form and frame elements are removed with their content', () => {
    const root = new El('div', {}, [
      new El('form', { action: '/api/x' }, [new El('button', {}, [])]),
      new El('iframe', { src: '/settings' }),
      new El('object', { data: '/api/x' }),
      new El('embed', { src: '/api/x' }),
      new El('meta', { 'http-equiv': 'refresh', content: '0;url=https://evil.example' }),
      new El('base', { href: 'https://evil.example/' }),
      new El('link', { rel: 'stylesheet', href: '/api/x' }),
      new El('script', {}),
      new El('input', { formaction: '/api/x' }),
      new El('span', {}, [new El('textarea', {})]),
      new El('p', {}),
    ])
    run(root)
    expect(root.kids.map((k) => k.localName)).toEqual(['span', 'p'])
    expect(root.kids[0]!.kids).toEqual([])
  })

  test('media load only from the file itself; event and frame attributes go', () => {
    const img = new El('img', { src: '/api/auth/logout', onerror: 'x()', srcset: '/a 1x' })
    const pic = new El('img', { src: 'data:image/png;base64,AAAA', alt: 'chart' })
    const blob = new El('image', { href: 'blob:https://team.example/1', 'xlink:href': '/api/x' })
    const use = new El('use', { href: '#shape1' })
    const td = new El('td', { background: '/api/x', onclick: 'x()', contenteditable: 'true' })
    const root = new El('div', {}, [img, pic, blob, use, td])
    run(root)
    expect([...img.attrs.keys()]).toEqual([])
    expect(pic.getAttribute('src')).toStartWith('data:')
    expect(blob.getAttribute('href')).toStartWith('blob:')
    expect(blob.getAttribute('xlink:href')).toBeNull()
    expect(use.getAttribute('href')).toBe('#shape1')
    expect([...td.attrs.keys()]).toEqual([])
  })

  test('a link\'s own href is left to sanitizeLinks (http(s) or #id)', () => {
    const a = new El('a', { href: 'https://example.com/a' })
    run(new El('div', {}, [a]))
    expect(a.getAttribute('href')).toBe('https://example.com/a')
  })

  test('CSS: url() only to the file itself, no @import; inline styles and <style> elements', () => {
    expect(safeCss('background: url("/api/auth/logout") no-repeat; color: red')).toBe('background: none no-repeat; color: red')
    expect(safeCss("src: url(data:font/woff2;base64,AA) format('woff2')")).toContain('url(data:font')
    expect(safeCss('@import url(https://evil.example/x.css); p { color: red }')).toBe(' p { color: red }')
    const box = new El('div', { style: 'position: fixed; background-image: url(https://evil.example/t.png)' })
    const st = new El('style')
    st.text = '.docx p { background: url(/api/x) } @font-face { src: url(blob:https://t/1) }'
    run(new El('div', {}, [box, st]))
    expect(box.getAttribute('style')).toBe('position: fixed; background-image: none')
    expect(st.text).toBe('.docx p { background: none } @font-face { src: url(blob:https://t/1) }')
  })

  test('CSS escapes and line continuations cannot hide a load (review)', () => {
    for (const css of ['p{background:\\75 rl(https://evil.example/a)}', 'p{background:u\\rl(https://evil.example/a)}', '@\\69mport "https://evil.example/b.css";', 'p{background:\\69mage-set("https://evil.example" 1x)}'])
      expect(safeCss(css)).toBe('')
    expect(safeCss('p{background:url("https://ev\\\nil.example/c")}')).toBe('p{background:none}')
    // a bullet's escaped character (docx-preview) stays
    expect(safeCss('.docx-num-1:before{content:"\\2022\\9"}')).toBe('.docx-num-1:before{content:"\\2022\\9"}')
  })

  test('SVG animation elements go (they change an href without a DOM change)', () => {
    const root = new El('svg', {}, [new El('a', {}, [new El('set', { attributeName: 'href', to: '/api/x' })]), new El('animate', {})])
    run(root)
    expect(root.find('set')).toEqual([])
    expect(root.find('animate')).toEqual([])
  })

  test('running it again changes nothing', () => {
    const root = new El('div', {}, [new El('span', { style: 'color: red' }), new El('img', { src: 'data:x' })])
    run(root)
    const before = JSON.stringify(root.kids.map((k) => [...k.attrs]))
    run(root)
    expect(JSON.stringify(root.kids.map((k) => [...k.attrs]))).toBe(before)
  })
})
