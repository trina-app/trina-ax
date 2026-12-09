# An artifact opens full screen at /a/<id> through its file's read check; its history shows who asked to everyone, and the words only outside the creator's and confidential chats

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-viewer (artifacts phase 1, PR 5; design `docs/design/artifacts.md` §10.1, §10.5, §6.4, §7.3,
  §11 in PR #1300; stacked on PR #1310)
- Plan: [20261209-1226-artifacts-viewer](../AGENTS/plan/20261209-1226-artifacts-viewer.md)

- **Ask:** the owner wants artifacts phase 1 fast. PR 5 is the full-screen viewer, its history and restore, and the
  chat card. Sharing (PR 7), the AI edit box (PR 8) and exports (PR 9) come later.
- **Rule:**
  - **The page** `/a/<id>` (`web/src/pages/ArtifactView.tsx`) sits outside the side bar, with no source chat beside it.
    - Header: back, the title and kind, `‹ vN / M ›`, Download and History.
    - Download is disabled with a "coming soon" hint while the server offers no format (`exports: []`). PR 9 fills
      the list.
    - **Share is hidden** until PR 7: a control that never works reads as broken.
    - The body shows one page at a time: `‹ 3 / 8 ›`, the arrow keys and PageUp, PageDown, Home and End. On a slide,
      a swipe or a click on the left or right third also turns the page. Another version keeps the page you were on.
    - History is a side column on a computer (open by default) and a bottom sheet on a phone.
  - **Pages** are drawn by the server from the checked content. Slides use the engine's display list, one static HTML
    page a slide (`engine/html.ts pageHtml`: no script, every string escaped). Documents and dashboards use the
    template's print renderer, as one scrolling page, once a template has one.
    - Pages run in the existing sandbox frame (the `/sandbox/frame` receiver, its CSP, team pictures inlined with the
      viewer's own rights). A confidential artifact outside the desktop app runs in the static frame. There is no new
      script surface: the page has none, and paging is the app's own.
    - A slide's frame is itself the 16:9 box. A letterbox inside the frame showed as white bands in dark mode, because
      the browser paints an opaque backdrop behind a frame whose colour scheme differs from the app's.
  - **Routes** (`shared/src/api/artifact-docs.ts`, logic in `server/src/artifacts/http.ts`):
    - `GET /api/artifact-docs/:id` (meta)
    - `GET /api/artifact-docs/:id/versions`
    - `GET /api/artifact-docs/:id/pages?version=`
    - `POST /api/artifact-docs/:id/restore`
    - `GET /api/chats/:id/artifact-docs` (the chat's cards)

    Every route opens the artifact with #1310's `openDoc`, the caller's own folder-rule read check, and decides
    nothing on its own. Someone who cannot read the file, a trashed or dead row, and an unknown id all get the same 404.
    An artifact in the trash says "in the trash", with the way to Files › Trash, only to someone who may see that trash
    item there (`mayRestoreTrash`). A request that another site starts is refused (Fetch Metadata, 403 cross_site),
    like `/api/files/thumb`. The chat's list passes the chat check first (`chatFor 'view'`) and then opens each
    artifact again as the caller.
  - **Restore** has one checked path, `tool.ts restoreChecked`, for both the tool and the viewer. It is checked like an
    edit as the person restoring (the review of #1310), and it writes through `saveVersion`, which needs write on the
    file.
    - A reader gets 403 `read_only`.
    - A picture the restorer cannot open gets 409 `not_restorable` with the picture's file name, and the toast names
      the picture and says to ask the AI to change the newest version instead.
    - The limit is 30 a minute per person, as for chat artifacts. Restore is one press with Undo.
  - **History rule** (`store.ts requestVisible`; §6.4, §6.3, §7.3): everyone who can open the artifact sees who asked
    and when. Who may read the words is decided **when the version is saved**, from the chat of the turn that asked
    (`requestScopeAt`), and stored as `artifact_doc_versions.request_scope` (migration 371: `asker`, `creator`, `all`).
    It is never looked up again at read time, so it fails closed: a purged confidential chat, a missing turn, or a row
    with no scope (saved before 371) shows the words to the asker only (review of #1312). A chat that becomes
    confidential after a version was saved keeps that version's stored scope: accepted on purpose (the words were
    already readable to that audience when they were saved). The request words are shown:
    - to the person who asked, always;
    - for a request made in the source chat, to its creator only;
    - for a request made in a confidential chat, or with no chat to tell, to its asker only;
    - for any other request (another person's edit, or a restore from the viewer), to everyone who can open it.

    The tool's `read` uses the same rule, so an editor's AI never reads the creator's chat requests either.
  - **Chat card** (`components/chat/ArtifactDocCard.tsx`): each answer gets one card per artifact it saved (title, kind,
    the version that answer saved, Open → `/a/<id>`), in the look of the page cards. The answer asks for the list only
    when it has a finished `artifact_doc` step. The answers that a chat shows at once share one request.
  - There is no first-page thumbnail yet. Server thumbnails come with the Drive grid card (PR 6), because a frame per
    card is not cheap.
- **Why:**
  - One read check (#1310's) keeps the viewer from becoming a second place that decides access.
  - The history must tell people what changed without leaking a private chat. The creator's own words in their chat
    are part of that chat (§6.4), and a confidential chat's words stay with its person (§6.3). An edit request is what
    the history is for (§7.3).
- **Left out:**
  - Share and the link page's access request (PR 7).
  - The AI request box, its lock and queue (PR 8).
  - Downloads (PR 9).
  - Thumbnails and the Drive grid card (PR 6).
  - Realtime `artifactDoc.updated` (PR 8). The viewer reads again after its own restore.
- **Tests:** `tests/unit/artifacts-viewer-api.test.ts` covers the owner, a project member, a reader (403 on restore), a
  non-member and a guest (404), versions, restore and its limit, the grounded refusal, the trash message, the history
  rule and Fetch Metadata. tests/security has the five routes in the matrix. Web unit: `test/unit/artifact-docs.test.ts`.
  Web e2e: `test/e2e/artifact-viewer.spec.ts` makes a deck on the mock, opens it from the card, pages through it,
  switches versions and restores, in dark mode and on a phone.
- **Migration 371** (component C, the next free number after #1310's 370; #681 holds 367): one additive column.
- **Version impact:** minor. A new page, five routes and one additive column. Nobody sees them until templates exist (PR 4).
