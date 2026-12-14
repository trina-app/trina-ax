// The team's brand kit (Admin › Brand; docs/decisions/20261209-artifacts-brand-kit.md; server/src/routes/brand.ts).
// Reading and saving it, and setting or removing its logo, is for owners and admins; every signed-in member reads the
// saved kit and its tokens and the logo (they draw slides and documents with it), never the admin's warnings or the
// upload state. Validation (colours, fonts, the footer, the logo's checks, the stale version) is
// tests/unit/a-brand-kit.test.ts.
// A project's own kit (routes/project-brand.ts; decision docs/decisions/20261214-artifacts-project-brand.md) on alice's
// team project "Team plan" (alice made it, erin is in it): its members read it, alice (its creator) saves it and its
// logo, erin is refused (403); anyone outside it, the owner and admins too, gets the 404 of a missing project, so the
// kit never reaches them. tests/unit/c-project-brand.test.ts has the rest.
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
  getProjectBrand: {
    build: (c, w) => c.get(`/api/projects/${w.ids.projTeam}/brand`),
    scope: 'alice-project-members',
    check: async (r, _w, who) => {
      if (r.status < 300) {
        if (typeof r.json?.own !== 'boolean' || !r.json?.tokens) throw new Error(`${who}: no project brand in the answer`)
        if (who === 'other' && (r.json.canEdit !== false || r.json.logos?.pending !== null)) throw new Error('erin, a member who may not edit it, may edit it or sees the pending upload')
      } else if (who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who}: outside the project, not the 404 of a missing one (${r.status})`)
    },
  },
  putProjectBrand: {
    build: async (c, w) => {
      const cur = await c.get(`/api/projects/${w.ids.projTeam}/brand`)
      return c.put(`/api/projects/${w.ids.projTeam}/brand`, { ...KIT, primary: '#7a1fa2', own: true, version: cur.status === 200 ? cur.json.kit.version : 0 })
    },
    scope: 'own-alice',
    check: async (r, w, who) => {
      if (r.status < 300) {
        if (r.json?.own !== true || r.json?.kit?.primary !== '#7a1fa2') throw new Error(`${who}: the saved project kit is not what was sent`)
        return
      }
      if (who === 'owner' || who === 'admin' || who === 'memberOut') { if (r.status !== 404) throw new Error(`${who}: outside the project, not 404 (${r.status})`) }
      const row = w.inst.ctx.db.query('SELECT updated_by FROM project_brand_kits WHERE project_id = ?').get(w.ids.projTeam) as { updated_by: string } | null
      if (row && row.updated_by !== 'alice') throw new Error(`${who}: changed alice's project brand`)
    },
  },
  putProjectBrandLogo: {
    build: (c, w) => c.req('PUT', `/api/projects/${w.ids.projTeam}/brand/logo?type=image%2Fpng`, undefined, { raw: LOGO, headers: { 'content-type': 'application/octet-stream', [CSRF_HEADER]: '1' } }),
    scope: 'own-alice',
  },
  deleteProjectBrandLogo: { build: (c, w) => c.del(`/api/projects/${w.ids.projTeam}/brand/logo`), scope: 'own-alice' },
  // the kit's own logo: alice (its creator) first uploads one and saves the kit with it, so a member meets the bytes
  // (200, an image, its image-only headers) and anyone outside the project the 404 of a missing project
  getProjectBrandLogo: {
    build: async (c, w) => {
      const alice = w.as.memberIn
      const base = `/api/projects/${w.ids.projTeam}/brand`
      const up = await alice.req('PUT', `${base}/logo?type=image%2Fpng`, undefined, { raw: LOGO, headers: { 'content-type': 'application/octet-stream', [CSRF_HEADER]: '1' } })
      if (up.status !== 200) throw new Error(`alice could not upload the project logo (${up.status})`)
      const cur = await alice.get(base)
      const saved = await alice.put(base, { ...KIT, logo: 'upload', own: true, version: cur.status === 200 ? cur.json.kit.version : 0 })
      if (saved.status !== 200 || saved.json?.kit?.logo !== 'upload') throw new Error(`alice could not save the project kit with its logo (${saved.status})`)
      return c.get(`${base}/logo`)
    },
    scope: 'alice-project-members',
    check: async (r, _w, who) => {
      if (who === 'memberIn' || who === 'other') {
        if (r.status !== 200 || !r.headers.get('content-type')?.startsWith('image/') || r.headers.get('x-content-type-options') !== 'nosniff') throw new Error(`${who}: a member of the project does not get its logo as an image (${r.status} ${r.headers.get('content-type')})`)
      } else if (who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who}: outside the project, not the 404 of a missing one (${r.status})`)
    },
  },
}
