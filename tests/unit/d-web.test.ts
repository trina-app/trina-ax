// Route module "web" (component D): serving the built web app with the right headers, SPA fallback, /vendor/ for
// artifact frames, the service worker, desktop downloads, and no way out of the dist folder.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import type { Hono } from 'hono'
import { buildApp } from '../../server/src/app'
import type { AppConfig } from '../../server/src/app-config'
import { createContext, type AppContext } from '../../server/src/context'
import { openDb } from '../../server/src/db'
import type { AppEnv } from '../../server/src/http/env'
import { silentLogger } from '../../server/src/log'
import { ROUTE_MODULES } from '../../server/src/routes'
import { appCsp, frameCsp, isNoticeIndex, safeFile, sandboxPolicy, SANDBOX_RECEIVER, serveWeb, SVG_ICON_CSP } from '../../server/src/routes/web-static'
import { artifactCsp, SANDBOX_FRAME_URL } from '../../web/src/lib/artifacts'
import { WORK } from '../lib/env'

const BASE = path.join(WORK, 'd-web')
const DIST = path.join(BASE, 'dist')
const DATA = path.join(BASE, 'data')
const OUTSIDE = path.join(BASE, 'outside')

function write(p: string, s: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, s)
}

let ctx: AppContext
let app: Hono<AppEnv>
const saved = { dist: process.env.MYCEL_WEB_DIST, dl: process.env.MYCEL_DOWNLOADS_DIR }

