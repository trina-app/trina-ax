# Artifact comments and templates: six small fixes from the 12-14 QA walk

- Date (UTC): 2026-12-14 12:43
- Branch: `fix/artifact-comment-polish`
- Status: done
- Where: server/src/artifacts (C), web/src (artifact viewer, comments, template picker), web/src/i18n. Why: minor
  issues found in today's QA walk of artifact comments, direct edit and team templates.
- Version impact: patch. These are bug fixes and wording changes with no new feature and no API break.

## Goal

People see plain words where the app showed internal keys or a stale message, and an applied comment cannot be applied
twice.

## Scope

In:
1. Comment anchors (the block picker and each comment's "where" line) show the block's own words, never its field name
   ("title · 지난주 요약" becomes "지난주 요약"). A block with no words shows "블록 N" in the picker and "블록" in the
   comment's header. Rows already saved in the old `key · words` form are shown the new way too, because the labels
   are stored as before and changed only when read.
2. Direct edit: a successful save replaces the red "couldn't save" toast. All the save toasts share one toast group.
3. Comment mentions: people the artifact is not shared with are listed after the others, dimmed, with "아직 공유 안 됨".
   Sending still refuses them, on the client and on the server.
4. The template proposal toast no longer repeats "관리자". It now says the team can use the template once an owner or
   admin publishes it, in all 6 languages.
5. "AI에게 반영 요청" is hidden on a comment whose AI edit is done. The server refuses a second apply with 409
   `already_done`. A failed apply can still be retried.
6. The template picker shows a word for every built-in layout. Missing until now: big-number, comparison, burndown,
   tasks and milestones. A layout with no word is left out instead of showing its key.

Out: renaming anything else in the comment API. No new migration.

## Steps

1. Server: `comments.ts` gets a function that turns a stored label into the shown words, used in `blocksOf` output and
   `view`. `applyComment` refuses a done edit.
2. Web: ArtifactComments (fallback labels, hide apply when done, the new refusal text, mention marking),
   useMentionMenu (optional marked people), ArtifactView (toast group), TemplatePicker (layout words), i18n x6.
3. Tests: server unit tests (labels, a second apply refused), web unit tests (picker layout words cover every built-in
   layout, the mention menu marks and orders, the toast group replaces).

## Decisions

none

## Risks

The API's `slotLabel` and `blocks[].label` now carry the words only. No client but ours reads them. Six languages.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/c-artifact-comments.test.ts`, the web unit tests for
the changed components, and `bun run check:i18n`.

## Result

Built as planned. Labels are stored as before and changed only when read (shownLabel), so no migration was needed. The
picker's layout words moved to web/src/lib/templateLayouts.ts so a root unit test can check them against S1, S2, S3, B1
and B2. An independent review found no must-fix or should-fix issues. Two nits were fixed: the comments reload after an
"already applied" refusal, and the Indonesian "applying" text no longer matches "applied".
