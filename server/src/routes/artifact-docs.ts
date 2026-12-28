// Route module "artifact-docs" — owner: component C (docs/WORKPLAN.md).
// Implements: ARTIFACT_DOCS (the full-screen viewer /a/<id> of an artifact made from a template: its meta, versions,
// pages, its downloads and a person's restore; the chat's answer cards; a person's copy and the link page's access
// request; the request box's AI edits), ARTIFACT_TEMPLATES (team templates: "템플릿으로 저장" from the viewer, the
// members' list, and Admin › Brand › Templates for owners and admins) and PROJECT_BRAND (a project's own brand kit,
// routes/project-brand.ts). Contracts: shared/src/api/artifact-docs.ts,
// shared/src/api/artifact-templates.ts. Logic:
// server/src/artifacts/http.ts, which opens every artifact with the caller's own read check (artifacts/store.ts
// openDoc). A request another site starts is refused (Fetch Metadata: only this app's own fetch; a client that sends
// no such header is not a page), like /api/files/thumb.
import { API } from '@mycel/shared/api'
import { saveArtifactDocTemplate, previewTeamTemplate, artifactDocEdits, artifactDocExportFile, artifactDocMeta, artifactDocPages, startArtifactDocEdit, artifactDocVersions, chatArtifactDocs, copyArtifactDocByPerson, requestArtifactDocAccess, restoreArtifactDocByPerson, artifactDocText, holdArtifactDocText, releaseArtifactDocText, saveArtifactDocText } from '../artifacts/http'
import { pruneArtifactExports } from '../artifacts/export'
import { getChatRuntime } from '../chat/runtime'
import { resumeEdits } from '../artifacts/edit-session'
import { chatFor } from '../chat/shared'
import { HttpError } from '../http/errors'
import { canManage } from '../auth/mfa'
import { deleteTeamTemplate, listAdminTeamTemplates, listTeamTemplates, patchTeamTemplate, publishTeamTemplate } from '../artifacts/team-templates'
import { streamFile } from '../team-files/download'
import type { RouteModule } from './module'
import { registerProjectBrandRoutes } from './project-brand'
import { registerSheetReseal } from '../artifacts/sheet-reseal'

const sameSite = (site: string | undefined) => {
  if (site !== undefined && site !== 'same-origin') throw new HttpError('forbidden', undefined, { params: { reason: 'cross_site' } })
}

