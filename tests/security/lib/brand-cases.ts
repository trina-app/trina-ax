// The team's brand kit (Admin › Brand; docs/decisions/20261209-artifacts-brand-kit.md; server/src/routes/brand.ts).
// Reading and saving it, and setting or removing its logo, is for owners and admins; every signed-in member reads the
// saved kit and its tokens and the logo (they draw slides and documents with it), never the admin's warnings or the
// upload state. Validation (colours, fonts, the footer, the logo's checks, the stale version) is
// tests/unit/a-brand-kit.test.ts.
import { CSRF_HEADER } from '@mycel/shared/api'
import { makePng } from '../../lib/images'
import type { Spec } from './cases'

const LOGO = makePng(64, 64)
const KIT = { name: 'Acme', logo: null, primary: '#1f6feb', secondary: null, font: 'pretendard', footer: 'Acme', pageNumbers: true, confidential: false, theme: 'auto' }

export const BRAND_SPECS: Record<string, Spec> = {
  adminBrand: { build: c => c.get('/api/admin/brand'), scope: 'byLevel' },
  // the version the caller's own read gives (0: none saved yet; a member's read is refused, so it sends 0 and is refused)
  putAdminBrand: {
    build: async c => {
      const cur = await c.get('/api/admin/brand')
      return c.put('/api/admin/brand', { ...KIT, version: cur.status === 200 ? cur.json.kit.version : 0 })
    },
    scope: 'byLevel',
    check: async (r) => {
      if (r.status !== 200) return
      if (r.json.kit?.primary !== '#1f6feb' || !r.json.tokens?.css?.['--brand']) throw new Error(`the saved kit is not what was sent: ${JSON.stringify(r.json).slice(0, 200)}`)
    },
  },
  // an upload is pending until Save: it never reaches members on its own
  putAdminBrandLogo: {
    build: c => c.req('PUT', '/api/admin/brand/logo?type=image%2Fpng', undefined, { raw: LOGO, headers: { 'content-type': 'application/octet-stream', [CSRF_HEADER]: '1' } }),
    scope: 'byLevel',
  },
  deleteAdminBrandLogo: { build: c => c.del('/api/admin/brand/logo'), scope: 'byLevel' },
  // every signed-in member: the kit and its tokens only, never what Admin › Brand alone shows
  brand: {
    build: c => c.get('/api/brand'),
    scope: 'shared',
    check: async (r) => {
      if (r.status !== 200) return
      if ('warnings' in r.json || 'logos' in r.json || 'profileColors' in r.json) throw new Error('a member reads what only Admin › Brand shows')
    },
  },
  // the kit's own logo's bytes, or 404 when the kit has none (naming a `source` is for owners and admins only:
  // tests/unit/a-brand-kit.test.ts)
  brandLogo: {
    build: c => c.get('/api/brand/logo'),
    scope: 'shared',
    allowNotFound: true,
    check: async (r) => {
      if (r.status === 200 && (r.headers.get('x-content-type-options') !== 'nosniff' || !r.headers.get('content-type')?.startsWith('image/'))) throw new Error('the logo is served without its image-only headers')
    },
  },
}
