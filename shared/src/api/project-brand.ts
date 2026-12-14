// A brand kit per project (artifacts phase 2, Q6; docs/design/artifacts.md §5; decision
// docs/decisions/20261214-artifacts-project-brand.md). A project may have its own brand kit (an agency's client colours,
// font, footer, logo) with the team kit's fields (shared/src/api/brand.ts); an artifact whose file is in the project's
// folder is drawn and downloaded with it, else with the team's. Its members read it (anyone else: 404, as for a missing
// project); whoever may edit the project (its creator, the owner and admins past their step-up, while they write its
// folder) saves it. Owner: C (server/src/routes/artifact-docs.ts, logic in server/src/artifacts/project-brand.ts).
import { z } from 'zod'
import { BRAND_LOGO_MAX_BYTES } from '../brand-tokens'
import { AdminBrandResponse, BrandKit, BrandKitInput, BrandLogoInfo, BrandLogoQuery, BrandTokensData } from './brand'
import { binary, empty, endpoint, stream } from './endpoint'

/** A project's brand page: its own kit when it has one (`own`), else a kit to start one from (the team's, or its
 * prefill); the team's kit as the outputs draw it now (`team`); the logos it may choose from. `canEdit`: may save. */
export const ProjectBrandResponse = AdminBrandResponse.extend({
  own: z.boolean(),
  canEdit: z.boolean(),
  /** the team kit the project uses when it has none of its own (null: no team kit saved, the templates' own colours) */
  team: z.object({ kit: BrandKit, tokens: BrandTokensData }).nullable(),
})
export type ProjectBrandResponse = z.infer<typeof ProjectBrandResponse>

/** own true: save the project's kit (`version`: the one the page opened, 0 for none yet; a newer one is 409 stale).
 * own false: back to the team kit (the project's kit and its uploaded logo go; `version`: the kit's, 0 when none). */
export const PutProjectBrandBody = z.discriminatedUnion('own', [
  BrandKitInput.extend({ own: z.literal(true), version: z.number().int().nonnegative() }).strict(),
  z.object({ own: z.literal(false), version: z.number().int().nonnegative() }).strict(),
])
export type PutProjectBrandBody = z.infer<typeof PutProjectBrandBody>

export const ProjectBrandLogoQuery = z.object({
  /** team-icon (the team logo), upload (the project's saved one) or pending (an upload not saved yet: whoever may save
   * the kit); omitted: the kit's own */
  source: z.enum(['team-icon', 'upload', 'pending']).optional(),
  v: z.string().max(40).optional(),
})

export const PROJECT_BRAND = {
  getProjectBrand: endpoint({ method: 'GET', path: '/api/projects/:id/brand', auth: 'user', owner: 'C', response: ProjectBrandResponse, summary: `A project's brand kit: its own (own: true), else the team's that its artifacts use. Its members; anyone else (the owner and admins outside it too) 404 as for a missing project. canEdit: its creator, the owner and admins past their step-up, while they write its folder.` }),
  putProjectBrand: endpoint({ method: 'PUT', path: '/api/projects/:id/brand', auth: 'user', owner: 'C', body: PutProjectBrandBody, response: ProjectBrandResponse, summary: `Save a project's own brand kit (own: true, the team kit's fields and limits; with logo \`upload\` a pending upload becomes its logo), or go back to the team kit (own: false: the kit and its logo go). \`version\` is the one the page opened; a newer saved kit answers 409 stale. Whoever may edit the project (403 otherwise; anyone outside it 404). Its artifacts, downloads and thumbnails are drawn with it from then on. Audited (project.brand).` }),
  putProjectBrandLogo: endpoint({ method: 'PUT', path: '/api/projects/:id/brand/logo', auth: 'user', owner: 'C', query: BrandLogoQuery, body: binary(BRAND_LOGO_MAX_BYTES), response: BrandLogoInfo, summary: `Upload a project's brand logo, pending until its kit is saved with logo \`upload\`: the team logo's checks and limits (PNG, JPEG or WebP up to 1 MiB, an SVG up to 512 KiB drawn to a PNG on the server, metadata cut). Whoever may edit the project.` }),
  deleteProjectBrandLogo: endpoint({ method: 'DELETE', path: '/api/projects/:id/brand/logo', auth: 'user', owner: 'C', response: empty, status: 204, summary: `Discard a project's pending (unsaved) logo upload. Whoever may edit the project.` }),
  getProjectBrandLogo: endpoint({ method: 'GET', path: '/api/projects/:id/brand/logo', auth: 'user', owner: 'C', query: ProjectBrandLogoQuery, response: stream(false), summary: `The bytes of a project's brand logo (its own kit's; source pending: the upload not saved yet, for whoever may edit the project). Its members; anyone else 404. A request another site starts is refused.` }),
} as const
