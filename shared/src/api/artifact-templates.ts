// Team templates (artifacts phase 2, "템플릿으로 저장"; docs/design/artifacts.md §3.3; decision
// docs/decisions/20261214-artifacts-team-templates.md). An artifact someone may edit becomes a template of the team: the
// layouts it used, drawn by its built-in base template, with its content as the sample the AI replaces. A member's save
// is a draft until the owner or an admin publishes it in Admin › Brand › Templates; theirs is published at once.
// Owner: C (server/src/routes/artifact-docs.ts, logic in server/src/artifacts/team-templates.ts).
import { z } from 'zod'
import { IsoTime } from './common'
import { ArtifactDocPages } from './artifact-docs'
import { empty, endpoint } from './endpoint'

/** a team template's name and description, at most this many characters */
export const TEAM_TEMPLATE_NAME_MAX = 60
export const TEAM_TEMPLATE_DESC_MAX = 200
/** the id of a team template in the catalogue, the picker and an artifact's file: `team:<uuid>` */
export const TEAM_TEMPLATE_PREFIX = 'team:'
export const isTeamTemplateId = (id: string) => id.startsWith(TEAM_TEMPLATE_PREFIX)

const Kind = z.enum(['slides', 'document', 'dashboard'])
const Name = z.string().trim().min(1).max(TEAM_TEMPLATE_NAME_MAX).refine((s) => !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s), 'no control or text-direction characters')
const Desc = z.string().trim().max(TEAM_TEMPLATE_DESC_MAX).refine((s) => !/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s), 'no control or text-direction characters')

/** What every signed-in member (never a guest) sees of a published template. */
export const TeamTemplate = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  kind: Kind,
  /** the built-in template it is drawn by: its id and its name in the caller's language (null: not on this server) */
  base: z.object({ id: z.string(), name: z.string().nullable() }),
  version: z.number().int().min(1),
  /** the layouts (slides, dashboards) or block types (documents) it keeps, in the order the sample used them */
  layouts: z.array(z.string()),
})
export type TeamTemplate = z.infer<typeof TeamTemplate>

/** Admin › Brand › Templates: every template that is not deleted, drafts included. */
export const AdminTeamTemplate = TeamTemplate.extend({
  status: z.enum(['draft', 'published']),
  hidden: z.boolean(),
  /** who saved it first (null: a person no longer on the team) */
  createdBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** pictures the sample keeps as placeholders (not readable by the whole team when it was saved), newest version */
  placeholders: z.number().int().min(0),
  createdAt: IsoTime,
  updatedAt: IsoTime,
  publishedAt: IsoTime.nullable(),
})
export type AdminTeamTemplate = z.infer<typeof AdminTeamTemplate>

export const SaveTeamTemplateBody = z.object({
  name: Name,
  description: Desc.optional(),
  /** owners and admins: a new version of this published template (the same base template; never a draft) instead of a new one */
  replace: z.string().max(80).optional(),
}).strict()
export type SaveTeamTemplateBody = z.infer<typeof SaveTeamTemplateBody>
export const SaveTeamTemplateResponse = z.object({
  template: z.object({ id: z.string(), status: z.enum(['draft', 'published']), version: z.number().int().min(1), placeholders: z.number().int().min(0) }),
})
export type SaveTeamTemplateResponse = z.infer<typeof SaveTeamTemplateResponse>

export const PatchTeamTemplateBody = z.object({ name: Name.optional(), description: Desc.optional(), hidden: z.boolean().optional() }).strict()
  .refine((b) => b.name !== undefined || b.description !== undefined || b.hidden !== undefined, 'nothing to change')

/** Admin › Brand › Templates' preview before Publish: the newest version's sample drawn by its base template (static
 * HTML pages for the sandbox frame, as the viewer's), and the artifact it was saved from when the admin can open it. */
export const AdminTeamTemplatePreview = ArtifactDocPages.extend({
  /** the source artifact's link id (/a/<id>), only when the caller can open it themselves; else null */
  sourceDocId: z.string().nullable(),
})
export type AdminTeamTemplatePreview = z.infer<typeof AdminTeamTemplatePreview>

export const ARTIFACT_TEMPLATES = {
  saveArtifactDocTemplate: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/template', auth: 'user', owner: 'C', body: SaveTeamTemplateBody, response: SaveTeamTemplateResponse, summary: 'Save an artifact as a team template (the viewer\'s Save as template): the layouts it uses, drawn by its built-in template, and its content as the sample (never its title, path, chat, request words or speaker notes; a document\'s title, date, author, number, facts values, signers, owners, dates and dues, a slide\'s meta, contact, source and week lines, a dashboard\'s filters, and the cells of a table\'s name or owner columns become stand-ins or blanks; a picture stays only when every team member can read it, otherwise a placeholder without its alt text). Needs edit on the artifact (403 read_only, 403 guest; 404 as for a missing one); 409 artifact_confidential, page (a free-form page), outside, no_template, too_many. A member\'s save is a draft until the owner or an admin publishes it; an owner\'s or admin\'s is published, or with `replace` a new version of that published template (a draft: 409 draft; existing artifacts keep theirs). 20 a minute per person. The same Fetch Metadata rule as the artifact. Audited (artifact.template.save).' }),
  listTeamTemplates: endpoint({ method: 'GET', path: '/api/artifact-templates', auth: 'user', owner: 'C', response: z.object({ items: z.array(TeamTemplate) }), summary: 'The team\'s published, shown templates (drafts, hidden and deleted ones never). Every signed-in member; guests are refused.' }),
  listAdminTeamTemplates: endpoint({ method: 'GET', path: '/api/admin/artifact-templates', auth: 'admin', owner: 'C', response: z.object({ items: z.array(AdminTeamTemplate) }), summary: 'Admin › Brand › Templates: every team template that is not deleted, drafts first, with who saved it and how many sample pictures are placeholders. Owners and admins.' }),
  patchAdminTeamTemplate: endpoint({ method: 'PATCH', path: '/api/admin/artifact-templates/:id', auth: 'admin', owner: 'C', body: PatchTeamTemplateBody, response: AdminTeamTemplate, summary: 'Rename a team template, change its description, or hide or show it (a hidden one leaves the AI\'s list and the picker; artifacts made from it are unchanged). No new version. 404 for an unknown or deleted one. Audited (artifact.template.update).' }),
  publishAdminTeamTemplate: endpoint({ method: 'POST', path: '/api/admin/artifact-templates/:id/publish', auth: 'admin', owner: 'C', body: z.object({}).strict(), response: AdminTeamTemplate, summary: 'Publish a member\'s draft: from now on every member\'s AI and template picker offer it. 409 already_published. Audited (artifact.template.publish).' }),
  previewAdminTeamTemplate: endpoint({ method: 'GET', path: '/api/admin/artifact-templates/:id/preview', auth: 'admin', owner: 'C', response: AdminTeamTemplatePreview, summary: 'Preview a team template before publishing it: its newest sample drawn by its built-in template as static pages (pictures some member can no longer read drawn as placeholders), and the link id of the artifact it was saved from when the caller can open that artifact. 404 for an unknown or deleted one.' }),
  deleteAdminTeamTemplate: endpoint({ method: 'DELETE', path: '/api/admin/artifact-templates/:id', auth: 'admin', owner: 'C', response: empty, status: 204, summary: 'Delete a team template: it leaves every list and can no longer be used; artifacts made from it still open, draw and change with their version. Audited (artifact.template.delete).' }),
} as const
