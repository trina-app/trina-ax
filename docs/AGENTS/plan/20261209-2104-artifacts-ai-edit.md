# Artifacts phase 1, PR 8: editing through the AI (edit session, lock and queue, limits, the §6.4 scope rule)

- Date (UTC): 2026-12-09 21:04
- Branch: `feat/artifacts-ai-edit` (stacked on `feat/artifacts-share` #1323)
- Status: done
- Where: server/migrations (373), server/src/artifacts/ (a new `edit-session.ts`, the tool's session scope in
  `tool.ts`, `store.ts` saveVersion's scope), server/src/chat/ (the restricted edit-session run: turn.ts, tools.ts,
  internal-chats.ts), the artifact-docs routes and contract, web/src/pages/ArtifactView.tsx, the i18n tables, the mock
  team server. Why: the artifacts design (PR #1300, `docs/design/artifacts.md` §6.4, §7, §10.5, §11 PR 8)
- Version impact: minor. A new way to change an artifact (the viewer's 수정 요청 box) and new routes; nothing changes
  for chats.

## Goal

Someone who can edit an artifact (its creator, someone the folder rules let write it, someone with an edit grant) types
a change in the viewer's **수정 요청** box. The AI makes it as a new version, named after them, while the artifact stays
open. Viewers see the history but never the box. The AI's turn runs with the **editor's** rights only: it never sees the
creator's chat, memories or files.

## Decisions (owner: "use the doc's proposals")

- **A separate edit session, not inline in any chat** (§6.4: "runs in a small artifact edit session, not inside Ann's
  chat"). Each request is a new private chat of the editor, marked in `artifact_edit_requests` (migration 373), hidden
  from the chat list (`chat/internal-chats.ts`), and every turn in it is **restricted**: no team rules, skills,
  memories, project, attachments, browser, sub-agents, web search, connections or cards. Its only tool is
  `artifact_doc`, and the tool itself only allows `read` and `edit` of that one artifact. The always-listed file tools
  are refused. The editor pays for it (their engine and budget, §7.4). When the request ends, the chat is purged, like
  a skill share's judge chat. The request, the AI's short reply and the result version stay on the request row.
- **Through a grant** the session reads the artifact as its keeper. Every picture the editor cannot open is masked, and
  the path is never shown. Writes go through the keeper-write path (`saveVersion` with `grants`: only that file, pinned
  by inode and birth time, checked against the current hash). New pictures are grounded with the editor's rights.
- **The request words** are the editor's typed text, not the AI's. They are stored with `request_scope` `all`, because
  the box belongs to the artifact and everyone who opens it sees the history, or `asker` for a confidential artifact.
- **Lock and queue (§7.2):** one running edit per artifact. Up to 3 more wait in order, each on the newest version. A
  person's restore takes the same lock, and while an edit runs or one is waiting its turn it answers 409 `busy`. A
  queued request starts once the lock is free. The cap per edit is 3 minutes, then the turn is stopped and the request
  fails with `timeout`.
- **Limits (§7.4, Q5):** 10 requests per person per artifact per 10 minutes, 120 per person per day, and 30 per artifact
  (everyone) per 10 minutes. These are counted from the rows, so a restart does not reset them.

## Scope

In:

- Migration 373 `artifact_edit_requests`.
- `POST /api/artifact-docs/:id/edits` (start or queue) and `GET /api/artifact-docs/:id/edits` (the running and
  waiting requests, plus the caller's own recent ones). A viewer gets 403 `read_only`, a guest 403 `guest`, someone
  who can't open the artifact 404.
- The `artifact_doc` tool in an edit session honours grants (with masking), keeps to its one artifact and
  `read`/`edit`.
- The viewer: the 수정 요청 box for editors, with "running" and "queued" lines and a new version that appears when it is
  saved (it polls while a request is active). On a phone it's a 수정 요청 button that opens a bottom sheet.
- Security matrix entries, route coverage, the API docs regenerated.

Out: realtime `artifactDoc.updated` (the viewer polls while a request is active). "채팅에서 계속" (continue in a chat of
one's own). Cancelling a queued request. Number grounding (validate.ts TODO).

## Steps

1. Migration 373 and `server/src/artifacts/edit-session.ts`: the request rows, lock, queue, limits, settle, timeout.
2. The restricted run in chat/turn.ts and tools.ts, its system prompt, the internal-chat mark.
3. The tool's session scope (`tool.ts`): grants, masking, one artifact, read and edit only, the typed request words.
4. Restore takes the lock.
5. Routes, contract, security cases, API docs.
6. Web: the edit box, states, phone sheet, i18n (6 languages), the mock, unit tests and e2e.
7. Tests: API and unit (the owner, a folder writer, a grant editor; view grant and guest refused; lock and queue; limits;
   restore lock; stale; masking), the §6.4 leak test end to end with the fake engine, tests/security.

## Risks

- Migration number: dev has 370 and 371, #1323 has 372, and no open PR uses 373.
- The scope rule is the main risk. The tool checks the session itself (turn → chat → request row), so it doesn't rely on
  the turn layer alone.
- The UI needs the owner's visual review before the queue.

## Tests

`tests/unit/artifacts-ai-edit-api.test.ts` (routes, lock, queue, limits, restore, masking, stale),
`tests/unit/artifacts-ai-edit-leak.test.ts` (fake engine, end to end), `web/test/unit/artifact-edit-box.test.tsx`,
`web/test/e2e/artifact-ai-edit.spec.ts`, and the security matrix.

## Result

Built as planned, with one change from the first draft: on a phone the side column became a bottom bar with
[수정 요청] and [기록], as §10.5 asks, instead of a header button, because the header ran past 390 px.

- Migration 373 adds `artifact_edit_requests`. `server/src/artifacts/edit-session.ts` holds the queue, lock, limits,
  settling and timeout. The tool's session scope is `tool.ts` `runInSession`. The restricted run is wired in
  `chat/turn.ts` and `chat/tools.ts`.
- Routes: `GET`/`POST /api/artifact-docs/:id/edits`, plus security matrix cases and regenerated API docs.
- The session's tools are exactly `artifact_doc` plus the refused file tools (`read`, `write`, `edit`, `glob`, `grep`,
  `list`). The tool descriptions are unchanged, so the prompt pins pass as they are.
- Tests: `tests/unit/artifacts-ai-edit-api.test.ts` (15) and `tests/unit/artifacts-ai-edit-leak.test.ts` (6, fake engine
  end to end), `web/test/unit/artifact-edit-box.test.tsx` (5), and `web/test/e2e/artifact-ai-edit.spec.ts`. All 95
  `tests/security` suites were run one at a time.
