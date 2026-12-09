// Artifacts made from templates, saved as Drive files (docs/design/artifacts.md §3, §10.5; decisions
// docs/decisions/20261209-artifacts-content-model.md and 20261209-artifacts-viewer.md). The full-screen viewer /a/<id>
// reads these. Owner: C (server/src/routes/artifact-docs.ts, logic in server/src/artifacts/http.ts).
// Every route opens the artifact with the caller's own read check on its file (artifacts/store.ts openDoc): someone who
// cannot read the file gets the 404 a missing artifact gets. A request another site starts (Fetch Metadata) is refused
// with 403 cross_site, like /api/files/thumb.
import { z } from 'zod'
import { IsoTime } from './common'
import { endpoint } from './endpoint'

/** `page`: a free-form artifact (html, react, svg, mermaid, markdown, code), run in the sandbox frame (PR 13) */
export const ArtifactDocKind = z.enum(['slides', 'document', 'dashboard', 'page'])
export type ArtifactDocKind = z.infer<typeof ArtifactDocKind>
/** The formats a download can be (PR 9 fills the list; empty until then). */
export const ArtifactDocExport = z.enum(['pptx', 'pdf', 'docx'])
export type ArtifactDocExport = z.infer<typeof ArtifactDocExport>

export const ArtifactDocMeta = z.object({
  id: z.string(),
  title: z.string(),
  kind: ArtifactDocKind,
  /** the template's id, version and name in the caller's language (null name: not on this server) */
  template: z.object({ id: z.string(), version: z.number().int(), name: z.string().nullable() }),
  /** the newest version */
  latest: z.number().int().min(1),
  /** the file's place, for someone the folder rules let read it; null through a share (a grant never shows the folder) */
  path: z.string().nullable(),
  /** the caller may restore a version (the folder rules let them write the file, or an edit grant on its share) */
  canEdit: z.boolean(),
  /** how the caller opens it: the folder rules, or a grant on the file's share (docs/design/artifacts.md §6) */
  via: z.enum(['rules', 'grant']),
  /** the viewer offers Share (the file's Share dialog, which then says what they may do): someone the folder rules let
   * read it, never a guest. Through a grant: Copy link only */
  canShare: z.boolean(),
  /** made in a confidential chat (§6.3): the viewer shows it without scripts outside the desktop app */
  confidential: z.boolean(),
  /** the file was changed outside the artifact tools since its newest version: restore is refused until it is saved
   * from the app again */
  outside: z.boolean(),
  /** the chat it was made in: its creator only (§6.4); null for everyone else */
  sourceChatId: z.string().nullable(),
  exports: z.array(ArtifactDocExport),
  createdAt: IsoTime,
  updatedAt: IsoTime,
})
export type ArtifactDocMeta = z.infer<typeof ArtifactDocMeta>

export const ArtifactDocVersion = z.object({
  version: z.number().int().min(1),
  /** who asked (null: a person no longer on the team) */
  askedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** what they asked, only where the history rule lets the caller see it (artifacts/store.ts requestVisible) */
  request: z.string().nullable(),
  restoredFrom: z.number().int().nullable(),
  /** its bytes are still kept (older file versions are removed by the team's version rules) */
  kept: z.boolean(),
  createdAt: IsoTime,
})
export type ArtifactDocVersion = z.infer<typeof ArtifactDocVersion>
/** newest first */
export const ArtifactDocVersions = z.object({ items: z.array(ArtifactDocVersion) })
export type ArtifactDocVersions = z.infer<typeof ArtifactDocVersions>

export const ArtifactDocPage = z.object({ label: z.string(), html: z.string() })
/** A free-form artifact's version as the viewer runs it: its source and type, built into the sandbox frame's document
 * by the web (the chat panel's builder), never served as a page of the app's origin. */
export const ArtifactDocFree = z.object({
  type: z.enum(['html', 'react', 'svg', 'mermaid', 'markdown', 'code']),
  source: z.string(),
  language: z.string().nullable(),
  /** the brand kit's base (colours and the font stack) as CSS custom properties, `--brand` …; values checked to a safe
   * character set on the server. Empty when no kit is saved. No layout guarantee: the page may use them or not */
  brand: z.record(z.string(), z.string()),
})
export type ArtifactDocFree = z.infer<typeof ArtifactDocFree>
export const ArtifactDocPages = z.object({
  version: z.number().int().min(1),
  /** 'fit': each page is one 16:9 slide that fits the frame; 'scroll': one long page (documents, dashboards) */
  layout: z.enum(['fit', 'scroll']),
  /** empty: the template has no renderer on this server yet (or a free-form artifact: see `free`) */
  pages: z.array(ArtifactDocPage),
  /** a free-form artifact (kind page): what the sandbox frame runs */
  free: ArtifactDocFree.optional(),
})
export type ArtifactDocPages = z.infer<typeof ArtifactDocPages>

