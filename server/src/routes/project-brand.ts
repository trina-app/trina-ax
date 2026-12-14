// A project's own brand kit (contract: shared/src/api/project-brand.ts; logic: server/src/artifacts/project-brand.ts;
// decision docs/decisions/20261214-artifacts-project-brand.md), registered by the artifact-docs route module (owner C).
// Who:
//   read   the project's members (canSeeProject: they read its folder, while it is in place). Anyone else, the owner
//          and admins outside it too, gets the 404 a missing project gets: the kit (a client's name, colours, logo)
//          never reaches someone outside the project.
//   save   a member who may edit the project: they write its folder and are its creator, or the owner or an admin past
//          their step-up (canManage). Never a guest. A member who may not: 403.
// The logo is the team logo's upload (admin/brand.ts saveBrandLogo: the same checks and limits, an SVG drawn to a PNG),
// kept in <data>/project-brand/<id>/, pending until Save. A request another site starts is refused.
import { API, type ProjectBrandResponse } from '@mycel/shared/api'
import { brandTokens, brandWarnings, HEX_RE, type BrandKitFields } from '@mycel/shared'
import type { AppContext } from '../context'
import type { RouteKit } from '../http/route'
import type { AuthInfo } from '../services'
import { fail, HttpError } from '../http/errors'
import { audit } from '../admin/audit'
import { canManage } from '../auth/mfa'
import { readTeamIcon } from '../admin/team-icon'
import { BRAND_CHANGED, brandLogoInfo, brandResponse, brandState, discardPendingLogo, noUploadedLogo, saveBrandLogo, staleBrand, type SvgDrawer } from '../admin/brand'
import { canSeeProject, canWrite } from '../chat/projects'
import type { Principal } from '../policy/access'
import { ICON_CSP } from './web-static'
import { drawSvg as serverDrawSvg, sourcesFor } from './brand'
import { dropProjectKit, projectLogoFiles, projectLogos, pruneProjectLogos, readProjectKit, readProjectLogo, saveProjectKit } from '../artifacts/project-brand'

interface ProjectRow { id: string; folder_path: string; created_by: string | null; trashed_with: string | null }

const sameSite = (site: string | undefined) => {
  if (site !== undefined && site !== 'same-origin') throw new HttpError('forbidden', undefined, { params: { reason: 'cross_site' } })
}

/** The project as the caller may reach it: its members only, else the 404 of a missing project. */
function memberOf(ctx: AppContext, auth: AuthInfo, id: string): { p: Principal; r: ProjectRow; editor: boolean } {
  let p: Principal
  try { p = ctx.files.principal(auth.user.id) } catch { throw new HttpError('not_found') }
  const r = ctx.db.query('SELECT id, folder_path, created_by, trashed_with FROM projects WHERE id = ?').get(id) as ProjectRow | null
  if (!r || !canSeeProject(ctx.files, p, r)) throw new HttpError('not_found')
  const editor = p.role !== 'guest' && canWrite(ctx.files, p, r.folder_path) && (r.created_by === p.id || canManage(auth))
  return { p, r, editor }
}

const mustEdit = (editor: boolean) => { if (!editor) fail('forbidden', undefined, { params: { reason: 'project_brand_read_only' } }) }

function view(ctx: AppContext, auth: AuthInfo, r: ProjectRow, editor: boolean): ProjectBrandResponse {
  const dataDir = ctx.config.dataDir
  const s = sourcesFor(ctx, auth.user.id)
  const team = brandState(ctx.db, () => s)
  const own = readProjectKit(ctx, r.id)
  const teamIcon = readTeamIcon(dataDir)?.version ?? null
  const logos = projectLogos(dataDir, r.id, teamIcon, editor)
  // no kit of its own: the form starts from the team's (its uploaded logo is the team's file, not the project's)
  const fields: BrandKitFields = own ? own.fields : { ...team.fields, logo: team.fields.logo === 'upload' ? (teamIcon ? 'team-icon' : null) : team.fields.logo }
  const logoVersion = fields.logo === 'team-icon' ? teamIcon : fields.logo === 'upload' ? logos.upload : null
  return {
    kit: { ...fields, version: own?.version ?? 0, updatedAt: own?.updatedAt ?? null, logoUrl: own && logoVersion ? `/api/projects/${encodeURIComponent(r.id)}/brand/logo?v=${logoVersion}` : null },
    saved: !!own,
    prefill: null,
    logos,
    profileColors: s.profileColors.filter((c) => HEX_RE.test(c)),
    warnings: brandWarnings(fields),
    tokens: brandTokens(fields),
    own: !!own,
    canEdit: editor,
    team: team.saved ? (({ kit, tokens }) => ({ kit, tokens }))(brandResponse(team, dataDir)) : null,
  }
}

