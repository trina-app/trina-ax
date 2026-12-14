// A free-form artifact in the viewer (artifacts PR 13; docs/decisions/20261209-artifacts-freeform.md;
// components/FreeFormFrame.tsx): the brand's base goes into the frame document as checked CSS custom properties, before
// the page's own CSS, never a value that could end the style; a script page runs only in the sandbox frame (the receiver
// /sandbox/frame, sandbox="allow-scripts"), never inline in the app; markdown is drawn by the app's renderer; a
// confidential page outside the desktop app runs no script; the HTML download per type.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import FreeFormFrame, { brandStyle, freeFormDownload, withBrand } from '../../src/components/FreeFormFrame'
import { buildArtifactDocument, SANDBOX } from '../../src/lib/artifacts'
import { installDom, mount, removeDom } from './dom-host'

setDefaultTimeout(30_000)
beforeAll(() => { installDom(); (globalThis as { location?: unknown }).location ??= { origin: 'https://team.example', href: 'https://team.example/a/x' } })
afterAll(() => removeDom())

const msgs = { unsupportedImports: (l: string) => l, compileError: (m: string) => m, noDefaultExport: 'none' }

describe('the brand base', () => {
  test('checked names and values only, as a :root style with the body font', () => {
    const s = brandStyle({ '--brand': '#1f6feb', '--font': '"Pretendard", sans-serif', '--evil': 'red;}</style><script>alert(1)</script>', 'color': 'red', '--x;y': '#fff' })
    expect(s).toBe('<style>:root{--brand:#1f6feb;--font:"Pretendard", sans-serif}:where(body){font-family:var(--font)}</style>')
    expect(brandStyle({})).toBe('')
  })

  test('placed after our head (CSP first) and before anything the page wrote', () => {
    const built = buildArtifactDocument('html', '<style>h1{color:var(--brand)}</style><h1>hi</h1>', 'https://team.example', null, msgs)
    if (!built.ok) throw new Error('not built')
    const doc = withBrand(built.html, { '--brand': '#1f6feb' })
    const csp = doc.indexOf('Content-Security-Policy'), brand = doc.indexOf('--brand:#1f6feb'), page = doc.indexOf('h1{color:var(--brand)}')
    expect(csp).toBeGreaterThan(-1)
    expect(csp).toBeLessThan(brand)
    expect(brand).toBeLessThan(page)
  })
})

describe('the HTML download', () => {
  test('html as written; svg wrapped; markdown, code and mermaid as escaped text in a page', () => {
    expect(freeFormDownload({ type: 'html', source: '<p>x</p>' }, 't')).toBe('<p>x</p>')
    expect(freeFormDownload({ type: 'svg', source: '<svg></svg>' }, 't')).toContain('<body><svg></svg></body>')
    const md = freeFormDownload({ type: 'markdown', source: '# a <script>x</script>' }, '<b>t</b>')
    expect(md).toContain('&lt;script&gt;x&lt;/script&gt;')
    expect(md).toContain('<title>&lt;b&gt;t&lt;/b&gt;</title>')
    expect(md).not.toContain('<script>')
  })
})

describe('the viewer frame', () => {
  test('a script page runs in the sandbox frame only, with the brand base', async () => {
    const m = await mount(<FreeFormFrame free={{ type: 'html', source: '<h1 id="t">hi</h1><script>document.title="x"</script>', language: null, brand: { '--brand': '#1f6feb' } }} title="Calc" confidential={false} />)
    await m.until(() => m.html().includes('<iframe'), 'the frame')
    const html = m.html()
    expect(html).toContain(`sandbox="${SANDBOX}"`)
    expect(html).toMatch(/src="[^"]*\/sandbox\/frame/)
    expect(html).not.toContain('srcdoc')
    // nothing of the page is put into the app's own document
    expect(html).not.toContain('id="t"')
    expect(m.get('artifact-free').getAttribute('data-sandboxed')).not.toBeNull()
    await m.unmount()
  })

  test('markdown is drawn by the app\'s renderer (no frame, no script)', async () => {
    const m = await mount(<FreeFormFrame free={{ type: 'markdown', source: '# 제목\n\n본문', language: null, brand: {} }} title="Note" confidential={false} />)
    await m.until(() => m.find('artifact-free'), 'the page')
    expect(m.html()).toContain('제목')
    expect(m.html()).not.toContain('<iframe')
    await m.unmount()
  })

  test('confidential outside the desktop app: React says it needs scripts, nothing runs', async () => {
    const m = await mount(<FreeFormFrame free={{ type: 'react', source: 'export default () => <b>x</b>', language: null, brand: {} }} title="R" confidential />)
    expect(m.get('static-notice')).toBeTruthy()
    expect(m.html()).not.toContain('<iframe')
    await m.unmount()
  })
})
