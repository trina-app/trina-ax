// Team templates (artifacts phase 2, "템플릿으로 저장"; decision docs/decisions/20261214-artifacts-team-templates.md;
// server/src/routes/artifact-docs.ts, logic server/src/artifacts/team-templates.ts). Saving one needs edit on the
// artifact: alice's own artifact (users/alice, her canary) is hers alone to save (a member's save is a draft); everyone
// else gets the 404 of a missing artifact and never her canary. Every signed-in member lists the published ones (never a
// draft: none of alice's drafts reach anyone); Admin › Brand › Templates (list, rename/hide, publish, delete) is for
// owners and admins. Guests are on no list (auth/guest-endpoints.ts). The draft flow, the sample's scrub and the picture
// rule are tests/unit/artifacts-team-templates.test.ts.
import { resetTeamTemplateSaves } from '../../../server/src/artifacts/http'
import { aliceDoc, withTemplates } from './artifact-docs-cases'
import type { Spec } from './cases'
import { C } from './world'

/** a team template that is not there: the owner and admins pass the role check and meet a 404 */
const NOBODY = encodeURIComponent('team:00000000-0000-4000-8000-000000000000')

export const ARTIFACT_TEMPLATE_SPECS: Record<string, Spec> = {
  // alice may (200 a draft; 409 too_many after her runs fill her drafts; 429 by the per-minute limit); everyone else
  // the 404 of a missing artifact, nothing saved for them
  saveArtifactDocTemplate: {
    build: (c, w) => withTemplates(async () => { resetTeamTemplateSaves(); return c.post(`/api/artifact-docs/${await aliceDoc(w)}/template`, { name: 'Matrix template' }) }),
    scope: 'users-alice',
    check: (r, _w, who) => {
      if (r.text.includes(C.aliceArtifact)) throw new Error(`${who} learned of alice's artifact through Save as template`)
      if (who === 'memberIn') {
        if (![200, 409, 429].includes(r.status)) throw new Error(`alice could not save her artifact as a template: ${r.status} ${r.text}`)
        if (r.status === 200 && r.json?.template?.status !== 'draft') throw new Error(`a member's save was not a draft: ${r.text}`)
        return
      }
      const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : 404
      if (r.status !== status) throw new Error(`${who} Save as template status: ${r.status}`)
    },
  },
  // every signed-in member: published ones only, never a draft or an admin's field
  listTeamTemplates: {
    build: (c) => c.get('/api/artifact-templates'),
    scope: 'shared',
    check: (r) => {
      if (r.status !== 200) return
      if (r.text.includes('Matrix template') || /"status"|"hidden"|"createdBy"|"placeholders"/.test(r.text)) throw new Error('the members\' list shows a draft or what only Admin shows')
    },
  },
  listAdminTeamTemplates: { build: (c) => c.get('/api/admin/artifact-templates'), scope: 'byLevel' },
  patchAdminTeamTemplate: { build: (c) => c.patch(`/api/admin/artifact-templates/${NOBODY}`, { hidden: true }), scope: 'byLevel', allowNotFound: true },
  publishAdminTeamTemplate: { build: (c) => c.post(`/api/admin/artifact-templates/${NOBODY}/publish`, {}), scope: 'byLevel', allowNotFound: true },
  previewAdminTeamTemplate: { build: (c) => c.get(`/api/admin/artifact-templates/${NOBODY}/preview`), scope: 'byLevel', allowNotFound: true },
  deleteAdminTeamTemplate: { build: (c) => c.del(`/api/admin/artifact-templates/${NOBODY}`), scope: 'byLevel', allowNotFound: true },
}
