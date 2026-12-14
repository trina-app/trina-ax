# Artifacts phase 2: direct text editing for documents (slot text only)

- Date (UTC): 2026-12-14 02:03
- Branch: `feat/artifacts-direct-edit`
- Status: done
- Where: trina-ax `server/src/artifacts/`, `shared/src/api/artifact-docs.ts`, `web/src/pages/ArtifactView.tsx`. Why: the
  artifact viewer and its store live there (docs/design/artifacts.md §11, phase 2 "Direct text editing for documents").
- Version impact: minor, a new feature (a new edit mode and four new routes; nothing existing changes shape).

## Goal

An editor of a document artifact (`.tdoc`, templates D1–D4) can fix a typo or reword a paragraph without asking the
AI: Edit in the viewer header turns the page into its text fields, Save makes a new version. Layout, structure,
pictures and charts stay "ask the AI".

## Scope

In:
- Editable: heading text, paragraph text, bullet items, table header cells, table cells and caption, callout text.
  Not editable here: block order, adding or removing blocks, heading levels, charts, signatures, pagebreaks, and the
  special blocks of D2–D4 (facts, timeline, budget, decisions, actions, steps, raci, revisions). They show in the edit
  view as a grey "ask the AI" placeholder, in their place.
- Each Save is one version through `store.ts saveVersion` and `validate.ts validateArtifact` (schema, fit, control and
  direction characters), as the AI's edits. Problems come back per field path and show under that field.
- History says "직접 수정 · <name>" (a `direct` mark on the version row, migration 378). No request words;
  `request_scope` 'asker', as a viewer restore.
- Locking with #1328's per-artifact lock (`edit-session.ts`): an **edit hold** while the person is in edit mode (renewed
  every 20 s, gone 60 s after the last renew, at most 15 minutes) makes AI edits from the request box wait in the
  queue, and a chat's `artifact_doc` edit or another person's restore is refused as busy. An AI edit already running
  shows in the edit view and Save waits for it. Saving on an old base: 409 stale, the person can copy their text, no
  merge.
- Explicit Save (no autosave): one version per Save, the same as an AI edit; autosave would make a version every few
  seconds and fill the 50-version history.
- The pin: the save goes through `saveVersion` (the team-files write path), which re-pins the row to the new inode, so
  the artifact never reads as "changed outside".
- Security: editors only (403 read_only for a viewer or view grant, 404 for a non-reader, 403 guest); the text goes
  into the same content model, so every renderer escapes it as it escapes the AI's (HTML, PDF via typst, Word).
  Limits as PR 8's: 10 saves per person per artifact per 10 minutes, 120 a day; 30 save attempts a minute.
- Routes: `GET /api/artifact-docs/:id/text`, `PUT /api/artifact-docs/:id/text`, `POST/DELETE
  /api/artifact-docs/:id/text/hold`. Security matrix cases, features.ts entry, API reference regenerated.
- UI: Edit / Cancel / Save in the header, Tab between fields (DOM order), Ctrl/Cmd+S. Unsaved text: the browser's own
  leave warning; Cancel and the page's Back leave at once with Undo in the toast (do-then-undo, no new confirm dialog). Strings in all six languages. Phone: the same form
  (plain inputs work there).

Out: slides and dashboards, structure edits, live co-editing (phase 3), a merge of stale text.

## Steps

1. Migration 378 `artifact_doc_versions.direct`; `store.ts saveVersion` takes `direct`.
2. `server/src/artifacts/direct-edit.ts`: the text fields of a document, applying edits to allowed paths only, the
   hold, the limits.
3. `edit-session.ts`: the hold joins the lock (pump waits, `editBusy` refuses others, a person's save takes the lock).
4. `http.ts` + routes + shared contract; versions say `direct`.
5. Web: `components/DocTextEditor.tsx`, ArtifactView header, history line, i18n in six languages.
6. Tests: unit/API (editor saves, viewer 403, non-reader 404, stale, lock both ways, overflow and control problems,
   the pin, escaping in exports), tests/security cases, web e2e (edit D1, save, v+1, restore).
7. Decision file, changes note, docs:api, screenshots.

## Decisions

- docs/decisions/20261214-artifacts-direct-edit.md

## Result

- Server: `artifacts/direct-edit.ts` (fields, allowed paths, problem codes, limits), the hold in `edit-session.ts`
  (pump waits, `editBusy` refuses others, `withDirectSaveLock`), four routes in `http.ts` / `routes/artifact-docs.ts`,
  `saveVersion({ direct })` and migration 378. Versions say `direct`.
- Web: `components/DocTextEditor.tsx`, the edit mode in `pages/ArtifactView.tsx` (header buttons, phone bottom bar,
  AI-running and stale notes, Copy my text, Undo after Cancel/Back), strings in six languages.
- Changed from the plan: the "discard unsaved text?" dialog became leave-at-once with Undo (the web's confirm budget,
  decision 20261123-do-then-undo); the browser's leave warning stays (ASKS `ui.artifact.directEdit.leave`).
- Tests: `tests/unit/artifacts-direct-edit-api.test.ts` (18), `web/test/unit/artifact-direct-edit.test.ts`,
  `web/test/e2e/artifact-direct-edit.spec.ts` (3), security matrix cases for the four routes, AI scenario CHT-26.
- Review of #1488: holds of one artifact share one 15-minute window that a release or another editor does not restart
  (5-minute cool-down before a new one); a waiting AI request runs after at most 5 minutes whatever the holds, and a
  timed-out one is refunded; the holder's own chat edit or restore is not refused by their own hold; any in-app
  navigation with typed text leaves with Undo; the client shows when the hold ran out and keeps the text; a reload in the
  renew timer never overwrites typing.
