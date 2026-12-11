# Artifacts phase 1, PR 13: free-form artifacts join the same system

- Date (UTC): 2026-12-09 21:04
- Branch: `feat/artifacts-freeform` (stacked on `feat/artifacts-share` #1323)
- Status: done
- Where: server/src/artifacts/ (the `page` kind: model, catalogue, validate, store, tool, http), server/migrations
  (374), server/src/chat/prompt.ts and the `artifact` tool's create, the artifacts route (save a chat page to Drive),
  shared/src/api/artifact-docs.ts and artifacts.ts, web/src/pages/ArtifactView.tsx, web/src/components/ArtifactPanel.tsx,
  the Files grid, i18n, the mock team server. Why: the artifacts design (`docs/design/artifacts.md` §4.4, owner
  decision 2026-12-09 "one system for both", §11 PR 13)
- Version impact: minor. A new artifact kind, a new route, the AI saves new free-form pages in Drive.

## Goal

A free-form artifact (html, react, svg, mermaid, markdown, code) is a Drive artifact like a template one: a `.tpage`
file in My files › Artifacts (or the project's folder), an `artifact_docs` row with versions, a `/a/<id>` link, the same
Share dialog (view / edit), history and restore, and AI edits. The viewer runs it in the existing script sandbox
(`/sandbox/frame`, opaque origin, its CSP, vendor-only), never in the app origin. An old chat-panel page offers
"Drive에 저장" and becomes a Drive artifact with v1 when the person presses it.

## Decisions (owner: "use the doc's proposals"; speed first)

- **One tool: `artifact_doc`.** Free-form is a built-in pseudo-template `page` (kind `page`, no layouts) whose content is
  `{ type, source, language? }`. Create, read, edit (patch `set /source`, or exact `edits` [{old, new}] like the old tool),
  restore and copy go through the same store, validation, version rows, share and (PR 8) edit-session path as every
  template. Two tools writing the same Drive kind would be two systems. The old `artifact` tool stays for pages already
  in a chat and where `artifact_doc` is not offered (guests, shared chats, sub-agents, restricted runs). Where both are
  offered, the instructions and both tool descriptions send a new page to `artifact_doc` (no hard block: the tool cannot
  see the turn's tool list; see the decision).
- **The person's words win**: "템플릿 없이" (or interaction, a unique layout) means `page`; "보고서 템플릿으로" means a
  template. Said in the prompt rule and the tool text; prompt pins re-recorded.
- **No table rebuild.** `artifact_docs.kind` has `CHECK (kind IN ('slides','document','dashboard'))` and migrations are
  additive only (server/src/db.ts). A page row stores kind `document` with template `page`; the code reads the kind
  through one function (`rowKind`) that gives `page` for template `page`. An older build sees a document with an
  unknown template: no renderer, no change (`no_template`), and its file does not parse as an artifact there: it fails
  closed.
- **Migration 374** (373 is left to PR 8): `artifact_docs.source_artifact TEXT`, the chat page (`<chat id>/<key>`) a
  saved page came from, so "Drive에 저장" a second time opens the one already saved instead of making another.
- **Viewer**: `GET /api/artifact-docs/:id/pages` gives a page artifact's `free: { type, source, language }` and the
  brand's base tokens (`brand`: colours and font as CSS custom properties, values checked to a safe character set). The
  web builds the frame document with the same `buildArtifactDocument` the chat panel uses, adds the brand variables as a
  `:root` style before the page's own (no layout guarantee), and posts it into `SandboxFrame`. Markdown and code are
  drawn by the host as in the chat panel. A confidential artifact outside the desktop app: static frame (html, svg) or
  the host renderer, as today.
- **Download**: HTML only in this PR, built in the viewer from the version shown, like the chat panel's Download. PDF
  (markdown, svg, mermaid through the script-free print) belongs to the export route of #1317, not on this base: the
  seam is `pageExportFormats(type)` in server/src/artifacts/page.ts, which #1317's per-kind map calls. React and html get
  HTML only.
- **Grid**: a page card in 아티팩트 with the kind icon; no thumbnail for any page type (never runs a script to draw one).
- **Grant readers**: the source reaches them only inside `/pages` (the viewer). Raw download through the file share stays
  refused (`artifact_use_viewer`), because the share code finds the `artifact_docs` row by path for any kind.
- **Migration of old chat pages**: on press, not on open and not in bulk. `POST /api/artifacts/:id/drive` with the
  version shown: the same visibility check as the panel's version read, then `createDoc` with template `page`, source
  chat = that chat, confidential = the chat's, request = none. Guests and shared chats: refused (403), as `artifact_doc`.

## Scope

In: the kind, the tool path, the prompt, the viewer, the HTML download, the grid card, Drive에 저장, migration 374, a
decision file, changes/artifacts-freeform.md, the route's security matrix entry and route coverage, API docs.

Out: PDF route (PR 9 / #1317), AI edit session UI (PR 8), thumbnails for pages, bulk migration.

## Tests

- tests/unit/artifacts-freeform-api.test.ts: create / read / edit / restore of a page; access for the owner, a project
  member, a non-member, a guest and a grant reader; `/pages` returns `free` (never pages HTML); the share download refused;
  Drive에 저장 (once, then the same id; another person's chat refused).
- web unit: the viewer builds the sandbox document with brand variables; the panel's Drive에 저장 button.
- web e2e on the mock: the AI makes a page, it opens at `/a/<id>` in the sandbox frame, share with view.
- tests/security one suite at a time; typecheck, check:prepush, check:docs, check:i18n.

## Review of #1327 (2026-12-10)

- Medium: a grant reader got the page source unmasked. Now `maskPageSource` rewrites every team path the reader cannot
  open in `/pages` (and so the viewer's Download) and in a copy. The rule is in the decision.
- Low: the HTML download is an `application/octet-stream` blob.
- Low: Save to Drive saves a newer chat version as the Drive artifact's next version (never an older snapshot); one
  press at a time per page and person.
- Re-check: plain tokens need two segments after the top folder and are not searched in `<script>` or react/code
  pages (code no longer breaks for grant readers); a comment's `-->` and a path after `?`/`#` are handled; a fallback
  after a failed next version spends the save budget once; the pattern's limits and why they are accepted are in the
  decision.
