// Artifacts made from templates, saved as Drive files (docs/design/artifacts.md §3, §10.5; decisions
// docs/decisions/20261209-artifacts-content-model.md and 20261209-artifacts-viewer.md). The full-screen viewer /a/<id>
// reads these. Owner: C (server/src/routes/artifact-docs.ts, logic in server/src/artifacts/http.ts).
// Every route opens the artifact with the caller's own read check on its file (artifacts/store.ts openDoc): someone who
// cannot read the file gets the 404 a missing artifact gets. A request another site starts (Fetch Metadata) is refused
// with 403 cross_site, like /api/files/thumb.
import { z } from 'zod'
import { IsoTime } from './common'
import { empty, endpoint, stream } from './endpoint'

/** `page`: a free-form artifact (html, react, svg, mermaid, markdown, code), run in the sandbox frame (PR 13) */
export const ArtifactDocKind = z.enum(['slides', 'document', 'dashboard', 'page'])
export type ArtifactDocKind = z.infer<typeof ArtifactDocKind>
/** The formats a download can be: PowerPoint and PDF of slides, PDF of documents and dashboards with a print renderer,
 * Word of documents whose template has a Word writer (artifacts/export.ts exportFormats). */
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
  /** what this server can build for it now (Download ▾): empty when none (no renderer for the template yet) */
  exports: z.array(ArtifactDocExport),
  /** "템플릿으로 저장" (team templates, decision 20261214-artifacts-team-templates): 'publish' for an owner or admin with
   * edit on it, 'propose' (a draft an admin publishes) for a member with edit; null when it cannot be one (no edit, a
   * guest, confidential, a free-form page, changed outside the app). Absent: an older server */
  saveAsTemplate: z.enum(['publish', 'propose']).nullable().optional(),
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
  /** a person saved it by typing in the viewer's edit mode (direct text editing): the history says "직접 수정 · <name>".
   * An older server: absent */
  direct: z.boolean().optional(),
  /** made from a comment an editor applied with the AI: the comment's author (null: none, or no longer on the team;
   * docs/decisions/20261214-artifacts-comments.md). Older servers omit it */
  fromComment: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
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
export const ArtifactDocBoundData = z.object({
  fresh: z.number().int().min(0),
  saved: z.number().int().min(0),
  /** of `saved`, those showing no values (a dash): their sheet is one that someone who reads the dashboard cannot open.
   * Absent: an older server (none) */
  hidden: z.number().int().min(0).optional(),
  /** when the fresh values were read (the oldest of them); null: none is fresh */
  readAt: IsoTime.nullable(),
  /** the files read now, by name: each one the caller can open */
  files: z.array(z.string()),
  /** files the caller can open that could not be read now, by name (their saved values are shown) */
  failed: z.array(z.string()),
  /** when the version shown was saved (the saved values' date) */
  savedAt: IsoTime,
})
export type ArtifactDocBoundData = z.infer<typeof ArtifactDocBoundData>
export const ArtifactDocPages = z.object({
  version: z.number().int().min(1),
  /** 'fit': each page is one 16:9 slide that fits the frame; 'scroll': one long page (documents, dashboards) */
  layout: z.enum(['fit', 'scroll']),
  /** empty: the template has no renderer on this server yet (or a free-form artifact: see `free`) */
  pages: z.array(ArtifactDocPage),
  /** a free-form artifact (kind page): what the sandbox frame runs */
  free: ArtifactDocFree.optional(),
  /** a dashboard bound to a sheet in Drive (docs/decisions/20261214-artifacts-sheet-dashboards.md), newest version only:
   * the bindings drawn from their sheet now (read with the caller's own rights) and those showing the values saved with
   * the version. Absent: nothing bound (or an older version, or an older server) */
  data: ArtifactDocBoundData.optional(),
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
  /** its file in Drive now (team-relative, e.g. users/<me>/Artifacts/Plan.tslides): the card's folder words, and the
   * answer's "파일 N개 저장" leaves out a file that has its card (an older server: absent) */
  path: z.string().optional(),
})
export type ArtifactDocCard = z.infer<typeof ArtifactDocCard>

/** The request box (docs/design/artifacts.md §7): at most this many characters a request. */
export const ARTIFACT_EDIT_REQUEST_MAX = 500
/** One AI edit someone asked for in the viewer's request box (§7.2): queued, running, then done (with the version it
 * saved) or failed (with a reason: timeout, no_change, no_ai, gone, stopped, failed). */
