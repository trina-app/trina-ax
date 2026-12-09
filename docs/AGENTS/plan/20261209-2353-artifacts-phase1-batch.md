# Artifacts phase 1 batch: share, exports, templates, picker, AI edit, free-form

- Date (UTC): 2026-12-09 23:53
- Branch: `batch/20261210a`
- Status: in progress
- Where: `server/src/artifacts/`, `web/src/pages/ArtifactView.tsx`, `web/src/components/artifacts/`. Why: the seven
  reviewed artifact PRs touch the same files, so they go to `dev` as one batch (see docs/REPOSITORY-RULES.md).
- Version impact: minor, new user-facing features (sharing, exports, templates, AI edit, free-form pages).

## Goal

Land the seven reviewed artifact PRs (#1323 share, #1317 exports, #1318 D1/B1, #1324 template picker, #1325 five
templates, #1328 AI edit, #1327 free-form) together, and fix the visual bugs that showed when they were tested
together.

## Scope

In:

- Merge the seven PR heads in that order and resolve their conflicts once.
- Fixes the combination needs: the `page` kind in the template picker, and an S2 picker preview.
- Visual fixes: the phone viewer header (title gets priority, actions move to an overflow menu), B1/B2 dashboards
  at phone width, the D2 cover title at phone width, Korean text in DOCX without Pretendard, the artifact extension
  in the share dialog title, the free-form download on phone, the free-form dark background, the history row
  highlight after a restore, and the viewer polling `/edits` and `/versions` after a 404.
- The AI edit "done" reply follows the editor's language.

Out: new features; the `changes/` files of the seven PRs stay as they are.

## Steps

1. Merge the seven heads; resolve conflicts (see the PR body for each resolution).
2. Fix typecheck and the picker test; re-record the prompt pins; regenerate the API docs.
3. Fix the visual bugs listed above.
4. Run typecheck, prepush, docs, i18n, migrations, chrome checks, the full `tests/unit`, every `tests/security`
   suite, web unit tests and the artifact web e2e.
5. Take before/after screenshots with the web mock harness.

## Decisions

None.

## Risks

- Migrations 372, 373 and 374 come from three PRs; they must stay unique and above 371 (highest on `dev`).
- Phone and desktop layouts of the viewer header change; checked at 390 and 1440, light and dark.
- New UI strings go through the i18n table in the five app languages.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`, `bun run check:migrations`,
`bun run chrome:check`, full `tests/unit`, each `tests/security` suite, web unit tests, artifact web e2e specs.

## Result

Filled in at the end.
