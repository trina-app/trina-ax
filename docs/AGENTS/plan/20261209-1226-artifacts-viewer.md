# Artifacts phase 1, PR 5: the full-screen viewer `/a/<id>`, history, restore and the chat card

- Date (UTC): 2026-12-09 12:26
- Branch: `feat/artifacts-viewer` (stacked on `feat/artifacts-content-model`, PR #1310)
- Status: done
- Where: server/src/artifacts/ (store: the history rule and restore, a new `http.ts` behind the routes, the engine's
  static page), server/src/routes/artifact-docs.ts, shared/src/api/artifact-docs.ts, web/src/pages/ArtifactView.tsx,
  the chat card in web/src/components/chat/Messages.tsx, the mock team server, i18n. Why: the artifacts design (PR
  #1300, `docs/design/artifacts.md` §10.1, §10.5, §11 PR 5, §6.4, §7.3)
- Version impact: minor. A new page and five new read/restore routes; nothing changes for people until templates exist
  (PR 4), because no artifact can be made before then.

## Goal

An artifact made by `artifact_doc` opens full screen at `/a/<id>`: its title and kind, the version switcher, the pages
one by one (‹ 3 / 8 ›, arrow keys, scaled to fit), and a history of who asked for what and when, where any version can
be restored as a new version. The chat that made or changed it shows a card that opens it.

## Scope

In:

- **Routes** (`shared/src/api/artifact-docs.ts`, `server/src/routes/artifact-docs.ts`, logic in
  `server/src/artifacts/http.ts`):
  - `GET /api/artifact-docs/:id` meta: title, kind, template, newest version, whether the caller may restore
    (`canEdit`: the folder rules' write check on the file), the exports this server can make (none until PR 9),
    `sourceChatId` for its creator only (§6.4).
  - `GET /api/artifact-docs/:id/versions`: each version with who asked, when, `restoredFrom`, and the request text only
    where the history rule below allows.
  - `GET /api/artifact-docs/:id/pages?version=n`: the version laid out by its template and drawn as one static HTML
    page per slide (the engine's markup, no script). A template with no renderer: no pages, and the viewer says so.
  - `POST /api/artifact-docs/:id/restore {version}`: the old version's content saved as the newest, through the same
    store function the tool's `restore` uses (extracted as `restoreDoc`). 30 per minute per person, like chat artifacts.
  - `GET /api/chats/:id/artifact-docs`: the chat card's list (own chat only), each artifact made or changed by one of the
    chat's turns, with the answer message it belongs to; only artifacts the caller can still open.
- **Access**: every route opens the artifact with `openDoc` (#1310), the caller's own folder-rule read check. Someone
  who cannot read the file gets the 404 a missing artifact gets. Restore then needs write (`saveVersion`'s write, 403
  for a reader). A request another site starts (Fetch Metadata `sec-fetch-site` other than `same-origin`) is refused
  with 403 cross_site, like `/api/files/thumb`.
- **History rule (§6.4, §6.3, §7.3)**: who asked and when are shown to everyone who can open the artifact. The request
  text is shown to the person who asked; to its creator for requests made in the source chat; and to everyone else only
  when it was asked outside the source chat and outside a confidential chat. One function (`requestVisible`), also used
  by the tool's `read`, so the AI acting for Bob does not read Ann's source-chat requests either.
- **Viewer** (`web/src/pages/ArtifactView.tsx`, route `/a/:id` outside the app's side bar): header ← back, title, kind,
  ‹ vN / M ›, Download ▾ (disabled with "coming" until PR 9 fills `exports`), the History toggle. Body: the page in the
  sandbox frame (`SandboxFrame` via `wrapHtml`, the receiver `/sandbox/frame`; `StaticFrame` for a confidential artifact
  outside the desktop app), ‹ 3 / 8 ›, ← → keys, Home/End. History: a side column on a computer, a bottom sheet on a
  phone; each row "v4 · 김지민 · '표를 차트로' · 2시간 전", Restore on rows other than the newest for people with write.
  Share is hidden until PR 7 (a disabled control that never works reads as broken).
- **Chat card**: the chat's answer shows a card per artifact its turn made or changed (title, kind, vN, Open →
  `/a/<id>`), in the existing artifact-card style. No thumbnail (server thumbnails come in PR 6).
- UI rhythm from the polish PR: tokens, `shadow-pop`, 150 ms motion, 14 px rows. Strings in all six locales.
- Mock team server: the routes, and a prompt `/artifact-doc <title>` that makes a three-slide artifact, for the e2e.

- Review of #1312: the request scope is stored at save time (migration 371), so the history rule fails closed.

Out: sharing and the link page's access request (PR 7), the request box and edit session (PR 8), exports (PR 9),
thumbnails and the Drive grid card (PR 6), realtime `artifactDoc.updated` (PR 8, with edits by others).

## Steps

1. Plan (this file).
2. Server: `requestVisible` + `restoreDoc` in store.ts (the tool uses both); engine `pageHtml`; `artifacts/http.ts`;
   the contract and route module; security matrix cases and route coverage; `bun run docs:api`.
3. Web: API client types, `ArtifactView` page and route, chat card, i18n in six locales.
4. Mock routes and `/artifact-doc`; web e2e `artifact-viewer.spec.ts`.
5. Tests: unit (access owner / project member / non-member / guest, versions, restore, history rule), web unit, e2e,
   tests/security.
6. Decision file, `changes/artifacts-viewer.md`, screenshots in /tmp/artifacts-viewer/.

## Open questions (design §12), answered with the doc's proposal

- Q1 default scope: only me / the project's members (from #1310, unchanged).
- Q7 versions kept: the file-version rules; a version no longer kept shows in the history as "no longer kept" and
  cannot be opened or restored.

## Risks

- The page HTML is server-made from checked data, every string escaped (engine `esc`); the frame keeps its CSP. No new
  script surface: the page has no script, and the viewer's paging is the app's own.
- Pictures in a page are team paths, inlined by `resolveFrameFiles` with the viewer's own rights (PR 7 adds the share's
  picture rule).

## Tests

- `tests/unit/artifacts-viewer-api.test.ts`: owner, project member, non-member (404), guest (404); versions; restore
  (new version, reader 403); history rule; Fetch Metadata.
- tests/security: the five routes in the matrix and the route coverage.
- Web unit: the history row's words and the pager's keys.
- Web e2e `artifact-viewer.spec.ts`: make through the mock, open `/a/<id>`, page through, switch versions, restore.
