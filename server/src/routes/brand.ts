// The team's brand kit (contract: shared/src/api/brand.ts), registered by the admin route module (owner A). Owners and
// admins read and save it at /api/admin/brand and upload its logo; every signed-in member reads the kit and its tokens
// (/api/brand) and the logo's bytes (/api/brand/logo), which is what slides, documents and dashboards are drawn with.
import { API } from '@mycel/shared/api'
import type { AppContext } from '../context'
import type { RouteKit } from '../http/route'
import { fail } from '../http/errors'
import { audit } from '../admin/audit'
import { getTeamSettings } from '../admin/settings'
import { readTeamIcon } from '../admin/team-icon'
import { readCompanyProfile } from '../onboarding/profile'
import { htmlPdfUnavailable } from '../files/html-pdf'
import { rasteriseSvg } from '../onboarding/svg-raster'
import { ICON_CSP } from './web-static'
import {
  adminBrandResponse, BRAND_CHANGED, brandLogoInfo, brandResponse, brandState, noUploadedLogo, readBrandLogo, removeBrandLogo,
  saveBrandKit, saveBrandLogo, staleBrand, type PrefillSources, type SvgDrawer,
} from '../admin/brand'

/** What the prefill reads, as the caller may read it (the company profile follows the skills/ folder's rules). */
function sourcesFor(ctx: AppContext, userId: string): PrefillSources {
  let profile: ReturnType<typeof readCompanyProfile> = null
  try { profile = readCompanyProfile(ctx.files, ctx.files.principal(userId)) } catch { profile = null }
  return {
    profileColors: profile?.colors ?? [],
    companyName: profile?.name?.trim() ?? '',
    teamName: getTeamSettings(ctx.db).teamName,
    teamIcon: !!readTeamIcon(ctx.config.dataDir),
  }
}

/** The converters' browser draws an SVG logo (onboarding/svg-raster.ts); 'unavailable' without one. */
const drawSvg: SvgDrawer = async (svg) => (htmlPdfUnavailable() ? 'unavailable' : rasteriseSvg(svg))

export function registerBrandRoutes(kit: RouteKit, ctx: AppContext, o: { drawSvg?: SvgDrawer } = {}): void {
  const dataDir = ctx.config.dataDir
  const admin = (userId: string) => {
    const s = sourcesFor(ctx, userId)
    return adminBrandResponse(brandState(ctx.db, () => s), dataDir, s)
  }

  kit.handle(API.adminBrand, ({ auth }) => admin(auth.user.id))

  kit.handle(API.putAdminBrand, ({ c, body, auth }) => {
    const { version, ...input } = body
    // "upload" names a logo that must be there; the team logo may be set later (the kit then draws none until it is)
    if (input.logo === 'upload' && !readBrandLogo(dataDir)) noUploadedLogo(c.get('locale'))
    const r = saveBrandKit(ctx.db, input, version, auth.user.id)
    if (r === 'stale') return staleBrand(c.get('locale'))
    if (Object.keys(r.changed).length || version === 0) {
      audit(ctx.db, { actor: auth.user.id, action: 'brand.update', target: null, detail: { version: r.version, ...r.changed } })
      ctx.services.realtime.publishEach(() => BRAND_CHANGED)
    }
    return admin(auth.user.id)
  })

  kit.handle(API.putAdminBrandLogo, async ({ c, query, body, auth }) => {
    const before = readBrandLogo(dataDir)?.version ?? null
    const logo = await saveBrandLogo(dataDir, body, query.type, c.get('locale'), o.drawSvg ?? drawSvg)
    const info = brandLogoInfo(logo)
    audit(ctx.db, { actor: auth.user.id, action: 'brand.logo', target: null, detail: { ...info, before, svg: query.type.startsWith('image/svg') } })
    ctx.services.realtime.publishEach(() => BRAND_CHANGED)
    return info
  })

  kit.handle(API.deleteAdminBrandLogo, ({ auth }) => {
    const before = readBrandLogo(dataDir)?.version ?? null
    if (!removeBrandLogo(dataDir)) return
    audit(ctx.db, { actor: auth.user.id, action: 'brand.logo', target: null, detail: { removed: true, before } })
    ctx.services.realtime.publishEach(() => BRAND_CHANGED)
  })

  kit.handle(API.brand, ({ auth }) => brandResponse(brandState(ctx.db, () => sourcesFor(ctx, auth.user.id)), dataDir))

  kit.handle(API.brandLogo, ({ c, query, auth }) => {
    // the logo is for this app's own pages: a request another site starts is refused (like /api/files/thumb)
    const site = c.req.header('sec-fetch-site')
    if (site !== undefined && site !== 'same-origin') fail('forbidden', undefined, { params: { reason: 'cross_site' } })
    const source = query.source ?? brandState(ctx.db, () => sourcesFor(ctx, auth.user.id)).fields.logo
    const logo = source === 'team-icon' ? readTeamIcon(dataDir) : source === 'upload' ? readBrandLogo(dataDir) : null
    if (!logo) return fail('not_found')
    const current = query.v === logo.version
    return new Response(logo.bytes, {
      headers: {
        'content-type': logo.type,
        'content-security-policy': ICON_CSP,
        'x-content-type-options': 'nosniff',
        'cache-control': current ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      },
    })
  })
}