export const ArtifactDocEdit = z.object({
  id: z.string(),
  status: z.enum(['queued', 'running', 'done', 'failed']),
  /** the caller asked for it */
  mine: z.boolean(),
  /** who asked (null: a person no longer on the team) */
  askedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** the words: the asker only (everyone else sees who and the state; the words come with the saved version) */
  request: z.string().nullable(),
  /** a waiting request's place in line, from 1 */
  position: z.number().int().min(1).nullable(),
  /** the version it saved */
  version: z.number().int().min(1).nullable(),
  /** the AI's short reply: the asker only */
  reply: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: IsoTime,
})
export type ArtifactDocEdit = z.infer<typeof ArtifactDocEdit>
export const ArtifactDocEdits = z.object({
  /** the running one, then the waiting ones in order, then the caller's own of the past hour (newest first) */
  items: z.array(ArtifactDocEdit),
  /** how many may wait behind the running one */
  queueMax: z.number().int(),
})
export type ArtifactDocEdits = z.infer<typeof ArtifactDocEdits>

// ---------------------------------------------------------------- direct text editing (phase 2)
// docs/design/artifacts.md §11 phase 2; decision docs/decisions/20261214-artifacts-direct-edit.md. An editor of a
// document types into its text fields; layout, structure, pictures and charts stay "ask the AI".

/** What a text field is in the document: a heading's text, a paragraph, one bullet, a table's header cell, a table cell,
 * a table's caption, or a callout. */
export const ArtifactDocTextRole = z.enum(['heading', 'para', 'bullet', 'column', 'cell', 'caption', 'callout'])
export type ArtifactDocTextRole = z.infer<typeof ArtifactDocTextRole>
export const ArtifactDocTextField = z.object({
  /** where it is in the content, as validation problems name it: `blocks[3].text`, `blocks[4].rows[1][2]` */
  path: z.string(),
  role: ArtifactDocTextRole,
  value: z.string(),
  /** the most characters the field takes */
  max: z.number().int(),
  /** a line break is allowed (paragraphs and callouts) */
  multiline: z.boolean(),
})
export type ArtifactDocTextField = z.infer<typeof ArtifactDocTextField>
export const ArtifactDocTextBlock = z.object({
  /** its place among the document's blocks, from 0 */
  index: z.number().int().min(0),
  /** the block's type (heading, para, bullets, table, callout; any other is shown but not editable here) */
  t: z.string(),
  /** a heading's level */
  level: z.number().int().min(1).max(3).optional(),
  /** a callout's tone */
  tone: z.enum(['info', 'warn']).optional(),
  /** a table's column count (its header fields first, then its cells row by row, then the caption if it has one) */
  columns: z.number().int().optional(),
  /** empty: not editable here (structure, charts, pictures and the special blocks stay "ask the AI") */
  fields: z.array(ArtifactDocTextField),
})
export type ArtifactDocTextBlock = z.infer<typeof ArtifactDocTextBlock>
export const ArtifactDocText = z.object({
  /** the version these fields are from: the base of a Save */
  version: z.number().int().min(1),
  blocks: z.array(ArtifactDocTextBlock),
  /** an AI edit of this artifact is running now: Save waits until it ends */
  aiRunning: z.boolean(),
})
export type ArtifactDocText = z.infer<typeof ArtifactDocText>
/** Why a field was refused: empty, longer than its `max`, control or text-direction characters (or a line break in a
 * one-line field), does not fit its box on the page, or anything else the template's rules say. */
export const ArtifactDocTextProblem = z.object({
  /** a field's path, or `blocks` / `(content)` for the whole document */
  path: z.string(),
  code: z.enum(['empty', 'too_long', 'control', 'fit', 'other']),
  max: z.number().int().optional(),
  /** the check's own words (English), for a problem the app has no words for */
  message: z.string(),
})
export type ArtifactDocTextProblem = z.infer<typeof ArtifactDocTextProblem>
export const ArtifactDocTextSave = z.discriminatedUnion('saved', [
  z.object({ saved: z.literal(true), version: z.number().int().min(1) }),
  /** nothing was saved: the problems, each at its field */
  z.object({ saved: z.literal(false), problems: z.array(ArtifactDocTextProblem) }),
])
export type ArtifactDocTextSave = z.infer<typeof ArtifactDocTextSave>
export const ArtifactDocTextHold = z.object({
  /** the hold is the caller's until this time (renew before it); false once it lasted its 15 minutes */
  held: z.boolean(),
  until: IsoTime.nullable(),
  /** the newest version now */
  latest: z.number().int().min(1),
  aiRunning: z.boolean(),
})
export type ArtifactDocTextHold = z.infer<typeof ArtifactDocTextHold>
/** the most fields one Save may send (only the changed ones are sent) */
export const ARTIFACT_TEXT_FIELDS_MAX = 5000

