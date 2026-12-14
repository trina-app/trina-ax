// Admin › Brand (pages/admin/Brand.tsx, components/brand/BrandPreview.tsx; docs/decisions/20261209-artifacts-brand-kit.md):
// the prefill note before the first save, the grouped cards, the contrast line and the warnings from the shared rules,
// the font allow-list and the themes, and a preview drawn with the kit's tokens (the CSS properties the outputs use).
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { brandTokens, brandWarnings, type BrandKitFields } from '@mycel/shared'
import type { AdminBrandResponse } from '@mycel/shared/api'
import { BrandForm } from '../../src/components/brand/BrandForm'
import { BrandPreview } from '../../src/components/brand/BrandPreview'

const noop = () => {}
const KIT: BrandKitFields = { name: 'Acme', logo: 'team-icon', primary: '#1f6feb', secondary: null, font: 'pretendard', footer: 'Acme', pageNumbers: true, confidential: false, theme: 'auto' }
const data = (over: Partial<BrandKitFields> = {}, saved = false): AdminBrandResponse => {
  const k = { ...KIT, ...over }
  return {
    kit: { ...k, version: saved ? 3 : 0, updatedAt: saved ? '2026-12-09T09:00:00.000Z' : null, logoUrl: '/api/brand/logo?v=0123456789abcdef' },
    saved, prefill: saved ? null : { profileColors: true, teamIcon: true, teamName: true },
    logos: { teamIcon: '0123456789abcdef', upload: null, pending: null }, profileColors: ['#1f6feb', '#f2b705'],
    warnings: brandWarnings(k), tokens: brandTokens(k),
  }
}
const html = (d: AdminBrandResponse) => renderToStaticMarkup(<BrandForm data={d} onSaved={noop} reload={async () => {}} />)
/** Is the button with this test id disabled (the attribute, not a `disabled:` class)? */
const off = (h: string, id: string) => / disabled=""/.test(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`).exec(h)?.[0] ?? '')
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')

describe('Admin › Brand', () => {
  test('before the first save: the prefill note, "not saved yet", the four cards, the profile colours, Save on', () => {
    const h = html(data())
    expect(h).toContain('data-testid="brand-prefilled"')
    expect(text(h)).toContain('Filled in from the company profile and the team logo. Check it and save.')
    expect(text(h)).toContain('Not saved yet')
    for (const card of ['identity', 'colors', 'type', 'footer']) expect(h).toContain(`data-testid="brand-card-${card}"`)
    expect(h).toContain('data-testid="brand-profile-colors"')
    expect(off(h, 'brand-save')).toBe(false)
  })
  test('saved and unchanged: no prefill note, Save off until something changes', () => {
    const h = html(data({}, true))
    expect(h).not.toContain('data-testid="brand-prefilled"')
    expect(off(h, 'brand-save')).toBe(true)
  })
  test('a light colour: the contrast line warns and names the colour text uses instead', () => {
    const h = html(data({ primary: '#ffd400', theme: 'paper' }))
    expect(h).toContain('data-testid="brand-warn-primary"')
    const used = brandTokens({ ...KIT, primary: '#ffd400', theme: 'paper' }).colors.accent
    expect(text(h)).toContain(`Text uses ${used} instead.`)
    expect(html(data())).not.toContain('data-testid="brand-warn-primary"')
  })
  test('the fonts are the allow-list, Malgun Gothic warns that it is not embedded; the four themes; auto says which', () => {
    const h = html(data({ font: 'malgun-gothic' }))
    for (const f of ['pretendard', 'noto-serif-kr', 'malgun-gothic']) expect(h).toContain(`value="${f}"`)
    expect(h).toContain('data-testid="brand-warn-font"')
    for (const th of ['auto', 'paper', 'ink', 'brand']) expect(h).toContain(`value="${th}"`)
    expect(text(h)).toContain('Now: Brand colour')
  })
  test('the preview is drawn with the tokens: CSS properties, the footer, page numbers and the confidential mark', () => {
    const k = { ...KIT, footer: 'Acme Corp', confidential: true }
    const t = brandTokens(k)
    const h = renderToStaticMarkup(<BrandPreview tokens={t} kit={k} logoUrl="/api/brand/logo?source=team-icon&v=1" />)
    expect(h).toContain('--brand:#1f6feb')
    expect(h).toContain(`--paper:${t.colors.paper}`)
    expect(h).toContain(`data-look="${t.look}"`)
    expect(h).toContain('aria-hidden="true"')
    expect(text(h)).toContain('Acme Corp')
    expect(text(h)).toContain('Confidential')
    expect(h).toContain('data-testid="brand-preview-logo"')
    const plain = renderToStaticMarkup(<BrandPreview tokens={brandTokens({ ...KIT, pageNumbers: false })} kit={{ ...KIT, pageNumbers: false }} logoUrl={null} />)
    expect(plain).not.toContain('Confidential')
    expect(plain).not.toContain('brand-preview-logo')
  })
})
