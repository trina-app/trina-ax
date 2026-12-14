// Comments on artifacts (docs/design/artifacts.md §11 Phase 2; decision docs/decisions/20261214-artifacts-comments.md).
// Owner: C (server/src/routes/artifact-comments.ts, logic in server/src/artifacts/comments.ts). Every route opens the
// artifact as the viewer's routes do (artifacts/store.ts openDoc with its shares): someone who cannot open it gets the
// 404 a missing artifact gets, and a request another site starts (Fetch Metadata) is refused with 403 cross_site.
import { z } from 'zod'
import { IsoTime } from './common'
import { endpoint } from './endpoint'
import { ArtifactDocEdit } from './artifact-docs'

/** at most this many characters a comment */
export const ARTIFACT_COMMENT_MAX = 2000
/** at most this many comments an artifact keeps (409 comments_full) */
export const ARTIFACT_COMMENTS_PER_DOC = 500
/** at most this many open (unresolved) comments one person keeps on one artifact (409 too_many_open) */
export const ARTIFACT_COMMENTS_OPEN_PER_PERSON = 50
/** at most this many people one comment mentions */
export const ARTIFACT_COMMENT_MENTIONS_MAX = 20
/** comments a person may post in a minute (429) */
export const ARTIFACT_COMMENTS_PER_MINUTE = 20

const Person = z.object({ id: z.string(), name: z.string() })

export const ArtifactComment = z.object({
  id: z.string(),
  /** the version it was made on: older than the newest, the viewer says "older version" and opens that one */
  version: z.number().int().min(1),
  /** the slide (or page) from 0; null: the whole artifact */
  page: z.number().int().min(0).nullable(),
  /** a block of that page: its content path in that version (e.g. slides/2/slots/title), and its label (the block's
   * first words, read from that version's content, never its field name); slot null: the whole page; label null with a
   * slot: a block with no words */
  slot: z.string().nullable(),
  slotLabel: z.string().nullable(),
  /** null: a person no longer on the team */
  author: Person.nullable(),
  /** plain text (never Markdown or HTML) */
  body: z.string(),
  /** the people it mentions, by name while their account is there */
  mentions: z.array(Person),
  resolved: z.object({ by: Person.nullable(), at: IsoTime }).nullable(),
  /** the AI edit an editor made from it ("Apply with AI"): its state and the version it saved, as the request box
   * shows them to everyone (never the AI's reply) */
  applied: z.object({ editId: z.string(), status: ArtifactDocEdit.shape.status, version: z.number().int().nullable() }).nullable(),
  mine: z.boolean(),
  /** the caller may resolve or reopen it: its author or an editor */
  canResolve: z.boolean(),
  /** the caller may delete it: its author, an editor or the artifact's creator */
  canDelete: z.boolean(),
  createdAt: IsoTime,
})
export type ArtifactComment = z.infer<typeof ArtifactComment>

/** A block a new comment may anchor to: on page `page`, its content path and label (its first words, never its field
 * name; "" when it has none) */
export const ArtifactCommentBlock = z.object({ page: z.number().int().min(0), slot: z.string(), label: z.string() })
export type ArtifactCommentBlock = z.infer<typeof ArtifactCommentBlock>

export const ArtifactComments = z.object({
  /** oldest first */
  items: z.array(ArtifactComment),
  /** the caller may turn a comment into an AI edit request (edit on the artifact, the request box offered: not a
   * guest, not confidential, not changed outside the app) */
  canApply: z.boolean(),
  /** the blocks of the version asked for (`version`, default the newest) a new comment may anchor to */
  blocks: z.array(ArtifactCommentBlock),
})
export type ArtifactComments = z.infer<typeof ArtifactComments>

/** Someone the comment box may mention: `canRead` false is a person on the team the artifact is not open to; the box
 * shows them, says "share it first" and never sends them (the server refuses: 409 mention_no_access). A guest caller is
 * offered only people who can open it. */
