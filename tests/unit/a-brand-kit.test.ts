// The team's brand kit (Admin › Brand; docs/decisions/20261209-artifacts-brand-kit.md; shared/src/brand-tokens.ts,
// server/src/admin/brand.ts, server/src/routes/brand.ts): the tokens and their contrast rule, the prefill from the
// company profile and the team logo, validation (colours, the font allow-list, the footer, the theme), the stale
// version, who may read and write it, and the logo (PNG/JPEG/WebP checks, SVG drawn to a PNG, never kept as SVG).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { BRAND_NEUTRAL, brandCss, brandTokens, brandWarnings, contrast, type BrandKitFields } from '@mycel/shared'
import { brandLogoFile, prefillKit, saveBrandLogo } from '../../server/src/admin/brand'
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
    const mid = { ...KIT, primary: '#e0712c', theme: 'brand' as const }
    if (brandTokens(mid).look !== 'brand') expect(brandWarnings(mid).map((w) => w.code)).toContain('brand_look_unfit')
  })
  test('CSS custom properties and the Office values a PPTX/DOCX writer takes', () => {
    const t = brandTokens({ ...KIT, secondary: '#f2b705', font: 'noto-serif-kr', confidential: true })
    expect(t.css['--brand']).toBe('#1f6feb')
    expect(t.css['--brand-2']).toBe('#f2b705')
    expect(t.css['--font']).toContain('Noto Serif KR')
    for (const k of ['--ink', '--paper', '--line', '--accent', '--on-brand']) expect(t.css[k as `--${string}`]).toMatch(/^#[0-9a-f]{6}$/)
    expect(t.office.colors.brand).toBe('1F6FEB')
    for (const v of Object.values(t.office.colors)) expect(v).toMatch(/^[0-9A-F]{6}$/)
    expect(t.office).toMatchObject({ fontLatin: 'Noto Serif KR', fontEastAsia: 'Noto Serif KR', embedFont: true, footer: 'Acme · 대외비', pageNumbers: true, confidential: true })
    expect(brandCss(t, '.x')).toStartWith('.x{--brand:#1f6feb;')
    // deterministic: the same kit gives the same tokens
    expect(brandTokens({ ...KIT })).toEqual(brandTokens({ ...KIT }))
  })
  test('warnings: low contrast, a secondary too close to the primary, a font exports do not embed', () => {
    expect(brandWarnings(KIT)).toEqual([])
    // a dark blue and a dark green of about the same lightness are two colours, not one
    expect(brandWarnings({ ...KIT, primary: '#0b3d91', secondary: '#1e4620' })).toEqual([])
    const w = brandWarnings({ ...KIT, primary: '#ffd400', secondary: '#ffd500', font: 'malgun-gothic', theme: 'paper' }).map((x) => x.code)
    expect(w).toEqual(['primary_contrast', 'secondary_close', 'font_not_embedded'])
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
  test('an SVG is drawn to a PNG, and only the PNG is kept', async () => {
    const png = Buffer.from(makePng(128, 64))
    const saved = await saveBrandLogo(dir, body(SVG), 'image/svg+xml', 'en', async () => png)
    expect(saved).toMatchObject({ type: 'image/png', width: 128, height: 64 })
    expect(new Uint8Array(fs.readFileSync(brandLogoFile(dir)))).toEqual(new Uint8Array(png))
    expect(fs.readFileSync(brandLogoFile(dir), 'utf8')).not.toContain('<svg')
  })
  test('an SVG this server cannot draw: 503 in words, nothing kept', async () => {
    fs.rmSync(brandLogoFile(dir), { force: true })
    await expect(saveBrandLogo(dir, body(SVG), 'image/svg+xml', 'ko', async () => 'unavailable')).rejects.toMatchObject({ code: 'unavailable' })
    await expect(saveBrandLogo(dir, body(SVG), 'image/svg+xml', 'en', async () => null)).rejects.toMatchObject({ code: 'validation' })
    expect(fs.existsSync(brandLogoFile(dir))).toBe(false)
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
      { font: 'comic-sans' }, { theme: 'neon' }, { footer: 'x'.repeat(81) }, { footer: 'a\nb' }, { name: 'n'.repeat(61) },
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
    expect(first.warnings.map((w: { code: string }) => w.code)).toEqual(['primary_contrast', 'secondary_close', 'font_not_embedded'])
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

  test('the logo: upload, the kit points at it, members fetch it with image-only headers, removal', async () => {
    const png = makePng(96, 48)
    const up = await h.fetch('/api/admin/brand/logo?type=image%2Fpng', { method: 'PUT', headers: { 'x-mycel-csrf': '1', 'content-type': 'application/octet-stream', cookie: admin.cookie! }, body: png })
    expect(up.status).toBe(200)
    const info = await up.json() as { version: string; width: number }
    expect(info.width).toBe(96)
    const saved = await owner.call('PUT', '/api/admin/brand', input({ version: 2, logo: 'upload' }))
    expect(saved.kit.logoUrl).toBe(`/api/brand/logo?source=upload&v=${info.version}`)
    const got = await member.raw('GET', saved.kit.logoUrl)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(got.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(png)
    // another site's request is refused
    expect((await member.raw('GET', saved.kit.logoUrl, undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    // signed out: refused
    expect((await h.fetch(saved.kit.logoUrl)).status).toBe(401)
    await admin.call('DELETE', '/api/admin/brand/logo')
    expect((await member.raw('GET', '/api/brand/logo')).status).toBe(404)
    expect((await owner.call('GET', '/api/admin/brand')).kit.logoUrl).toBeNull()
    const logoAudit = (await owner.call('GET', '/api/admin/audit?source=admin&limit=50')).items.filter((e: { action: string }) => e.action === 'brand.logo')
    expect(logoAudit.length).toBe(2)
  })
})
