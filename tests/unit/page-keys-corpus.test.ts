// The page-key guard's regression corpus (shared/src/page-keys.ts, docs/decisions/20261129-page-keys-class.md):
// what desktop/src/main/pane/page-script.js read on real pages (read_page all depth 100, get_page_text, read_page
// interactive), kept in tests/fixtures/page-keys.
//  - public/: every page the 2026-11-29 benchmarks saw withheld as "keys visible" (Cookpad, StubHub, dblp) and 30
//    random benchmark pages. Each must pass unchanged: no key screen, not one character hidden.
//  - docs/: documentation about keys and tokens (GitHub, AWS, Google Cloud, Stripe, Slack, Cloudflare, Supabase,
//    Twilio, Hugging Face, jwt.io, Wikipedia, …) and a sign-in page. Its samples in real shapes may be hidden as text,
//    but none is a key screen.
//  - keys/: copies of 27 services' key screens with fake values (tests/lib/page-key-canaries.ts KEY_PAGE_FAKES). Each
//    must be a key screen, and no value (nor its middle) may come through in any of the three reads.
// A new false positive or a missed key page goes here as a file, so the class stays fixed.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { scanPageText } from '@mycel/shared/page-keys'
import { guardedBrowserCall, type BrowserCall } from '../../server/src/chat/browser-keys'
import { HIDDEN } from '../../server/src/integrations/connections/hide'
import { fillFakes, KEY_PAGE_FAKES, middleOf, PUBLIC_BY_DESIGN } from '../lib/page-key-canaries'

const DIR = path.join(import.meta.dir, '..', 'fixtures', 'page-keys')
interface Page { name: string; url?: string; outline: string; text: string; interactive: string }
const READS = ['outline', 'text', 'interactive'] as const
function load(set: 'public' | 'docs' | 'keys'): Page[] {
  return fs.readdirSync(path.join(DIR, set)).sort().map((f) => {
    const raw = fs.readFileSync(path.join(DIR, set, f))
    const body = JSON.parse(f.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8'))
    return { name: f.replace(/\.json(\.gz)?$/, ''), ...body }
  })
}
const PUBLIC = load('public')
const DOCS = load('docs')
const KEYS = load('keys').map((p) => ({ ...p, outline: fillFakes(p.outline), text: fillFakes(p.text), interactive: fillFakes(p.interactive) }))

/** a window that shows the page and photographs it */
const windowOf = (outline: string) => {
  const calls: string[] = []
  const call: BrowserCall = async (tool) => {
    calls.push(tool)
    return tool === 'read_page' ? { callId: 'c', ok: true, content: [{ type: 'text', text: outline }] } : { callId: 'c', ok: true, content: [{ type: 'text', text: 'Screenshot' }, { type: 'image', mime: 'image/jpeg', data: 'AAAA' }] }
  }
  return { call, calls }
}

describe('the corpus is what it says', () => {
  test('35 public pages (the benchmark false positives and 30 random pages), 26 docs pages, 27 key pages', () => {
    expect(PUBLIC.length).toBe(35)
    expect(DOCS.length).toBe(26)
    expect(KEYS.length).toBe(27)
    for (const want of ['cookpad-com-eng-search-eggplant-20mushroom', 'stubhub-com', 'dblp-org-db-conf-cvpr-cvpr2022-html']) expect(PUBLIC.map((p) => p.name)).toContain(want)
    // the outlines are real reads (not cut short): at least a few kB each
    for (const p of PUBLIC) expect({ p: p.name, long: p.outline.length > 3000 }).toEqual({ p: p.name, long: true })
  })
})

describe('public pages pass unchanged', () => {
  for (const p of PUBLIC) {
    test(p.name, () => {
      for (const read of READS) {
        const s = scanPageText(p[read], HIDDEN)
        expect({ read, keyScreen: s.keyScreen, hidden: s.hidden }).toEqual({ read, keyScreen: false, hidden: 0 })
      }
    })
  }

  test('a screenshot of each is taken (checked first, not refused, the picture kept)', async () => {
    for (const p of PUBLIC) {
      const w = windowOf(p.outline)
      const g = await guardedBrowserCall('computer', { action: 'screenshot' }, w.call, 'en')
      expect({ p: p.name, refused: g.refused, images: g.refused ? 0 : g.result.content.filter((c) => c.type === 'image').length }).toEqual({ p: p.name, refused: false, images: 1 })
      expect(w.calls).toEqual(['read_page', 'computer'])
    }
  })
})

describe('documentation about keys is no key screen', () => {
  for (const p of DOCS) {
    test(p.name, () => {
      for (const read of READS) expect({ read, keyScreen: scanPageText(p[read], HIDDEN).keyScreen }).toEqual({ read, keyScreen: false })
    })
  }
})

describe('key pages are caught, and no value comes through', () => {
  for (const p of KEYS) {
    test(p.name, async () => {
      expect(scanPageText(p.outline, HIDDEN).keyScreen).toBe(true)
      for (const read of READS) {
        const out = scanPageText(p[read], HIDDEN).text
        for (const [name, raw] of Object.entries(KEY_PAGE_FAKES)) {
          if (PUBLIC_BY_DESIGN.has(name)) continue
          const v = raw.replace(/\\n/g, '\n')
          const leaked = [v, v.slice(0, 24), middleOf(v)].some((part) => part.length >= 10 && out.includes(part))
          expect({ page: p.name, read, name, leaked }).toEqual({ page: p.name, read, name, leaked: false })
        }
      }
      // the screenshot is refused before the window takes it
      const w = windowOf(p.outline)
      const g = await guardedBrowserCall('computer', { action: 'screenshot' }, w.call, 'en')
      expect(g.refused).toBe(true)
      expect(w.calls).toEqual(['read_page'])
    })
  }
})
