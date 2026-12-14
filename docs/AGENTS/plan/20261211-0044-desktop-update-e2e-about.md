# Desktop update e2e: Download opens Settings > About

- Date (UTC): 2026-12-11 00:44
- Branch: `fix/desktop-update-e2e-about`
- Status: done
- Where: desktop/e2e. Why: keep the Desktop workflow green (see docs/REPOSITORY-RULES.md)
- Version impact: none, test-only

## Goal

716691dd3a made the Mac app's update "Download" button open `/settings/about` (the Apps and about page). `desktop/e2e/update.spec.ts`
still expects `/settings/apps`, so every dev Desktop run fails.

## Scope

In: the expected URL and the wording in update.spec.ts. Out: app code (the new target is intended).

## Steps

1. Change the expectation and comments to `/settings/about`.
2. Run typecheck, check:prepush, and the spec locally if practical.

## Decisions

none

## Risks

None; test only.

## Tests

`bun run typecheck`, `bun run check:prepush`, desktop e2e update.spec.ts.

## Result

Test-only: update.spec.ts now expects /settings/about. typecheck and check:prepush pass; desktop e2e not run locally (needs Electron build; CI Desktop workflow covers it).
