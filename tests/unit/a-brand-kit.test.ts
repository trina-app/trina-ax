// The team's brand kit (Admin › Brand; docs/decisions/20261209-artifacts-brand-kit.md; shared/src/brand-tokens.ts,
// server/src/admin/brand.ts, server/src/routes/brand.ts): the tokens and their contrast rule, the prefill from the
// company profile and the team logo, validation (colours, the font allow-list, the footer, the theme), the stale
// version, who may read and write it, and the logo (PNG/JPEG/WebP checks, SVG drawn to a PNG, never kept as SVG).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { BRAND_NEUTRAL, brandCss, brandTokens, brandWarnings, contrast, imageInfo, type BrandKitFields } from '@mycel/shared'
import * as sharedColour from '@mycel/shared/colour'
import { applyLogoChoice, brandLogoFile, pendingLogoFile, prefillKit, saveBrandLogo, svgDrawSide } from '../../server/src/admin/brand'
import { SVG_MAX_KB } from '../../server/src/admin/brand-text'
import { SVG_RASTER_LIMITS } from '../../server/src/onboarding/svg-raster'
import * as serverColors from '../../server/src/promo-video/colors'
import * as serverPalette from '../../server/src/promo-video/palette'
import { WORK } from '../lib/env'
import { makePng, SVG } from '../lib/images'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'

const KIT: BrandKitFields = { name: 'Acme', logo: null, primary: '#1f6feb', secondary: null, font: 'pretendard', footer: 'Acme · 대외비', pageNumbers: true, confidential: false, theme: 'auto' }

