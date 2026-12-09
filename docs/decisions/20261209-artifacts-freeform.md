# A free-form artifact is a Drive artifact of kind page, made through artifact_doc and run in the existing sandbox frame

- Date: 2026-12-09
- Status: accepted
- Supersedes: none (it carries out the owner decision of 2026-12-09 in `docs/design/artifacts.md` §4.4, "one system
  for both")
- Branch: feat/artifacts-freeform (artifacts phase 1, PR 13; stacked on PR #1323)
- Plan: [20261209-2104-artifacts-freeform](../AGENTS/plan/20261209-2104-artifacts-freeform.md)

- **Ask:** free-form artifacts (html, react, svg, mermaid, markdown, code) get the same Drive file, `/a/<id>` link,
  Share dialog, history, restore and AI edits as template artifacts. Downloads are HTML and PDF, and the viewer runs the
  page in the existing script sandbox. Old chat-panel pages move over when the person saves them. The owner said to
  use the design doc's proposals and to go fast.
- **Rule:**
  - **One tool and one store.** Free-form is the built-in pseudo-template `page` (server/src/artifacts/page.ts): kind
    `page`, no layouts, content `{ type, source, language? }`, file `.tpage`. `artifact_doc` creates, reads, edits and
    restores it, and the viewer copies it, through the same store (`createDoc`, `saveVersion`, `openDoc`), version rows,
    request scope, share and grants, and file life as every template artifact. Two tools writing one Drive kind would
    be two systems, and PR 8's edit session would have to learn both. `edit` also takes exact `edits` [{old, new}] on a
    page's source (the chat panel's `update`), and `read` shows a page's source as it is so the AI can quote it.
  - **The old `artifact` tool stays** for the pages a chat already has, and wherever `artifact_doc` is not offered
    (guests, shared chats, sub-agents, restricted runs). Where both are offered, the instructions and both tool
    descriptions say a new page goes to `artifact_doc` (template `page`). Nothing hard-blocks the old tool's create,
    because the tool cannot see the turn's tool list. The person's words win: "템플릿 없이" means `page`, and a named
    template means that template.
  - **No table rebuild.** `artifact_docs.kind` has `CHECK (kind IN ('slides','document','dashboard'))`, and migrations
    never rebuild a table (server/src/db.ts). A page's row stores kind `document` with `template_id = 'page'`. The code
    reads every row through `rowKind`/`asDocRow`, which gives `page`. An older build sees a document whose template it
    lacks: no pages, no change (`no_template`), and the `.tpage` file does not parse there (`bad_file`). It fails closed.
  - **Migration 374** adds `artifact_docs.source_artifact` (`<chat id>/<key>`): the chat page that "드라이브에 저장" made
    the artifact from. 373 is left for PR 8.
  - **The viewer** gets a page's version from `GET /api/artifact-docs/:id/pages` as `free: { type, source, language,
    brand }`, never as server HTML. The web builds the frame document with the chat panel's `buildArtifactDocument`
    (React compiled outside the frame) and posts it to `SandboxFrame` (`/sandbox/frame`, opaque origin, its CSP, vendor
    modules only). Nothing about the frame changes. Markdown and code are drawn by the app's own renderers, as in the
    chat panel. A confidential artifact outside the desktop app runs no script (`frameRunsScripts`). Team pictures are
    inlined with the viewer's own rights. Team script files are never inlined (`withholdScripts`), because the page may
    be someone else's.
  - **Brand base only:** the saved kit's tokens as CSS custom properties (`--brand`, `--font`, …), checked to a safe
    character set on the server and again in the web, put in a `:root` style before the page's own CSS. The body font is
    `var(--font)` at zero specificity. There is no layout guarantee, and nothing is used while no kit is saved.
  - **Downloads:** HTML in this PR, built in the viewer from the version shown (like the chat panel's Download). PDF for
    the script-free types (markdown, svg, mermaid drawn on the server) belongs to the export route of #1317, which is
    not on this base. The seam is `pageExportFormats(type)` (html → HTML; react → HTML; markdown/svg/mermaid → HTML,
    PDF), which #1317's per-kind map calls for kind `page`. No PowerPoint or Word, ever.
  - **No thumbnail** for any page type. The thumbnail code draws slides only, and a page is never run to make a picture.
    The Drive grid shows the kind's placeholder and badge (자유 형식).
  - **Grant readers** get the source only from the viewer's `/pages`. Raw download through the file share stays
    refused (`artifact_use_viewer`), because the share code finds the `artifact_docs` row by path for any kind. The AI's
    reads through a grant refuse as before.
  - **드라이브에 저장** (`POST /api/artifacts/:id/drive`) runs on a press only, never on open and never in bulk. It needs a
    version the caller sees in the panel, from their own chat that is not shared. A guest gets 403, and the deck and the
    promo video get 409. The new artifact goes in My files › Artifacts (or the project's folder) with the chat as its
    source and the chat's confidentiality. A second press answers the artifact made before (`created: false`). Pages
    over 2 MiB are refused (`too_large`), because a Drive artifact file is at most 2 MiB (§3.3). Audited as
    `artifact.save`.
- **Why:** one system is what the owner decided. Reusing the template path gives sharing, grants, history, restore,
  copy and the coming edit session to free-form pages without a second code path. The sandbox frame is the only place
  page scripts have ever run.
- **Not now:** the PDF route (PR 9 / #1317), thumbnails for pages, bulk migration of chat pages, and a hard block on
  the old tool's create.