export const ArtifactCommentPerson = z.object({ id: z.string(), name: z.string(), username: z.string(), canRead: z.boolean(), guest: z.boolean() })
export type ArtifactCommentPerson = z.infer<typeof ArtifactCommentPerson>

const COMMENT_SUMMARY = 'Anyone who can open the artifact (view or edit, a guest by the folder rules) may read and post; someone who cannot gets 404 as for a missing one. The same Fetch Metadata rule as the artifact (403 cross_site).'
export const ARTIFACT_COMMENTS = {
  listArtifactDocComments: endpoint({ method: 'GET', path: '/api/artifact-docs/:id/comments', auth: 'user', owner: 'C', query: z.object({ version: z.coerce.number().int().min(1).optional() }), response: ArtifactComments, summary: `The comments on an artifact, oldest first, with who may resolve or delete each and whether the caller may apply one with the AI, and the blocks of one version (default the newest) a new comment may anchor to. ${COMMENT_SUMMARY}` }),
  postArtifactDocComment: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/comments', auth: 'user', owner: 'C', body: z.object({ body: z.string().min(1).max(ARTIFACT_COMMENT_MAX), version: z.number().int().min(1), page: z.number().int().min(0).nullable().optional(), slot: z.string().max(200).nullable().optional(), mentions: z.array(z.string()).max(ARTIFACT_COMMENT_MENTIONS_MAX).optional() }).strict(), response: z.object({ comment: ArtifactComment }), summary: `Comment on an artifact, on a page or one block of it in a version (a page or block that version does not have: 400). Control, direction and zero-width characters are refused (400 bad_chars). Mentions notify each person in Activity only when they can open the artifact; one who cannot refuses the whole comment (409 mention_no_access with their ids; for a guest caller without ids, and for any id it was not offered), so a mention never shares it or names it to them. 409 comments_full past ${ARTIFACT_COMMENTS_PER_DOC}, 409 too_many_open past ${ARTIFACT_COMMENTS_OPEN_PER_PERSON} open comments of one person; ${ARTIFACT_COMMENTS_PER_MINUTE} a minute per person (429). ${COMMENT_SUMMARY}` }),
  resolveArtifactDocComment: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/comments/:commentId/resolve', auth: 'user', owner: 'C', body: z.object({ resolved: z.boolean() }).strict(), response: z.object({ comment: ArtifactComment }), summary: `Resolve or reopen a comment: its author or an editor of the artifact (403 for anyone else who can open it). ${COMMENT_SUMMARY}` }),
  deleteArtifactDocComment: endpoint({ method: 'DELETE', path: '/api/artifact-docs/:id/comments/:commentId', auth: 'user', owner: 'C', response: z.object({ ok: z.literal(true) }), summary: `Delete a comment: its author, an editor or the artifact's creator (audited when not the author; 403 for anyone else who can open it); its mention notices go with it. ${COMMENT_SUMMARY}` }),
  applyArtifactDocComment: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/comments/:commentId/apply', auth: 'user', owner: 'C', body: z.object({}).strict(), response: z.object({ comment: ArtifactComment, edit: ArtifactDocEdit }), summary: `Ask the AI to apply a comment ("Apply with AI"): its words (with its slide and block) become the caller's own request in the request box, through the same edit path (one at a time per artifact, the queue, the limits; the edit runs with the caller's rights only). Needs edit on it: 403 read_only for a viewer, 403 guest; 409 already_applied while an edit made from it waits or runs, 409 already_done once one is done (a failed one may be tried again), and the request box's 409 and 429 answers. ${COMMENT_SUMMARY}` }),
  listArtifactDocCommentPeople: endpoint({ method: 'GET', path: '/api/artifact-docs/:id/comment-people', auth: 'user', owner: 'C', response: z.object({ items: z.array(ArtifactCommentPerson) }), summary: `Who the comment box may mention: the team's active people but the caller, each with whether the artifact opens for them now (a guest caller: only those it opens for; another guest only when it opens for them). ${COMMENT_SUMMARY}` }),
} as const
