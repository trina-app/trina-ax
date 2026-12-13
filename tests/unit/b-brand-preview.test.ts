// 회사 소개's company card (docs/decisions/20261213-company-profile-card.md, server/src/onboarding/brand-preview.ts):
// GET /api/onboarding/welcome/brand/preview names the logo (the team's, else the website's staged icon, else its logo
// picture) and up to four of the website's pictures, all as this server's stored copies; GET …/brand/picture serves
// them (PNG/JPEG/WebP by the bytes, nosniff, a sandbox CSP, cross-site refused, owner only), also after the press placed
// them in the brand folder. Nothing is fetched by either.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { makePng, pngOf, SVG } from '../lib/images'
import { BrandCollector } from '../../server/src/onboarding/brand-assets'
import { setSiteIconNetForTests } from '../../server/src/admin/team-icon-site'

setDefaultTimeout(60_000)

const page = (head: string, body = '') => `<!doctype html><html><head><title>Acme</title>${head}</head><body>${body}</body></html>`

describe('the company card (a team server)', () => {
  let h: Harness
  let web: ReturnType<typeof Bun.serve>
  let hits = 0
  const site = (p = '/') => `http://www.acme.example:${web.port}${p}`
  const icon = pngOf(192, 192, (x, y) => (Math.hypot(x - 96, y - 96) < 60 ? [255, 255, 255] : [14, 94, 78]))
  const photos = [makePng(800, 600, [200, 40, 40]), makePng(900, 600, [40, 200, 40]), makePng(1000, 600, [40, 40, 200]), makePng(700, 600, [120, 120, 20]), makePng(640, 480, [20, 120, 120])]
  const net = { testAllow: (ip: string) => ip === '127.0.0.1', lookup: async () => [{ address: '127.0.0.1', family: 4 }] }
  beforeAll(async () => {
    web = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
      hits++
      const u = new URL(req.url)
      if (u.pathname === '/touch.png') return new Response(icon, { headers: { 'content-type': 'image/png' } })
      if (u.pathname === '/logo.svg') return new Response(SVG, { headers: { 'content-type': 'image/png' } })
      const m = /^\/p(\d)\.png$/.exec(u.pathname)
      if (m) return new Response(photos[Number(m[1])], { headers: { 'content-type': 'image/png' } })
      return new Response('nothing', { status: 404 })
    } })
    h = await startHarness({ name: 'b-brand-preview', fetch: { ...net, timeoutMs: 3000 } })
    setSiteIconNetForTests(h.ctx, { net, ai: false })
  })
  afterAll(async () => { setSiteIconNetForTests(h?.ctx, null); await h?.close(); web?.stop(true) })

  const preview = () => h.api('dana').call(API.welcomeBrandPreview)
  /** a website reading's draft chat of the owner, its first page given to the collector as web_fetch would */
  async function readSite(head: string): Promise<string> {
    const chat = await h.api('dana').call(API.createChat, { body: {} })
    h.ctx.db.query("INSERT INTO onboarding_profile_drafts (chat_id, user_id, source, website, site, created_at) VALUES (?, 'dana', 'website', ?, 'acme.example', ?)").run(chat.id, site(), new Date(Date.now() + Math.random()).toISOString())
    const c = new BrandCollector(h.ctx.db, chat.id, { dataDir: h.ctx.engineConfig.dataDir, log: h.ctx.log, inScope: () => true, siteIcon: true })
    const imgs = photos.map((_, i) => `<img src="/p${i}.png" srcset="/p${i}.png 2x" alt="photo ${i}">`).join('')
    c.page({ url: site(), title: 'Acme', text: 'Acme makes quiet desk fans.', html: page(head, `<img src="/logo.svg" class="logo">${imgs}`) }, net)
    await c.idle()
    return chat.id
  }

  test('no reading yet: no logo, no photos, nothing to set', async () => {
    expect(await preview()).toEqual({ logo: null, setsTeamLogo: false, photos: [] })
  })

  test('after a reading: the staged icon (saving sets it) and four photos, stored copies only; the pictures are served safely', async () => {
    await readSite('<link rel="apple-touch-icon" sizes="192x192" href="/touch.png">')
    const p = await preview()
    expect(p.setsTeamLogo).toBe(true)
    expect(p.logo).toMatchObject({ from: 'site' })
    expect(p.logo!.src).toMatch(/^\/api\/onboarding\/welcome\/brand\/picture\?n=icon&v=[0-9a-f]{16}$/)
    expect(p.photos).toHaveLength(4)
    for (const ph of p.photos) {
      expect(ph.src).toMatch(/^\/api\/onboarding\/welcome\/brand\/picture\?n=\d+&v=[0-9a-f]{16}$/)
      expect(ph.src).not.toContain('acme.example')
    }
    const before = hits
    const r = await h.req('dana', p.photos[0]!.src)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('image/png')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(new Uint8Array(await r.arrayBuffer()).slice(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    const ic = await h.req('dana', p.logo!.src)
    expect(ic.status).toBe(200)
    expect(ic.headers.get('content-type')).toBe('image/png')
    // nothing is fetched from the website for either
    expect(hits).toBe(before)
    // another site's request, a member, a name that is not a number, a number that is not a picture of this reading
    expect((await h.req('dana', p.photos[0]!.src, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await h.req('alice', p.photos[0]!.src)).status).toBe(403)
    expect((await h.req('dana', '/api/onboarding/welcome/brand/picture?n=../../etc/passwd')).status).toBe(400)
    expect((await h.req('dana', '/api/onboarding/welcome/brand/picture?n=99999')).status).toBe(404)
    expect((await h.req('alice', '/api/onboarding/welcome/brand/preview')).status).toBe(403)
  })

  test('the press sets the team logo; the card then shows the team logo and the placed photos', async () => {
    await h.api('dana').call(API.saveCompanyProfile, { body: { website: 'https://www.acme.example/', name: 'Acme', oneLine: 'Quiet desk fans', products: 'Desk fans', audience: '', tone: [], avoid: '', sources: [] } })
    const r = await h.api('dana').call(API.welcomeBrand, { body: { files: [] } })
    expect(r.teamIcon?.version).toMatch(/^[0-9a-f]{16}$/)
    const p = await preview()
    expect(p.logo).toEqual({ src: `/team-icon?v=${r.teamIcon!.version}`, from: 'team' })
    expect(p.setsTeamLogo).toBe(false)
    expect(p.photos).toHaveLength(4)
    // the stored copy now comes from the brand folder (read as the owner)
    const got = await h.req('dana', p.photos[1]!.src)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
  })

  test('a team that has a logo: the card shows it, and saving never claims to replace it', async () => {
    await readSite('<link rel="apple-touch-icon" sizes="192x192" href="/touch.png">')
    const p = await preview()
    expect(p.logo?.from).toBe('team')
    expect(p.setsTeamLogo).toBe(false)
  })

  test('no square icon and no team logo: the website\'s logo picture if it has one (never SVG), else none', async () => {
    const me = await h.api('dana').call(API.me)
    if (me.team.iconVersion) expect((await h.req('dana', `/api/admin/team-icon?version=${me.team.iconVersion}`, { method: 'DELETE' })).status).toBe(204)
    await readSite('')
    const p = await preview()
    // the only logo the page names is an SVG: never kept, so the card shows the initial
    expect(p.logo).toBeNull()
    expect(p.setsTeamLogo).toBe(false)
    expect(p.photos.length).toBeGreaterThan(0)
  })
})
