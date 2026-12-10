# Chrome: the AI's tab title mark is always "[Trina] "

- Date (UTC): 2026-12-10 05:21
- Branch: `fix/chrome-title-mark-plain`
- Status: done
- Where: chrome-extension/src. Why: the mark lives in the extension (see docs/REPOSITORY-RULES.md)
- Version impact: patch, extension 0.16.9 → 0.16.10 (dev; last released 0.16.2): a shorter title prefix, no new feature, no format change

## Goal

The owner (2026-12-10): "[Trina|<profile name>] " in the AI's tab titles is too long. The mark is always "[Trina] ",
never with a profile name. Chrome's Window menu still shows which windows are the AI's.

## Scope

In: `title-mark.ts` makes one fixed mark; the profile-name code (markName, oneProfile, markNameClean, the worker's
name source, the `titleMark` worker message the wake window asked) is removed. The wake window sets its own title from
the fixed mark. `stripMark` still removes the old "[Trina|anything] " form, so tabs and history marked by 0.15.0–0.16.9 never
reach the AI or the server with it. Unit and e2e tests, DEVELOPING.md, a decision file superseding the name part of
plan 20261209-0806-chrome-trina-title-prefix.md, `changes/chrome-title-mark-plain.md`, `bun run chrome:bump patch`.

Out: anything else about the mark (when it is put on, the page script, the lease).

## Steps

1. title-mark.ts: `TITLE_MARK = "[Trina] "`; MARK_SOURCE keeps the old named form; drop the name helpers.
2. worker.ts: drop the name source and the titleMark message. pair.ts: the wake title from TITLE_MARK.
3. Tests: unit (fixed mark, old form stripped from titles, tool results, history); e2e expects "[Trina] ".
4. Docs, decision, changes file, version bump.

## Decisions

`docs/decisions/20261210-chrome-title-mark-plain.md` (supersedes the name part of the 2026-12-09 plan).

## Risks

Old marked titles: covered by keeping the old pattern in MARK_SOURCE. No migration, no server change.

## Tests

`bun run typecheck`, `bun test tests/unit/chrome-ext*`, `bun run check:prepush`, `bun chrome-extension/build.ts &&
bun test ./tests/e2e/chrome-title-mark.test.ts`.

## Result

Built as planned. `TITLE_MARK` is the one mark; `markedTitle` takes no prefix. The wake window sets its title from
`TITLE_MARK` at once (no worker message, no retry). The bump script made 0.16.10 (dev was at 0.16.9, released 0.16.2)
and moved the unreleased 0.16.9 protocol file to 0.16.10. Tests: typecheck, check:prepush, 613 chrome unit tests, the
title-mark e2e in real Chromium (a labelled linked profile gets "[Trina] ").