describe('tokens (shared/src/brand-tokens.ts)', () => {
  test('every text colour reaches 4.5:1 on its ground, for many colours and every theme', () => {
    const colours = ['#1f6feb', '#ffd400', '#f2b705', '#ffffff', '#000000', '#37ee6a', '#e8e8e8', '#7a1fa2', '#ff5f5f', '#0b140d', '#9aa0aa']
    for (const primary of colours) for (const theme of ['auto', 'paper', 'ink', 'brand'] as const) {
      const t = brandTokens({ ...KIT, primary, theme })
      const c = t.colors
      expect(contrast(c.ink, c.paper)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c.muted, c.paper)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c.accent, c.paper)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c.onCover, c.cover)).toBeGreaterThanOrEqual(4.5)
      expect(t.look).not.toBe('auto' as never)
    }
  })
  test('a colour that misses contrast is moved, never used as it is; one that reaches it is kept', () => {
    const yellow = brandTokens({ ...KIT, primary: '#ffd400', theme: 'paper' })
    expect(yellow.colors.brand).toBe('#ffd400') // the mark stays the brand
    expect(yellow.colors.accent).not.toBe('#ffd400') // as text it is darkened
    const blue = brandTokens({ ...KIT, primary: '#0b3d91', theme: 'paper' })
    expect(blue.colors.accent).toBe('#0b3d91')
  })
  test('auto follows the deck: a deep colour → brand, a vivid one → ink, a light, muted or grey one → paper', () => {
    expect(brandTokens({ ...KIT, primary: '#0b3d91' }).look).toBe('brand')
    expect(brandTokens({ ...KIT, primary: '#37ee6a' }).look).toBe('ink')
    expect(brandTokens({ ...KIT, primary: '#f5e6c8' }).look).toBe('paper')
    expect(brandTokens({ ...KIT, primary: '#808080' }).look).toBe('paper')
  })
  test('"brand" for a colour that cannot carry text falls back to paper, with a warning', () => {
    const k = { ...KIT, primary: '#ffd400', theme: 'brand' as const }
    // #ffd400 carries near-black text: brand fits; a mid grey-ish orange that carries neither does not
    expect(brandTokens(k).look).toBe('brand')
    // the deck's rule: black, white or a grey is no brand colour, whatever its contrast (theme.ts lookFor, usableBrand)
    for (const primary of ['#000000', '#ffffff', '#808080']) {
      expect(brandTokens({ ...KIT, primary, theme: 'brand' }).look).toBe('paper')
      expect(brandWarnings({ ...KIT, primary, theme: 'brand' }).map((w) => w.code)).toContain('brand_look_unfit')
    }
    const mid = { ...KIT, primary: '#e0712c', theme: 'brand' as const }
    if (brandTokens(mid).look !== 'brand') expect(brandWarnings(mid).map((w) => w.code)).toContain('brand_look_unfit')
  })
  test('CSS custom properties and the Office values a PPTX/DOCX writer takes', () => {
    const t = brandTokens({ ...KIT, secondary: '#f2b705', font: 'noto-serif-kr', confidential: true })
    expect(t.css['--brand']).toBe('#1f6feb')
    // the second colour is a mark on the white page: moved to 3:1 (it is 1.9:1 as given)
    expect(t.css['--brand-2']).not.toBe('#f2b705')
    expect(contrast(t.colors.brand2, t.colors.paper)).toBeGreaterThanOrEqual(3)
    expect(t.css['--font']).toContain('Noto Serif KR')
    for (const k of ['--ink', '--paper', '--line', '--accent', '--on-brand']) expect(t.css[k as `--${string}`]).toMatch(/^#[0-9a-f]{6}$/)
    expect(t.office.colors.brand).toBe('1F6FEB')
    for (const v of Object.values(t.office.colors)) expect(v).toMatch(/^[0-9A-F]{6}$/)
    expect(t.office).toMatchObject({ fontLatin: 'Noto Serif KR', fontEastAsia: 'Noto Serif KR', embedFont: true, footer: 'Acme · 대외비', pageNumbers: true, confidential: true })
    expect(brandCss(t, '.x')).toStartWith('.x{--brand:#1f6feb;')
    // deterministic: the same kit gives the same tokens
    expect(brandTokens({ ...KIT })).toEqual(brandTokens({ ...KIT }))
  })
  test('the second colour reaches 3:1 on every look, and the admin is told when it was moved', () => {
    for (const theme of ['paper', 'brand', 'ink', 'auto'] as const) for (const secondary of ['#fff3b0', '#f2b705', '#1e4620', '#0b0b0c']) {
      const t = brandTokens({ ...KIT, secondary, theme })
      expect({ theme, secondary, ok: contrast(t.colors.brand2, t.colors.paper) >= 3 }).toEqual({ theme, secondary, ok: true })
      const warned = brandWarnings({ ...KIT, secondary, theme }).find((w) => w.code === 'secondary_contrast')
      expect(!!warned).toBe(t.colors.brand2 !== secondary)
      if (warned) expect(warned.used).toBe(t.colors.brand2)
    }
    // the review's case: a pale yellow on paper was 1.1:1
    expect(contrast('#fff3b0', brandTokens({ ...KIT, primary: '#f5e6c8', secondary: '#fff3b0', theme: 'paper' }).colors.paper)).toBeLessThan(1.2)
  })
  test('one colour maths for the deck, the video and the brand kit: the server re-exports the shared functions', () => {
    for (const n of ['contrast', 'mix', 'onColor', 'towardContrast', 'lightenToContrast', 'luminance', 'isGrey', 'isHex'] as const) expect(serverColors[n]).toBe(sharedColour[n])
    for (const n of ['hsl', 'fromHsl', 'lightTo', 'rgba', 'usableBrand'] as const) expect(serverPalette[n]).toBe(sharedColour[n])
    // the ink look's accent is the deck's: the brand lightened with its hue kept (lightTo), not mixed toward white
    const t = brandTokens({ ...KIT, primary: '#7a1fa2', theme: 'ink' })
    expect(t.colors.accent).toBe(sharedColour.lightTo('#7a1fa2', t.colors.paper, 4.5, sharedColour.hsl('#7a1fa2')[2]))
  })
  test('warnings: low contrast, a secondary too close to the primary, a font exports do not embed', () => {
    expect(brandWarnings(KIT)).toEqual([])
    // a dark blue and a dark green of about the same lightness are two colours, not one
    expect(brandWarnings({ ...KIT, primary: '#0b3d91', secondary: '#1e4620' })).toEqual([])
    const w = brandWarnings({ ...KIT, primary: '#ffd400', secondary: '#ffd500', font: 'malgun-gothic', theme: 'paper' }).map((x) => x.code)
    expect(w).toEqual(['primary_contrast', 'secondary_contrast', 'secondary_close', 'font_not_embedded'])
    const low = brandWarnings({ ...KIT, primary: '#ffd400', theme: 'paper' })[0]!
    expect(low.ratio).toBeLessThan(4.5)
    expect(contrast(low.used!, brandTokens({ ...KIT, primary: '#ffd400', theme: 'paper' }).colors.paper)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('the prefill (server/src/admin/brand.ts)', () => {
  test('the profile\'s first two colours, the team logo, the company or team name, Pretendard, page numbers, auto', () => {
    expect(prefillKit({ profileColors: ['#c8102e', '#0a0a0a', '#ffffff'], companyName: '한빛', teamName: 'Team', teamIcon: true }))
      .toEqual({ name: '한빛', logo: 'team-icon', primary: '#c8102e', secondary: '#0a0a0a', font: 'pretendard', footer: '한빛', pageNumbers: true, confidential: false, theme: 'auto' })
    expect(prefillKit({ profileColors: [], companyName: '', teamName: 'Acme', teamIcon: false }))
      .toMatchObject({ name: 'Acme', logo: null, primary: BRAND_NEUTRAL, secondary: null, footer: 'Acme' })
  })
})

describe('the logo upload', () => {
  const dir = path.join(WORK, 'a-brand-logo')
  beforeAll(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }) })
  const body = (b: Uint8Array) => (async function* () { yield b })()
  test('an SVG is drawn to a PNG, and only the PNG is kept, as the pending logo (never the live one)', async () => {
    const png = Buffer.from(makePng(128, 64))
    const saved = await saveBrandLogo(dir, body(SVG), 'image/svg+xml', 'en', async () => png)
    expect(saved).toMatchObject({ type: 'image/png', width: 128, height: 64 })
    expect(imageInfo(new Uint8Array(fs.readFileSync(pendingLogoFile(dir))))).toEqual({ type: 'image/png', width: 128, height: 64 })
    expect(fs.readFileSync(pendingLogoFile(dir), 'utf8')).not.toContain('<svg')
    expect(fs.existsSync(brandLogoFile(dir))).toBe(false)
    // a save with "upload" moves it into place; one without removes both
    expect(applyLogoChoice(dir, 'upload')).toEqual({ set: saved.version })
    expect(fs.existsSync(brandLogoFile(dir))).toBe(true)
    expect(fs.existsSync(pendingLogoFile(dir))).toBe(false)
    expect(applyLogoChoice(dir, null)).toEqual({ removed: true })
    expect(fs.existsSync(brandLogoFile(dir))).toBe(false)
  })
  test('SVG refusals say what happened: cannot draw here (503), busy (409, try again), too large (413), not drawable (400)', async () => {
    fs.rmSync(pendingLogoFile(dir), { force: true })
    await expect(saveBrandLogo(dir, body(SVG), 'image/svg+xml', 'ko', async () => 'unavailable')).rejects.toMatchObject({ code: 'unavailable' })
    await expect(saveBrandLogo(dir, body(SVG), 'image/svg+xml', 'en', async () => 'busy')).rejects.toMatchObject({ code: 'busy', userMessage: 'The server is busy drawing something else. Try again in a moment.' })
    await expect(saveBrandLogo(dir, body(SVG), 'image/svg+xml', 'en', async () => null)).rejects.toMatchObject({ code: 'validation' })
    // between the SVG limit and the 1 MiB upload limit: refused before drawing, in words that say the size
    const big = new Uint8Array(SVG_RASTER_LIMITS.maxSvgBytes + 1).fill(0x20)
    big.set(SVG)
    let drawn = false
    await expect(saveBrandLogo(dir, body(big), 'image/svg+xml', 'en', async () => { drawn = true; return null })).rejects.toMatchObject({ code: 'payload_too_large', userMessage: 'An SVG logo can be at most 512 KB. Upload a smaller SVG or a PNG.' })
    expect(drawn).toBe(false)
    expect(SVG_MAX_KB * 1024).toBe(SVG_RASTER_LIMITS.maxSvgBytes)
    expect(fs.existsSync(pendingLogoFile(dir))).toBe(false)
  })
  test('a wide wordmark: an SVG is drawn large enough for a 32 px short side; a raster one may be 16 px low', async () => {
    expect(svgDrawSide(1)).toBe(SVG_RASTER_LIMITS.side)
    expect(svgDrawSide(30)).toBe(960)
    expect(svgDrawSide(1 / 30)).toBe(960)
    expect(svgDrawSide(1000)).toBe(4096)
    await expect(saveBrandLogo(dir, body(makePng(400, 20)), 'image/png', 'en', async () => null)).resolves.toMatchObject({ width: 400, height: 20 })
    await expect(saveBrandLogo(dir, body(makePng(400, 12)), 'image/png', 'en', async () => null)).rejects.toMatchObject({ code: 'validation' })
  })
  test('a JPEG logo loses its EXIF (camera, the place it was taken), the picture stays', async () => {
    const fixtures = path.join(import.meta.dir, '../fixtures/exif')
    const jpeg = new Uint8Array(fs.readFileSync(path.join(fixtures, 'portrait-o1.jpg')))
    expect(Buffer.from(jpeg).toString('latin1')).toContain('FixtureCam')
    const saved = await saveBrandLogo(dir, body(jpeg), 'image/jpeg', 'en', async () => null)
    const kept = fs.readFileSync(pendingLogoFile(dir)).toString('latin1')
    for (const leak of ['FixtureCam', 'GPS', 'xmpmeta', 'Exif\0\0']) expect(kept).not.toContain(leak)
    expect(saved).toMatchObject({ type: 'image/jpeg', width: 64, height: 48 })
  })
  test('the team logo\'s checks: the type, the first bytes, the pixel size', async () => {
    await expect(saveBrandLogo(dir, body(makePng(64, 64)), 'image/gif', 'en', async () => null)).rejects.toMatchObject({ code: 'validation' })
    await expect(saveBrandLogo(dir, body(SVG), 'image/png', 'en', async () => null)).rejects.toMatchObject({ code: 'validation' })
    await expect(saveBrandLogo(dir, body(makePng(8, 8)), 'image/png', 'en', async () => null)).rejects.toMatchObject({ code: 'validation' })
    await expect(saveBrandLogo(dir, body(new Uint8Array(1024 * 1024 + 1)), 'image/png', 'en', async () => null)).rejects.toMatchObject({ code: 'payload_too_large' })
  })
})

describe('the API', () => {
  let h: Harness
  let owner: Client
  let admin: Client
  let member: Client
  beforeAll(async () => {
    h = await harness('brand-kit')
    owner = await withOwner(h)
    admin = (await addMember(h, owner, { username: 'adam', role: 'admin' })).client
    member = (await addMember(h, owner, { username: 'mia' })).client
  }, 30_000)
  afterAll(async () => { await h?.close() })
  const put = (c: Client, body: Record<string, unknown>) => c.try('PUT', '/api/admin/brand', body)
  const input = (over: Record<string, unknown> = {}) => ({ name: 'Acme', logo: null, primary: '#1f6feb', secondary: '#f2b705', font: 'pretendard', footer: 'Acme', pageNumbers: true, confidential: false, theme: 'auto', version: 0, ...over })

  test('before a save: a prefill from the company profile (its colours) and the team name', async () => {
    await owner.call('PUT', '/api/onboarding/profile', { website: '', name: '', oneLine: '', products: '', audience: '', tone: [], avoid: 'x', sources: [], colors: ['#c8102e', '#0a0a0a'] })
    const r = await owner.call('GET', '/api/admin/brand')
    expect(r.saved).toBe(false)
    expect(r.kit).toMatchObject({ version: 0, primary: '#c8102e', secondary: '#0a0a0a', name: 'Acme', footer: 'Acme', font: 'pretendard', theme: 'auto', logo: null, logoUrl: null })
    expect(r.prefill).toEqual({ profileColors: true, teamIcon: false, teamName: true })
    expect(r.profileColors).toEqual(['#c8102e', '#0a0a0a'])
    expect(r.tokens.css['--brand']).toBe('#c8102e')
    // a member reads the same kit with its tokens, never the admin's extras
    const m = await member.call('GET', '/api/brand')
    expect(m.kit.primary).toBe('#c8102e')
    expect(m.saved).toBe(false)
    expect(Object.keys(m).sort()).toEqual(['kit', 'saved', 'tokens'])
  })

  test('validation: colour format, the font allow-list, the theme, the footer, unknown fields', async () => {
    for (const bad of [
      { primary: '#1F6FEB' }, { primary: 'blue' }, { primary: '#1f6' }, { secondary: 'rgb(0,0,0)' },
      { font: 'comic-sans' }, { theme: 'neon' }, { footer: 'x'.repeat(81) }, { footer: 'a\nb' }, { name: 'n'.repeat(61) }, { name: 'a\nb' }, { name: 'tab\there' },
      { logo: 'https://evil.example/logo.png' }, { extra: 1 },
    ]) {
      const r = await put(owner, input(bad))
      expect(r.status, JSON.stringify(bad)).toBe(400)
      expect(r.body.error.code).toBe('validation')
    }
    // "upload" with no uploaded logo
    const r = await put(owner, input({ logo: 'upload' }))
    expect(r.status).toBe(400)
    expect(r.body.error.params?.reason).toBe('no_upload')
  })

  test('members cannot write or read the admin view; owner and admins can', async () => {
    expect((await put(member, input())).status).toBe(403)
    expect((await member.try('GET', '/api/admin/brand')).status).toBe(403)
    expect((await member.try('DELETE', '/api/admin/brand/logo')).status).toBe(403)
    const raw = await h.fetch('/api/admin/brand/logo?type=image%2Fpng', { method: 'PUT', headers: { 'x-mycel-csrf': '1', 'content-type': 'application/octet-stream', cookie: member.cookie! }, body: makePng(64, 64) })
    expect(raw.status).toBe(403)
    expect((await admin.try('GET', '/api/admin/brand')).status).toBe(200)
  })

  test('a save bumps the version, is audited and answers with warnings; a stale version is 409', async () => {
    const first = await owner.call('PUT', '/api/admin/brand', input({ primary: '#ffd400', theme: 'paper', font: 'malgun-gothic' }))
    expect(first.saved).toBe(true)
    expect(first.kit.version).toBe(1)
    // two yellows (#ffd400, #f2b705) also read as one colour
    expect(first.warnings.map((w: { code: string }) => w.code)).toEqual(['primary_contrast', 'secondary_contrast', 'secondary_close', 'font_not_embedded'])
    // another admin who opened the form before the save
    const stale = await put(admin, input())
    expect(stale.status).toBe(409)
    expect(stale.body.error.params.reason).toBe('stale')
    const second = await admin.call('PUT', '/api/admin/brand', input({ version: 1, primary: '#0b3d91' }))
    expect(second.kit.version).toBe(2)
    expect(second.prefill).toBeNull()
    const audit = (await owner.call('GET', '/api/admin/audit?source=admin&limit=50')).items.filter((e: { action: string }) => e.action === 'brand.update')
    expect(audit.length).toBe(2)
    expect(audit[0].detail).toMatchObject({ version: 2, primary: '#0b3d91' })
    // members draw with the saved kit now
    expect((await member.call('GET', '/api/brand')).tokens.look).toBe('brand')
  })

  const upload = (c: Client, png: Uint8Array<ArrayBuffer>) => h.fetch('/api/admin/brand/logo?type=image%2Fpng', { method: 'PUT', headers: { 'x-mycel-csrf': '1', 'content-type': 'application/octet-stream', cookie: c.cookie! }, body: png })
  const memberLogo = async () => { const r = await member.raw('GET', '/api/brand/logo'); return r.status === 200 ? imageInfo(new Uint8Array(await r.arrayBuffer())) : r.status }
  const logoAudits = async () => (await owner.call('GET', '/api/admin/audit?source=admin&limit=100')).items.filter((e: { action: string }) => e.action === 'brand.logo')

  test('the logo: an upload waits for Save; Save makes it the logo; members fetch it with image-only headers', async () => {
    const up = await upload(admin, makePng(96, 48))
    expect(up.status).toBe(200)
    const info = await up.json() as { version: string; width: number }
    expect(info.width).toBe(96)
    // nothing changed for members, and the admin's view shows it as pending
    expect(await memberLogo()).toBe(404)
    expect((await owner.call('GET', '/api/admin/brand')).logos).toMatchObject({ upload: null, pending: info.version })
    expect((await owner.raw('GET', `/api/brand/logo?source=pending&v=${info.version}`)).status).toBe(200)
    expect(await logoAudits()).toEqual([])
    const saved = await owner.call('PUT', '/api/admin/brand', input({ version: 2, logo: 'upload' }))
    expect(saved.kit.logoUrl).toBe(`/api/brand/logo?v=${info.version}`)
    expect(saved.logos).toMatchObject({ upload: info.version, pending: null })
    const got = await member.raw('GET', saved.kit.logoUrl)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(got.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(imageInfo(new Uint8Array(await got.arrayBuffer()))).toMatchObject({ width: 96, height: 48 })
    // another site's request is refused; signed out is refused
    expect((await member.raw('GET', saved.kit.logoUrl, undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await h.fetch(saved.kit.logoUrl)).status).toBe(401)
    expect((await logoAudits()).length).toBe(1)
  })

  test("upload, then Cancel: the members' logo stays the saved one", async () => {
    await upload(admin, makePng(200, 50))
    await admin.call('DELETE', '/api/admin/brand/logo')
    expect(await memberLogo()).toMatchObject({ width: 96, height: 48 })
    expect((await owner.call('GET', '/api/admin/brand')).logos.pending).toBeNull()
  })

  test('upload again, then Save: members get the new one', async () => {
    await upload(admin, makePng(200, 50))
    expect(await memberLogo()).toMatchObject({ width: 96 })
    await owner.call('PUT', '/api/admin/brand', input({ version: 3, logo: 'upload' }))
    expect(await memberLogo()).toMatchObject({ width: 200, height: 50 })
  })

  test('remove the upload in the form, then Cancel: the saved logo stays; Save without it removes it', async () => {
    // the form's remove of a saved upload only changes the draft (nothing is sent); Cancel sends DELETE for a pending one
    await admin.call('DELETE', '/api/admin/brand/logo')
    expect(await memberLogo()).toMatchObject({ width: 200 })
    await owner.call('PUT', '/api/admin/brand', input({ version: 4, logo: null }))
    expect(await memberLogo()).toBe(404)
    expect((await owner.call('GET', '/api/admin/brand')).logos.upload).toBeNull()
    expect((await logoAudits()).map((e: { detail: Record<string, unknown> }) => !!e.detail.removed)).toEqual([true, false, false])
  })

  test("only owners and admins may name a logo source (another logo than the kit's, or an unsaved upload)", async () => {
    await upload(admin, makePng(64, 64))
    for (const source of ['team-icon', 'upload', 'pending']) {
      const r = await member.try('GET', `/api/brand/logo?source=${source}`)
      expect({ source, status: r.status }).toEqual({ source, status: 403 })
    }
    expect((await admin.raw('GET', '/api/brand/logo?source=pending')).status).toBe(200)
    await admin.call('DELETE', '/api/admin/brand/logo')
  })
})