export function registerProjectBrandRoutes(kit: RouteKit, ctx: AppContext, o: { drawSvg?: SvgDrawer } = {}): void {
  const dataDir = ctx.config.dataDir
  // logo folders of projects deleted for good (their kit row went with them)
  try { pruneProjectLogos(ctx) } catch (e) { ctx.log.debug('project brand prune failed', { err: e }) }

  kit.handle(API.getProjectBrand, ({ c, params, auth }) => {
    sameSite(c.req.header('sec-fetch-site'))
    const { r, editor } = memberOf(ctx, auth, params.id)
    return view(ctx, auth, r, editor)
  })

  kit.handle(API.putProjectBrand, ({ c, params, body, auth }) => {
    sameSite(c.req.header('sec-fetch-site'))
    const locale = c.get('locale')
    const { r, editor } = memberOf(ctx, auth, params.id)
    mustEdit(editor)
    const files = projectLogoFiles(dataDir, r.id)
    if (!body.own) {
      const d = dropProjectKit(ctx, r.id, body.version)
      if (d === 'stale') return staleBrand(locale)
      discardPendingLogo(dataDir, files)
      if (d) {
        audit(ctx.db, { actor: auth.user.id, action: 'project.brand', target: `project:${r.id}`, detail: { own: false, version: body.version } })
        ctx.services.realtime.publishEach(() => BRAND_CHANGED)
      }
      return view(ctx, auth, r, editor)
    }
    const { own: _own, version, ...input } = body
    if (input.logo === 'upload' && !readProjectLogo(dataDir, r.id, 'pending') && !readProjectLogo(dataDir, r.id, 'live')) noUploadedLogo(locale)
    const saved = saveProjectKit(ctx, r.id, input, version, auth.user.id)
    if (saved === 'stale') return staleBrand(locale)
    if (Object.keys(saved.changed).length || version === 0 || saved.logo.set || saved.logo.removed) {
      audit(ctx.db, { actor: auth.user.id, action: 'project.brand', target: `project:${r.id}`, detail: { own: true, version: saved.version, ...saved.changed, ...(saved.logo.set ? { logoSet: saved.logo.set } : saved.logo.removed ? { logoRemoved: true } : {}) } })
      ctx.services.realtime.publishEach(() => BRAND_CHANGED)
    }
    return view(ctx, auth, r, editor)
  })

  // an upload waits for Save: nothing changes for the project's members until then
  kit.handle(API.putProjectBrandLogo, async ({ c, params, query, body, auth }) => {
    sameSite(c.req.header('sec-fetch-site'))
    const { r, editor } = memberOf(ctx, auth, params.id)
    mustEdit(editor)
    const logo = await saveBrandLogo(dataDir, body, query.type, c.get('locale'), o.drawSvg ?? serverDrawSvg, projectLogoFiles(dataDir, r.id))
    return brandLogoInfo(logo)
  })

  kit.handle(API.deleteProjectBrandLogo, ({ c, params, auth }) => {
    sameSite(c.req.header('sec-fetch-site'))
    const { r, editor } = memberOf(ctx, auth, params.id)
    mustEdit(editor)
    discardPendingLogo(dataDir, projectLogoFiles(dataDir, r.id))
  })

  kit.handle(API.getProjectBrandLogo, ({ c, params, query, auth }) => {
    sameSite(c.req.header('sec-fetch-site'))
    const { r, editor } = memberOf(ctx, auth, params.id)
    if (query.source === 'pending') mustEdit(editor)
    const source = query.source ?? (readProjectKit(ctx, r.id)?.fields.logo === 'upload' ? 'upload' : readProjectKit(ctx, r.id)?.fields.logo === 'team-icon' ? 'team-icon' : null)
    const logo = source === 'team-icon' ? readTeamIcon(dataDir) : source === 'upload' ? readProjectLogo(dataDir, r.id, 'live') : source === 'pending' ? readProjectLogo(dataDir, r.id, 'pending') : null
    if (!logo) return fail('not_found')
    return new Response(logo.bytes, {
      headers: {
        'content-type': logo.type,
        'content-security-policy': ICON_CSP,
        'x-content-type-options': 'nosniff',
        'cache-control': query.v === logo.version ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      },
    })
  })
}
