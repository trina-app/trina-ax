// Route module "artifact-docs" — owner: component C (docs/WORKPLAN.md).
// Implements: ARTIFACT_DOCS (the full-screen viewer /a/<id> of an artifact made from a template: its meta, versions,
// pages and a person's restore; the chat's answer cards; a person's copy and the link page's access request; the request
// box's AI edits). Contract: shared/src/api/artifact-docs.ts. Logic:
// server/src/artifacts/http.ts, which opens every artifact with the caller's own read check (artifacts/store.ts
// openDoc). A request another site starts is refused (Fetch Metadata: only this app's own fetch; a client that sends
// no such header is not a page), like /api/files/thumb.
import { API } from '@mycel/shared/api'
import { artifactDocEdits, artifactDocMeta, artifactDocPages, startArtifactDocEdit, artifactDocVersions, chatArtifactDocs, copyArtifactDocByPerson, requestArtifactDocAccess, restoreArtifactDocByPerson } from '../artifacts/http'
import { getChatRuntime } from '../chat/runtime'
import { resumeEdits } from '../artifacts/edit-session'
import { chatFor } from '../chat/shared'
import { HttpError } from '../http/errors'
import type { RouteModule } from './module'

const sameSite = (site: string | undefined) => {
  if (site !== undefined && site !== 'same-origin') throw new HttpError('forbidden', undefined, { params: { reason: 'cross_site' } })
}

export const artifactDocsRoutes: RouteModule = {
  name: 'artifact-docs',
  owner: 'C',
  register(kit, ctx) {
    // AI edits the last process left running or waiting: settled once the server is up (the chat runtime is installed by
    // then), and watched while any is still active (artifacts/edit-session.ts resumeEdits)
    const boot = setTimeout(() => { try { resumeEdits(ctx) } catch {} }, 0)
    ;(boot as { unref?: () => void }).unref?.()
    kit.handle(API.getArtifactDoc, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocMeta(ctx, auth.user.id, params.id, c.get('locale')) })
    kit.handle(API.listArtifactDocVersions, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocVersions(ctx, auth.user.id, params.id) })
    kit.handle(API.getArtifactDocPages, ({ c, params, query, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocPages(ctx, auth.user.id, params.id, query.version, c.get('locale')) })
    kit.handle(API.restoreArtifactDoc, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return restoreArtifactDocByPerson(ctx, auth.user.id, params.id, body.version) })
    kit.handle(API.copyArtifactDoc, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return copyArtifactDocByPerson(ctx, auth.user.id, params.id, body.version) })
    kit.handle(API.listArtifactDocEdits, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return artifactDocEdits(ctx, auth.user.id, params.id) })
    kit.handle(API.startArtifactDocEdit, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return startArtifactDocEdit(ctx, auth.user.id, params.id, body.request, c.get('locale')) })
    kit.handle(API.requestArtifactDocAccess, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return requestArtifactDocAccess(ctx, auth.user.id, params.id, c.get('locale')) })
    // the chat check first (chat/shared.ts chatFor 'view': a missing or someone else's chat is 404), then each artifact
    // is opened again as the caller
    kit.handle(API.listChatArtifactDocs, ({ c, params, auth }) => {
      sameSite(c.req.header('sec-fetch-site'))
      chatFor(getChatRuntime(ctx), auth.user.id, params.id, 'view', { locale: c.get('locale') })
      return chatArtifactDocs(ctx, auth.user.id, params.id)
    })
  },
}