/** The viewer's address of an artifact. */
export const artifactDocUrl = (id: string) => `/a/${encodeURIComponent(id)}`

const IdParam = { method: 'GET' as const, auth: 'user' as const, owner: 'C' as const }
export const ARTIFACT_DOCS = {
  getArtifactDoc: endpoint({ ...IdParam, path: '/api/artifact-docs/:id', response: ArtifactDocMeta, summary: 'An artifact made from a template (a Drive file): title, kind, template, newest version, whether the caller may restore. Only for someone who can read its file; everyone else gets 404, as for a missing one. A request another site starts (Fetch Metadata) is refused (403 cross_site).' }),
  listArtifactDocVersions: endpoint({ ...IdParam, path: '/api/artifact-docs/:id/versions', response: ArtifactDocVersions, summary: 'The versions of an artifact, newest first: who asked, when, a restore\'s source, and the request words where the history rule allows (the asker; source-chat requests to the creator only; never from a confidential chat to others). The same read check and Fetch Metadata rule as the artifact.' }),
  getArtifactDocPages: endpoint({ ...IdParam, path: '/api/artifact-docs/:id/pages', query: z.object({ version: z.coerce.number().int().min(1).optional(), refresh: z.enum(['1']).optional() }), response: ArtifactDocPages, summary: 'One version of an artifact (default the newest) drawn by its template as static HTML pages without scripts, for the sandbox frame; for a free-form artifact (kind page) its source and type (`free`), which the viewer runs only in the sandbox frame, with the brand kit\'s base colours and font. A dashboard bound to a sheet in Drive: the newest version is drawn with the sheet\'s current values where the caller can open the sheet themselves (else the values saved with the version, and nothing about the file; any version shows a dash instead of saved values whose sheet someone who reads the dashboard now cannot open: `data.hidden`), and `data` says which; `refresh=1` reads the sheets again (30 a minute per person: 429). The same read check and Fetch Metadata rule as the artifact; a version no longer kept: 404 with reason version_gone.' }),
  restoreArtifactDoc: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/restore', auth: 'user', owner: 'C', body: z.object({ version: z.number().int().min(1) }), response: z.object({ version: z.number().int().min(1), restoredFrom: z.number().int().min(1) }), summary: 'Bring an old version of an artifact back as its newest (a new version; nothing is deleted). Needs write on its file (403 for a reader, 404 for someone who cannot read it); 30 a minute per person; 409 reason outside when the file was changed outside the artifact tools, stale when another save came first.' }),
  copyArtifactDoc: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/copy', auth: 'user', owner: 'C', body: z.object({ version: z.number().int().min(1).optional() }).strict(), response: z.object({ id: z.string(), version: z.literal(1) }), summary: 'Make my own copy: one version (default the newest) of an artifact the caller can open, also through a share, becomes a new artifact in their own My files › Artifacts, with its own history from v1, no request words and no source chat. Checked with the copier\'s own rights: 409 not_copyable when it shows a picture they cannot read. 404 as for a missing one; guests 403; 20 a minute per person. Audited (artifact.copy).' }),
  requestArtifactDocAccess: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/request', auth: 'user', owner: 'C', body: z.object({}).strict(), response: z.object({ status: z.literal('sent'), askedAt: IsoTime }), summary: 'Request access from the link page /a/<id>: the file\'s owner (or the team owner and admins for a team file) gets the existing access request notice. Answers sent alike for an unknown, trashed, confidential or already-open artifact, so it never tells one exists; the request names the link only. Guests 403; 20 requests an hour per person (429). The same Fetch Metadata rule as the artifact.' }),
  exportArtifactDoc: endpoint({ ...IdParam, path: '/api/artifact-docs/:id/export/:format', query: z.object({ version: z.coerce.number().int().min(1).optional() }), response: stream(false), summary: 'Download one version of an artifact (default the newest) as PowerPoint (pptx), PDF or Word (docx), built on the server from its checked content and kept per version. The same read check as the artifact (404 as for a missing one; a version no longer kept: 404 version_gone) and the same Fetch Metadata rule. Pictures the caller cannot read are drawn as empty frames. A format this server cannot build for it: 404 reason no_export. 20 builds per person in 10 minutes (a kept file is free): 429; the build queue full: 503 reason busy. An attachment named "<title> v<n>.<ext>".' }),
  listArtifactDocEdits: endpoint({ ...IdParam, path: '/api/artifact-docs/:id/edits', response: ArtifactDocEdits, summary: 'The AI edits of an artifact running or waiting now (who asked and the state; the words only to the asker), and the caller\'s own of the past hour with the version saved and the AI\'s reply. The same read check and Fetch Metadata rule as the artifact.' }),
  startArtifactDocEdit: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/edits', auth: 'user', owner: 'C', body: z.object({ request: z.string().min(1).max(ARTIFACT_EDIT_REQUEST_MAX) }).strict(), response: z.object({ edit: ArtifactDocEdit }), summary: 'Ask the AI to change an artifact (the viewer\'s request box). The edit runs as the caller\'s own restricted turn with their rights only (never the creator\'s chat or files), one at a time per artifact; up to 3 wait in order. Needs edit on it (the owner, a folder writer or an edit grant): 403 read_only for a viewer, 403 guest; 404 as for a missing one; 409 artifact_confidential, outside, no_template, queue_full or no_ai; 429 (10 per person per artifact per 10 minutes, 120 per person a day, 30 per artifact per 10 minutes). The same Fetch Metadata rule as the artifact.' }),
  getArtifactDocText: endpoint({ ...IdParam, path: '/api/artifact-docs/:id/text', response: ArtifactDocText, summary: 'The text fields of a document artifact\'s newest version for the viewer\'s edit mode: headings, paragraphs, bullets, table cells and captions, callouts, in their place among the blocks (other blocks are listed without fields: they stay "ask the AI"). Needs edit on it: 403 read_only for a viewer or view grant, 403 guest, 404 as for a missing one; 409 not_document for slides, dashboards and free-form pages, outside, no_template. The same Fetch Metadata rule as the artifact.' }),
  saveArtifactDocText: endpoint({ method: 'PUT', path: '/api/artifact-docs/:id/text', auth: 'user', owner: 'C', body: z.object({ base: z.number().int().min(1), fields: z.array(z.object({ path: z.string().min(1).max(40), value: z.string().max(4000) }).strict()).min(1).max(ARTIFACT_TEXT_FIELDS_MAX) }).strict(), response: ArtifactDocTextSave, summary: 'Save typed text as a new version of a document artifact (direct editing): only the text fields getArtifactDocText lists may change (400 bad_field otherwise). Checked like an AI edit (the schema, the fit on the page, control and direction characters): problems come back per field and nothing is saved. History shows it as a direct edit by the caller, with no request words. The same access as getArtifactDocText; 409 stale (another version came first: nothing saved), busy (an AI edit or a restore is being saved), outside; 429 (10 saves per person per artifact per 10 minutes, 120 a day, 30 tries a minute). Audited (artifact.direct_edit).' }),
  holdArtifactDocText: endpoint({ method: 'POST', path: '/api/artifact-docs/:id/text/hold', auth: 'user', owner: 'C', body: z.object({}).strict(), response: ArtifactDocTextHold, summary: 'Take or renew the caller\'s edit hold on a document artifact while they type in the edit mode: AI edits asked meanwhile wait in the queue, and a chat\'s artifact_doc edit or another person\'s restore is refused as busy. The hold ends 60 s after the last renew and lasts at most 15 minutes. Says whether an AI edit is running and the newest version. The same access as getArtifactDocText.' }),
  releaseArtifactDocText: endpoint({ method: 'DELETE', path: '/api/artifact-docs/:id/text/hold', auth: 'user', owner: 'C', response: empty, status: 204, summary: 'End the caller\'s edit hold (Cancel, or leaving the edit mode): waiting AI edits may start. 404 as for a missing one; nothing happens when the caller holds nothing.' }),
  listChatArtifactDocs: endpoint({ ...IdParam, path: '/api/chats/:id/artifact-docs', response: z.object({ items: z.array(ArtifactDocCard) }), summary: 'The artifacts made or changed in an own chat, for its answer cards: title, kind, the version the chat saved and the answer it belongs to. Only artifacts the caller can still open.' }),
} as const