export const ArtifactDocCard = z.object({
  id: z.string(),
  title: z.string(),
  kind: ArtifactDocKind,
  /** the newest version the chat's turn saved */
  version: z.number().int().min(1),
  /** the answer that made or changed it */
  messageId: z.string().nullable(),
})
export type ArtifactDocCard = z.infer<typeof ArtifactDocCard>

/** The viewer's address of an artifact. */
export const artifactDocUrl = (id: string) => `/a/${encodeURIComponent(id)}`

const IdParam = { method: 'GET' as const, auth: 'user' as const, owner: 'C' as const }
export const ARTIFACT_DOCS = {
  getArtifactDoc: endpoint({ ...IdParam, path: '/api/artifact-docs/:id', response: ArtifactDocMeta, summary: 'An artifact made from a template (a Drive file): title, kind, template, newest version, whether the caller may restore. Only for someone who can read its file; everyone else gets 404, as for a missing one. A request another site starts (Fetch Metadata) is refused (403 cross_site).' }),
  listArtifactDocVersions: endpoint({ ...IdParam, path: '/api/artifact-docs/:id/versions', response: ArtifactDocVersions, summary: 'The versions of an artifact, newest first: who asked, when, a restore\'s source, and the request words where the history rule allows (the asker; source-chat requests to the creator only; never from a confidential chat to others). The same read check and Fetch Metadata rule as the artifact.' }),
  getArtifactDocPages: endpoint({ ...IdParam, path: '/api/artifact-docs/:id/pages', query: z.object({ version: z.coerce.number().int().min(1).optional() }), response: ArtifactDocPages, summary: 'One version of an artifact (default the newest) drawn by its template as static HTML pages without scripts, for the sandbox frame; for a free-form artifact (kind page) its source and type (`free`), which the viewer runs only in the sandbox frame, with the brand kit\'s base colours and font. The same read check and Fetch Metadata rule as the artifact; a version no longer kept: 404 with reason version_gone.' }),
  restoreArtifactDoc: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/restore', auth: 'user', owner: 'C', body: z.object({ version: z.number().int().min(1) }), response: z.object({ version: z.number().int().min(1), restoredFrom: z.number().int().min(1) }), summary: 'Bring an old version of an artifact back as its newest (a new version; nothing is deleted). Needs write on its file (403 for a reader, 404 for someone who cannot read it); 30 a minute per person; 409 reason outside when the file was changed outside the artifact tools, stale when another save came first.' }),
  copyArtifactDoc: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/copy', auth: 'user', owner: 'C', body: z.object({ version: z.number().int().min(1).optional() }).strict(), response: z.object({ id: z.string(), version: z.literal(1) }), summary: 'Make my own copy: one version (default the newest) of an artifact the caller can open, also through a share, becomes a new artifact in their own My files › Artifacts, with its own history from v1, no request words and no source chat. Checked with the copier\'s own rights: 409 not_copyable when it shows a picture they cannot read. 404 as for a missing one; guests 403; 20 a minute per person. Audited (artifact.copy).' }),
  requestArtifactDocAccess: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/request', auth: 'user', owner: 'C', body: z.object({}).strict(), response: z.object({ status: z.literal('sent'), askedAt: IsoTime }), summary: 'Request access from the link page /a/<id>: the file\'s owner (or the team owner and admins for a team file) gets the existing access request notice. Answers sent alike for an unknown, trashed, confidential or already-open artifact, so it never tells one exists; the request names the link only. Guests 403; 20 requests an hour per person (429). The same Fetch Metadata rule as the artifact.' }),
  listChatArtifactDocs: endpoint({ ...IdParam, path: '/api/chats/:id/artifact-docs', response: z.object({ items: z.array(ArtifactDocCard) }), summary: 'The artifacts made or changed in an own chat, for its answer cards: title, kind, the version the chat saved and the answer it belongs to. Only artifacts the caller can still open.' }),
} as const