beforeAll(async () => {
  fs.rmSync(BASE, { recursive: true, force: true })
  write(path.join(DIST, 'index.html'), '<!doctype html><title>Team AX</title><div id="root"></div>')
  write(path.join(DIST, 'assets', 'index-abc123.js'), 'console.log(1)')
  write(path.join(DIST, 'vendor', 'react.js'), 'export default {}')
  // pdf.js's data files (web/scripts/pdfjs-assets.ts)
  write(path.join(DIST, 'assets', 'pdfjs-6.3.289', 'wasm', 'jbig2.wasm'), '\0asm\x01\0\0\0')
  write(path.join(DIST, 'assets', 'pdfjs-6.3.289', 'wasm', 'jbig2_nowasm_fallback.js'), 'export default () => null')
  write(path.join(DIST, 'assets', 'pdfjs-6.3.289', 'cmaps', 'UniKS-UCS2-H.bcmap'), '\x01cmap')
  write(path.join(DIST, 'vendor', 'chunk-a1b2c3.js'), 'export const x = 1')
  write(path.join(DIST, 'sw.js'), 'self.addEventListener("fetch", () => {})')
  write(path.join(DIST, 'manifest.webmanifest'), '{"name":"Team AX"}')
  write(path.join(DIST, 'icons', 'connectors', 'acme.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><style>path{fill:#000}</style><path d="M0 0h1v1z"/></svg>')
  write(path.join(DIST, 'icons', 'icon-512.png'), '\x89PNG\r\n\x1a\n')
  write(path.join(DIST, 'assets', 'logo-abc123.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  write(path.join(DIST, '.hidden'), 'secret')
  write(path.join(OUTSIDE, 'secret.txt'), 'top secret')
  fs.symlinkSync(path.join(OUTSIDE, 'secret.txt'), path.join(DIST, 'link.txt'))
  write(path.join(DATA, 'downloads', 'index.json'), JSON.stringify({ items: [{ platform: 'mac', file: 'TeamAX.dmg', version: '0.1.0' }] }))
  write(path.join(DATA, 'downloads', 'TeamAX.dmg'), 'dmg bytes')
  process.env.MYCEL_WEB_DIST = DIST
  delete process.env.MYCEL_DOWNLOADS_DIR
  const cfg: AppConfig = {
    mode: 'prod', configFile: null, listen: { host: '127.0.0.1', port: 0 }, tls: null, publicOrigins: [], teamRoot: path.join(BASE, 'team'), dataDir: DATA, logDir: null, logLevel: 'error',
    engine: { authMode: 'local-login' }, relay: { url: null, teamName: null }, update: { channel: 'stable', feedUrl: null }, validateResponses: true, setupToken: null,
  }
  fs.mkdirSync(cfg.teamRoot, { recursive: true })
  ctx = createContext({ config: cfg, db: openDb(path.join(DATA, 'app.db')), log: silentLogger })
  app = await buildApp(ctx, ROUTE_MODULES)
})
afterAll(async () => {
  await ctx.close()
  if (saved.dist === undefined) delete process.env.MYCEL_WEB_DIST
  else process.env.MYCEL_WEB_DIST = saved.dist
  if (saved.dl !== undefined) process.env.MYCEL_DOWNLOADS_DIR = saved.dl
})

const get = (p: string) => app.fetch(new Request('http://acme.localhost' + p), { ip: '127.0.0.1', via: 'test' })

describe('web app serving', () => {
  test('the app shell for any page, with the CSP and no-cache', async () => {
    for (const p of ['/', '/c/0192f0a0-0000-7000-8000-000000000000', '/files?path=a', '/admin/members']) {
      const r = await get(p)
      expect(r.status).toBe(200)
      expect(await r.text()).toContain('<div id="root">')
      expect(r.headers.get('cache-control')).toBe('no-cache')
      const csp = r.headers.get('content-security-policy')!
      expect(csp).toContain("frame-ancestors 'none'")
      expect(csp).toContain("img-src 'self' data: blob:")
      expect(csp).toContain("connect-src 'self' blob: wss://acme.localhost ws://acme.localhost")
      // one other frame: the hosting service's phone-check page (the step-up's text message), by its exact origin
      expect(csp).toContain("frame-src 'self' https://account.trina.app/phone-check;")
      expect(csp).toContain("child-src 'self' https://account.trina.app/phone-check;")
      expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval';")
      expect(csp).toContain("base-uri 'none'")
      expect(csp).not.toContain("'unsafe-eval'")
      // no inline, data: or blob: scripts in the app page (tab 5: the XSS backstop for answers and previews)
      expect(csp).not.toMatch(/script-src[^;]*('unsafe-inline'|data:|blob:)/)
      expect(r.headers.get('x-frame-options')).toBe('DENY')
    }
  })
  test('hashed assets are immutable; vendor files answer CORS for opaque-origin frames', async () => {
    const a = await get('/assets/index-abc123.js')
    expect(a.headers.get('cache-control')).toContain('immutable')
    const v = await get('/vendor/react.js')
    expect(v.headers.get('access-control-allow-origin')).toBe('*')
    expect(v.headers.get('cache-control')).toBe('no-cache')
    expect(v.headers.get('content-type')).toContain('javascript')
    expect((await get('/vendor/chunk-a1b2c3.js')).headers.get('cache-control')).toContain('immutable')
  })
  test("pdf.js's data files: cached for good, WebAssembly and the fallback scripts with their types, a missing one is a 404", async () => {
    const base = '/assets/pdfjs-6.3.289'
    const wasm = await get(`${base}/wasm/jbig2.wasm`)
    expect(wasm.status).toBe(200)
    expect(wasm.headers.get('content-type')).toBe('application/wasm')
    expect(wasm.headers.get('cache-control')).toContain('immutable')
    expect((await get(`${base}/wasm/jbig2_nowasm_fallback.js`)).headers.get('content-type')).toContain('javascript')
    const cmap = await get(`${base}/cmaps/UniKS-UCS2-H.bcmap`)
    expect(cmap.status).toBe(200)
    expect(await cmap.text()).toBe('\x01cmap')
    // never the app shell (pdf.js would read HTML as a CMap / font / decoder)
    const gone = await get(`${base}/cmaps/KSC-EUC-H.bcmap`)
    expect(gone.status).toBe(404)
    expect(await gone.text()).not.toContain('<div id="root">')
  })
  test('service worker and manifest', async () => {
    const sw = await get('/sw.js')
    expect(sw.headers.get('service-worker-allowed')).toBe('/')
    expect(sw.headers.get('cache-control')).toBe('no-cache')
    expect((await get('/manifest.webmanifest')).headers.get('content-type')).toBe('application/manifest+json')
  })
  test('an SVG under /icons/ (the logos in Discover) runs nothing and loads nothing when opened on its own, however the address is spelled', async () => {
    for (const p of ['/icons/connectors/acme.svg', '/icons/connectors/acme%2Esvg', '/icons%2Fconnectors/acme.svg', '/%69cons/connectors/acme.svg']) {
      const r = await get(p)
      expect({ p, status: r.status }).toEqual({ p, status: 200 })
      expect(r.headers.get('content-type')).toContain('image/svg+xml')
      expect(r.headers.get('content-security-policy')).toBe(SVG_ICON_CSP)
      expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    }
    expect(SVG_ICON_CSP).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox")
    // the mock server of the browser tests serves the build through the same handler
    const mock = serveWeb(new Request('http://x/icons/connectors/acme.svg'), { dist: DIST, dev: false, devPort: 0 })!
    expect(mock.headers.get('content-security-policy')).toBe(SVG_ICON_CSP)
    expect(mock.headers.get('x-content-type-options')).toBe('nosniff')
    // other files under /icons/ and SVGs elsewhere keep their headers
    expect((await get('/icons/icon-512.png')).headers.get('content-security-policy')).toBeNull()
    expect((await get('/assets/logo-abc123.svg')).headers.get('content-security-policy')).toBeNull()
  })
  test('a missing asset is a 404, not the app shell', async () => {
    expect((await get('/assets/gone-123.js')).status).toBe(404)
    expect((await get('/vendor/nope.js')).status).toBe(404)
    // any other missing file too (a browser asking for /favicon.png must not get the page as an icon)
    for (const p of ['/favicon.png', '/favicon.ico', '/robots.txt', '/apple-touch-icon.png']) expect({ p, status: (await get(p)).status }).toEqual({ p, status: 404 })
  })
  test('no way out of dist: dotfiles, traversal, encoded slashes, symlinks', async () => {
    for (const p of ['/.hidden', '/%2e%2e/outside/secret.txt', '/assets/..%2f..%2foutside%2fsecret.txt', '/link.txt', '/%E0%A4%A']) {
      const r = await get(p)
      expect(await r.text()).not.toContain('secret')
    }
    expect(safeFile(DIST, '/link.txt')).toBeNull()
    expect(safeFile(DIST, '/..%2Foutside/secret.txt')).toBeNull()
    expect(safeFile(DIST, '/assets/index-abc123.js')).toBe(fs.realpathSync(path.join(DIST, 'assets', 'index-abc123.js')))
  })
  test('/api stays with the API (JSON 404, not the shell)', async () => {
    const r = await get('/api/nope')
    expect(r.status).toBe(404)
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('not_found')
  })
  test('desktop downloads from <data>/downloads: signed-in people only (tests/unit/office-desktop.test.ts has the rest)', async () => {
    const idx = await get('/downloads/index.json')
    expect(idx.status).toBe(401)
    expect(await idx.text()).not.toContain('TeamAX.dmg')
    expect((await get('/downloads/TeamAX.dmg')).status).toBe(401)
    // the URL parser folds ".." away: this is /app.db of the web build, a missing file (404), never the database
    const folded = await get('/downloads/../app.db')
    expect(folded.status).toBe(404)
    expect(await folded.text()).not.toContain('SQLite')
    expect(await (await get('/downloads/%2e%2e/app.db')).text()).not.toContain('SQLite')
    expect((await get('/downloads/..%2fapp.db')).status).toBe(401)
    // serveWeb alone (the web client's mock server) never serves the folder
    expect(serveWeb(new Request('http://x/downloads/TeamAX.dmg'), { dist: DIST, dev: false, devPort: 0 })!.status).toBe(404)
  })
  test('without a build: dev explains how to start the web app, prod says what is missing', () => {
    const empty = path.join(BASE, 'empty')
    fs.mkdirSync(empty, { recursive: true })
    const dev = serveWeb(new Request('http://x/'), { dist: empty, dev: true, devPort: 19100 })!
    expect(dev.status).toBe(200)
    const prod = serveWeb(new Request('http://x/'), { dist: empty, dev: false, devPort: 0 })!
    expect(prod.status).toBe(500)
    expect(serveWeb(new Request('http://x/api/me'), { dist: DIST, dev: false, devPort: 0 })).toBeNull()
  })
  test('the CSP never puts a hostile Host header into the policy', async () => {
    expect(appCsp('evil.example; script-src *')).not.toContain('evil')
    expect(appCsp(null)).toContain("connect-src 'self' blob:;")
    const opts = { dist: DIST, dev: false, devPort: 0 }
    expect(serveWeb(new Request('http://x/sandbox/frame'), opts)!.status).toBe(200)
    // a host the policy could not name safely gets no receiver at all
    expect(serveWeb(new Request('http://a_b/sandbox/frame'), opts)!.status).toBe(400)
  })
  test('the sandbox receiver: fixed document, sandbox CSP, framable only by this server (overrides X-Frame-Options)', async () => {
    const r = await get('/sandbox/frame?v=2026')
    expect(r.status).toBe(200)
    expect(await r.text()).toBe(SANDBOX_RECEIVER)
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8')
    const csp = r.headers.get('content-security-policy')!
    expect(csp).toBe(frameCsp('acme.localhost'))
    expect(csp.startsWith('sandbox allow-scripts; ')).toBe(true)
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("connect-src 'none'")
    expect(csp).toContain('frame-ancestors https://acme.localhost http://acme.localhost')
    expect(csp).toContain('https://acme.localhost/vendor/ http://acme.localhost/vendor/')
    expect(r.headers.get('set-cookie')).toBeNull()
    // frame-ancestors is the framing rule here; the app-wide X-Frame-Options: DENY is left off
    expect(r.headers.get('x-frame-options')).toBeNull()
    // the receiver only takes a document from its parent
    expect(SANDBOX_RECEIVER).toContain('e.source !== window.parent')
    expect(SANDBOX_FRAME_URL.startsWith('/sandbox/frame?v=')).toBe(true)
  })
  test('the meta CSP the web app writes into frames is the same policy as the receiver header', () => {
    expect(artifactCsp('https://acme.localhost')).toBe(sandboxPolicy(['https://acme.localhost/vendor/']))
  })
  test('the receiver takes away direct connections before it writes anything (docs/DECISIONS.md "Artifact frames")', async () => {
    const script = SANDBOX_RECEIVER.slice(SANDBOX_RECEIVER.indexOf('<script>') + 8, SANDBOX_RECEIVER.lastIndexOf('</script>'))
    expect(() => new Function(script)).not.toThrow() // valid script
    const at = (s: string) => {
      const i = script.indexOf(s)
      expect(i, s).toBeGreaterThan(-1)
      return i
    }
    // WebRTC / WebTransport by pattern (not a fixed list), camera and microphone
    expect(script).toContain('/^(webkit|moz)?RTC|^WebTransport/')
    const order = [
      at('getOwnPropertyNames(W)'),
      at('lock(navigator, "mediaDevices"'),
      at('new MutationObserver'), // nested frames removed as they appear …
      at('lock(Element.prototype, "attachShadow"'), // … in every shadow root, none clonable
      at('lock(docs[i], "write"'), // no HTML parser after the first write
      at('lock(Element.prototype, "setHTMLUnsafe"'),
      at('lock(Document, "parseHTMLUnsafe"'),
      at('lock(W, "open"'), // no window.open (WebKit: a javascript: URL into this frame is a fresh window)
      at('watch(D)'),
      at('call(write, D, html.replace(/shadowrootmode/gi'), // the one write: declarative shadow roots off
    ]
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // the document is written only after the receiver's own load (two loads for SandboxFrame to count, QA TC-218)
    expect(script).toContain('W.addEventListener("load", function () { loaded = true; if (html !== N) W.setTimeout(render, 0); });')
    expect(script).toContain('if (loaded) render();')
    // the watcher keeps its own copies of the built-ins (a page that changes prototypes cannot blind it)
    for (const s of ['Element.prototype.querySelectorAll', 'Node.prototype.removeChild', 'MutationObserver.prototype.observe', 'getter(MutationRecord.prototype, "addedNodes")']) expect(at(s)).toBeLessThan(order[8]!)
    expect(script).toContain('FRAMES.iframe = FRAMES.frame = FRAMES.object = FRAMES.embed = FRAMES.fencedframe = FRAMES.portal = 1')
    expect(script).not.toMatch(/clonable\s*=/)
    const r = await get('/sandbox/frame?v=2026')
    expect(r.headers.get('x-dns-prefetch-control')).toBe('off')
  })
})

describe('the notice index (/licenses/manifest.json, README.txt): no build fingerprint to signed-out callers on the internet', () => {
  const MANIFEST = '{"release":{"version":"9.8.7"},"packages":[{"id":"left-pad@1.3.0"}]}\n'
  const README = 'Pending (1):\n- license-declaration-needs-review: left-pad@1.3.0\n'
  let realResolve: AppContext['services']['sessions']['resolve']
  beforeAll(() => {
    write(path.join(DIST, 'licenses', 'manifest.json'), MANIFEST)
    write(path.join(DIST, 'licenses', 'README.txt'), README)
    // the copies a bundle's web root holds (scripts/release-notices.ts mirrorPath): the licence texts stay public
    write(path.join(DIST, 'licenses', 'LICENSE'), 'GNU AFFERO GENERAL PUBLIC LICENSE\n')
    write(path.join(DIST, 'licenses', 'packages', 'left-pad@1.3.0-0123456789abcdef', 'LICENSE'), 'MIT License\n')
    write(path.join(DIST, 'assets', 'manifest.json'), '{}')
    fs.linkSync(path.join(DIST, 'licenses', 'manifest.json'), path.join(DIST, 'hardlink.json'))
    // a request with x-test-user is signed in (the real session service needs a database row and a cookie)
    const sessions = ctx.services.sessions
    realResolve = sessions.resolve.bind(sessions)
    sessions.resolve = async (req, info) => req.headers.get('x-test-user') ? { user: { id: 'u1', role: 'member' } } as never : realResolve(req, info)
  })
  afterAll(() => { ctx.services.sessions.resolve = realResolve })
  const fetchAs = (p: string, via: 'relay' | 'direct' | 'local', o: { tunnel?: boolean; as?: string; ip?: string; method?: string } = {}) =>
    app.fetch(new Request('http://acme.localhost' + p, { method: o.method ?? 'GET', headers: o.as ? { 'x-test-user': o.as } : {} }), { ip: o.ip ?? '203.0.113.7', via, tunnel: o.tunnel, port: 19172 })
  const spellings = ['/licenses/manifest.json', '/licenses/%6Danifest.json', '/licenses/manifest%2Ejson', '/%6Cicenses/manifest.json', '/licenses/manifest.json?x=1',
    '//licenses//manifest.json', '/licenses/./manifest.json', '/x/../licenses/manifest.json', '/hardlink.json', '/licenses/README.txt', '/licenses/%52EADME.txt']

  test('signed out through the relay or the office internet address: 404 for every spelling, GET and HEAD', async () => {
    for (const p of spellings) {
      for (const r of [await fetchAs(p, 'relay'), await fetchAs(p, 'relay', { ip: '127.0.0.1' }), await fetchAs(p, 'direct', { tunnel: true }), await fetchAs(p, 'relay', { method: 'HEAD' })]) {
        expect(r.status).toBe(404)
        // `//` spellings are no file at all (safeFile), so they get the ordinary missing-file answer
        if (!p.includes('//')) expect(r.headers.get('cache-control')).toBe('private, no-store')
        const body = await r.text()
        expect(body).not.toContain('9.8.7')
        expect(body).not.toContain('left-pad')
      }
    }
  })
  test('signed in through the relay, and this server / the office network signed out: the files, never cached', async () => {
    for (const [p, text] of [['/licenses/manifest.json', MANIFEST], ['/licenses/README.txt', README]] as const) {
      for (const r of [await fetchAs(p, 'relay', { as: 'member' }), await fetchAs(p, 'direct', { tunnel: true, as: 'member' }),
        await fetchAs(p, 'direct', { ip: '192.168.1.50' }), await fetchAs(p, 'local', { ip: '127.0.0.1' })]) {
        expect(r.status).toBe(200)
        expect(r.headers.get('cache-control')).toBe('private, no-store')
        expect(await r.text()).toBe(text)
      }
    }
  })
  test('the licence texts and the package notices stay public through the relay (the notice obligations)', async () => {
    for (const p of ['/licenses/LICENSE', '/licenses/packages/left-pad@1.3.0-0123456789abcdef/LICENSE', '/assets/manifest.json']) {
      const r = await fetchAs(p, 'relay')
      expect(r.status).toBe(200)
    }
  })
  test('isNoticeIndex matches the file served, not the spelling', () => {
    expect(isNoticeIndex(DIST, '/licenses/manifest.json')).toBe(true)
    expect(isNoticeIndex(DIST, '/licenses/%6danifest.json')).toBe(true)
    expect(isNoticeIndex(DIST, '/licenses/README.txt')).toBe(true)
    expect(isNoticeIndex(DIST, '/hardlink.json')).toBe(true)
    expect(isNoticeIndex(DIST, '/licenses/LICENSE')).toBe(false)
    expect(isNoticeIndex(DIST, '/assets/manifest.json')).toBe(false)
    expect(isNoticeIndex(DIST, '/manifest.webmanifest')).toBe(false)
    expect(isNoticeIndex(DIST, '/licenses/missing.json')).toBe(false)
    expect(isNoticeIndex(path.join(BASE, 'nope'), '/licenses/manifest.json')).toBe(false)
  })
})
