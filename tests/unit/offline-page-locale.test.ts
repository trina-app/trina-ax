// The offline page (web/pwa/sw.js, filled by web/scripts/product-pages.ts) is shown when the team cannot be reached.
// It reads a language (stored on this origin, else the desktop app's own, else the device's) and never writes the
// desktop app's language: a Korean app on an English Mac stayed Korean only until a free team slept, when this page
// pushed the device's English into the app.
import { describe, expect, test } from 'bun:test'
import { pwaFile } from '../../web/scripts/product-pages'

/** The page's inline script, as the browser gets it: the OFFLINE_HTML template literal evaluated, then its <script>. */
function offlineScript(): string {
  const sw = pwaFile('sw.js')
  const m = /const OFFLINE_HTML = (`[\s\S]*?(?<!\\)`)/.exec(sw)
  if (!m) throw new Error('no OFFLINE_HTML in sw.js')
  const doc = new Function(`return ${m[1]}`)() as string
  const s = /<script>([\s\S]*)<\/script>/.exec(doc)
  if (!s) throw new Error('no script in the offline page')
  return s[1]!
}

function run(o: { stored?: Record<string, string>; app?: string; device?: string[]; noBridge?: boolean }) {
  const set: string[] = []
  const els: Record<string, { textContent: string; onclick: unknown }> = {}
  const document = { documentElement: { lang: '' }, getElementById: (id: string) => (els[id] ??= { textContent: '', onclick: null }) }
  const localStorage = { getItem: (k: string) => o.stored?.[k] ?? null }
  const navigator = { languages: o.device ?? ['en-US'], language: (o.device ?? ['en-US'])[0] }
  const window = o.noBridge ? {} : { mycelDesktop: { ...(o.app ? { locale: o.app } : {}), setLocale: (l: string) => { set.push(l) } } }
  new Function('document', 'localStorage', 'navigator', 'window', 'location', offlineScript())(document, localStorage, navigator, window, { reload() {} })
  return { lang: document.documentElement.lang, set, title: els.title!.textContent }
}

describe('offline page language', () => {
  test('nothing stored, English Mac, Korean app: the page shows Korean and leaves the app alone', () => {
    const r = run({ app: 'ko', device: ['en-US'] })
    expect(r.lang).toBe('ko')
    expect(r.title).toMatch(/[가-힣]/)
    expect(r.set).toEqual([])
  })
  test('nothing stored, no app language: the device language is shown, never written into the app', () => {
    const r = run({ device: ['en-US'] })
    expect(r.lang).toBe('en')
    expect(r.set).toEqual([])
  })
  test('a stored language is read first and is not pushed into the app either', () => {
    const r = run({ stored: { 'mycel.recentLocale': 'id' }, app: 'ko', device: ['en-US'] })
    expect(r.lang).toBe('id')
    expect(r.set).toEqual([])
  })
  test('a browser without the desktop bridge still gets the device language', () => {
    expect(run({ noBridge: true, device: ['ja-JP'] }).lang).toBe('ja')
  })
  test('the page has no call that sets the app language', () => {
    expect(offlineScript()).not.toContain('setLocale')
  })
})
