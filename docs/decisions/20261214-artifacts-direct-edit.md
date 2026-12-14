# A document artifact's text can be edited directly in its viewer: text fields only, one version per explicit Save, AI edits wait while someone types

- Date: 2026-12-14
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-direct-edit (artifacts phase 2, "Direct text editing for documents"; design
  `docs/design/artifacts.md` §3.3, §4.2, §7, §11)
- Plan: [20261214-0203-artifacts-direct-edit](../AGENTS/plan/20261214-0203-artifacts-direct-edit.md)

- **Ask:** the owner ("gas lanjut"): phase 2 direct text editing for documents (D1–D4), slot text only, each save a
  version through the same validation as the AI, the per-artifact lock from PR 8, the pin kept, editors only. Open
  choices: the simplest safe option.
- **Rule:**
  - **What can be typed:** a heading's text, a paragraph, each bullet item, a table's header cells, cells and caption, a
    callout. The server lists them (`GET /api/artifact-docs/:id/text`, `artifacts/direct-edit.ts textFields`) with their
    paths (`blocks[3].text`, `blocks[4].rows[1][2]`), and a Save writes only at those paths: block order, heading levels,
    block types, charts, signatures, page breaks, the title and the special blocks of D2–D4 (facts, timeline, budget,
    decisions, actions, steps, RACI, revisions) are refused (400 bad_field) and stay "ask the AI". A cell that held a
    number keeps a number when the typed text is one.
  - **Save is explicit,** one new version each (`PUT …/text` with the base version and the changed fields only). No
    autosave: a version every few seconds would fill the history (kept 50) and the per-person limits, and an explicit
    Save matches "each save is a version". Ctrl/Cmd+S saves. Leaving with typed text (Cancel, the page's Back, the
    browser's Back or any other in-app navigation) leaves at once with Undo in the toast, which opens the artifact again
    in the edit mode with the text (decision 20261123-do-then-undo; no new confirm dialog); closing or reloading the tab
    gets the browser's own leave warning (ASKS `ui.artifact.directEdit.leave`).
  - **Checked like the AI's edit:** `validate.ts validateArtifact` (the schema with its control and direction character
    rule, the fit on the page, the template's rules). The problems come back per field path (`code` empty, too_long,
    control, fit or other) and show under that field; nothing is saved.
  - **Saved like the AI's edit:** `store.ts saveVersion` (the team-files write path, the folder rules or the edit grant
    decide who writes), so the file keeps its pin (the row follows the written file's inode) and is never "changed
    outside". The version is marked `direct` (migration 378), has no request words and `request_scope` 'asker' (as a
    viewer restore); the history says "직접 수정 · <name>". Audited as `artifact.direct_edit`.
  - **The lock (PR 8's, `edit-session.ts`):** while a person is in the edit mode they hold the artifact (`POST …/text/hold`,
    renewed every 20 s, ends 60 s after the last renew). Meanwhile a request from the request box waits in the queue, and
    an ordinary chat's `artifact_doc` edit or **another person's** restore is refused as busy (the holder's own are not).
    Their Save takes the lock like a restore and is refused (409 busy) while an AI edit runs; the edit view shows that one
    runs and Save waits. Save, Cancel and leaving the page end the hold, and the waiting request then runs on the newest
    version. Two people editing at once each hold it; the second Save is stale.
  - **Holds are bounded (review of #1488):** the holds of one artifact share one window: it starts with the first hold
    and all holds together block for at most 15 minutes; releasing and holding again, or another editor taking over,
    does not restart it. A new window starts only after the artifact went 5 minutes with no hold blocking. Whatever the
    holds, a waiting AI request waits behind them at most 5 minutes from when it was asked, then it runs (the holder's
    Save is then busy, then stale). A request that waited past its 20 minutes never got a turn and is refunded. When the
    renew answers that the window is over, the edit view says so ("편집 시간이 끝났어요"), keeps the text and offers Copy; Save
    still works while no AI edit runs.
  - **Stale:** a Save on a version that is no longer the newest is refused (409 stale with the newest number). The typed
    text stays on screen; "내 글 복사" copies the changed fields (named) to the clipboard and "새 버전 불러오기" loads the
    newest. No merge.
  - **Who:** the same rule as the request box: the owner, a folder writer or an edit grant; a viewer (or view grant) gets
    403 read_only, a guest 403, someone who cannot open it the 404 of a missing one. A confidential document may be
    edited directly (no AI, no request words; the version stays in its own file). Slides, dashboards and free-form pages:
    409 not_document.
  - **Limits as PR 8's:** 10 saves per person per artifact per 10 minutes and 120 a day (counted from the `direct`
    versions), and 30 tries a minute per person (a refused try lays the document out too).
  - **Phone:** the same form (plain text fields work there), Cancel and Save in the bottom bar.
- **Why:** the content model already makes typed text safe: every renderer escapes it (HTML `esc`, typst string
  literals, Word XML runs; PowerPoint is slides only, not in scope), and the same validation keeps the layout intact. A
  plain form of text fields (not contenteditable in the sandboxed page) keeps the page script-free and Tab order natural.
- **Left out:** slides and dashboards, structure edits (add, remove, move blocks), merging stale text, live co-editing
  (phase 3).
- **Tests:** `tests/unit/artifacts-direct-edit-api.test.ts` (fields, allowed paths, editor saves, viewer 403, non-reader
  404, stale, problems per field, the pin, the lock both ways, limits, escaping in HTML, typst and Word),
  `tests/security/lib/artifact-docs-cases.ts` (four routes), `web/test/e2e/artifact-direct-edit.spec.ts`.
- **Version impact:** minor (a new feature; nothing existing changes shape).
