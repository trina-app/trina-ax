// Route module "artifact-comments" — owner: component C (docs/WORKPLAN.md).
// Implements: ARTIFACT_COMMENTS (comments on an artifact in its viewer /a/<id>: list, post, resolve or reopen, delete,
// apply with the AI, and who a comment may mention). Contract: shared/src/api/artifact-comments.ts. Logic:
// server/src/artifacts/comments.ts, which opens the artifact with the caller's own read check first (artifacts/http.ts
// open: the 404 of a missing artifact for anyone else). A request another site starts is refused (Fetch Metadata: only
// this app's own fetch; a client that sends no such header is not a page), as the viewer's other routes are.
import { API } from '@mycel/shared/api'
import { applyComment, commentPeople, deleteComment, listComments, postComment, resolveComment } from '../artifacts/comments'
import { HttpError } from '../http/errors'
import type { RouteModule } from './module'

const sameSite = (site: string | undefined) => {
  if (site !== undefined && site !== 'same-origin') throw new HttpError('forbidden', undefined, { params: { reason: 'cross_site' } })
}

export const artifactCommentsRoutes: RouteModule = {
  name: 'artifact-comments',
  owner: 'C',
  register(kit, ctx) {
    kit.handle(API.listArtifactDocComments, ({ c, params, query, auth }) => { sameSite(c.req.header('sec-fetch-site')); return listComments(ctx, auth.user.id, params.id, query.version) })
    kit.handle(API.postArtifactDocComment, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return postComment(ctx, auth.user.id, params.id, body) })
    kit.handle(API.resolveArtifactDocComment, ({ c, params, body, auth }) => { sameSite(c.req.header('sec-fetch-site')); return resolveComment(ctx, auth.user.id, params.id, params.commentId, body.resolved) })
    kit.handle(API.deleteArtifactDocComment, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return deleteComment(ctx, auth.user.id, params.id, params.commentId) })
    kit.handle(API.applyArtifactDocComment, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return applyComment(ctx, auth.user.id, params.id, params.commentId, c.get('locale')) })
    kit.handle(API.listArtifactDocCommentPeople, ({ c, params, auth }) => { sameSite(c.req.header('sec-fetch-site')); return commentPeople(ctx, auth.user.id, params.id) })
  },
}