export const artifactDocsRoutes: RouteModule = {
  name: 'artifact-docs',
  owner: 'C',
  register(kit, ctx) {
    // a sheet dashboard's file and history sealed again when its audience may widen (artifacts/sheet-reseal.ts)
    registerSheetReseal(ctx)
    // AI edits the last process left running or waiting: settled once the server is up (the chat runtime is installed by
    // then), and watched while any is still active (artifacts/edit-session.ts resumeEdits)
    const boot = setTimeout(() => { try { resumeEdits(ctx) } catch {} }, 0)
    ;(boot as { unref?: () => void }).unref?.()
    kit.handle(API.getArtifactDoc, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocMeta(ctx, auth.user.id, params.id, c.get('locale'), { manager: canManage(auth) }) })
    kit.handle(API.listArtifactDocVersions, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocVersions(ctx, auth.user.id, params.id) })
    kit.handle(API.getArtifactDocPages, ({ c, params, query, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocPages(ctx, auth.user.id, params.id, query.version, c.get('locale'), { refresh: query.refresh === '1' }) })
    // a download (artifacts/export.ts): built from the content on the server and kept per version, an attachment with a
    // cleaned name, never cached by the browser, nothing in it runs with this origin's rights; the request's signal
    // stops a build the browser gave up on. Kept files of artifacts that are gone, or not downloaded for 30 days, are
    // pruned at start and daily.
    const prune = () => { try { pruneArtifactExports(ctx) } catch (e) { ctx.log.debug('artifact export prune failed', { err: e }) } }
    prune()
    setInterval(prune, 24 * 3600_000).unref?.()
    kit.handle(API.exportArtifactDoc, async ({ c, params, query, auth }) => {
      // a HEAD would build the file only to send its headers: refused before anything runs
      if (c.req.method === 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET', 'Cache-Control': 'no-store' } })
      sameSite(c.req.header('sec-fetch-site'))
      const f = await artifactDocExportFile(ctx, auth.user.id, params.id, params.format, query.version, { lang: c.get('locale'), signal: c.req.raw.signal })
      const res = await streamFile({ abs: f.abs, name: f.name, req: c.req.raw, disposition: 'attachment', via: c.get('info')?.via, cache: 'private, no-store' })
      res.headers.set('Content-Security-Policy', "default-src 'none'; sandbox")
      res.headers.set('X-Content-Type-Options', 'nosniff')
      res.headers.set('Cross-Origin-Resource-Policy', 'same-origin')
      return res
    })
    kit.handle(API.restoreArtifactDoc, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return restoreArtifactDocByPerson(ctx, auth.user.id, params.id, body.version) })
    kit.handle(API.copyArtifactDoc, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return copyArtifactDocByPerson(ctx, auth.user.id, params.id, body.version) })
    kit.handle(API.listArtifactDocEdits, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocEdits(ctx, auth.user.id, params.id) })
    kit.handle(API.startArtifactDocEdit, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return startArtifactDocEdit(ctx, auth.user.id, params.id, body.request, c.get('locale')) })
    kit.handle(API.getArtifactDocText, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocText(ctx, auth.user.id, params.id) })
    kit.handle(API.saveArtifactDocText, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return saveArtifactDocText(ctx, auth.user.id, params.id, body.base, body.fields) })
    kit.handle(API.holdArtifactDocText, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return holdArtifactDocText(ctx, auth.user.id, params.id) })
    kit.handle(API.releaseArtifactDocText, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); releaseArtifactDocText(ctx, auth.user.id, params.id) })
    kit.handle(API.requestArtifactDocAccess, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return requestArtifactDocAccess(ctx, auth.user.id, params.id, c.get('locale')) })
    // the chat check first (chat/shared.ts chatFor 'view': a missing or someone else's chat is 404), then each artifact
    // is opened again as the caller
    kit.handle(API.listChatArtifactDocs, ({ c, params, auth }) => {
      sameSite(c.req.header('sec-fetch-site'))
      chatFor(getChatRuntime(ctx), auth.user.id, params.id, 'view', { locale: c.get('locale') })
      return chatArtifactDocs(ctx, auth.user.id, params.id)
    })
    // team templates (artifacts/team-templates.ts; decision docs/decisions/20261214-artifacts-team-templates.md): a save
    // needs edit on the artifact (http.ts saveArtifactDocTemplate); an owner or admin past their step-up publishes, anyone
    // else proposes a draft. Members list the published ones; guests are not on the guest allow-list
    kit.handle(API.saveArtifactDocTemplate, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return saveArtifactDocTemplate(ctx, auth.user.id, params.id, body, canManage(auth)) })
    kit.handle(API.listTeamTemplates, ({ c }) => listTeamTemplates(ctx.db, c.get('locale')))
    kit.handle(API.listAdminTeamTemplates, ({ c }) => listAdminTeamTemplates(ctx.db, c.get('locale')))
    kit.handle(API.patchAdminTeamTemplate, ({ c, params, body, auth }) => patchTeamTemplate(ctx, auth.user.id, params.id, body, c.get('locale')))
    kit.handle(API.publishAdminTeamTemplate, ({ c, params, auth }) => publishTeamTemplate(ctx, auth.user.id, params.id, c.get('locale')))
    kit.handle(API.previewAdminTeamTemplate, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return previewTeamTemplate(ctx, auth.user.id, params.id, c.get('locale')) })
    kit.handle(API.deleteAdminTeamTemplate, ({ params, auth }) => { deleteTeamTemplate(ctx, auth.user.id, params.id) })
    // a project's own brand kit (routes/project-brand.ts; decision docs/decisions/20261214-artifacts-project-brand.md)
    registerProjectBrandRoutes(kit, ctx)
  },
}
