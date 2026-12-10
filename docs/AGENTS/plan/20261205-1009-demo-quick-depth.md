# Demo snapshot: the team's default depth is 빠르게

- Date (UTC): 2026-12-05 10:09
- Branch: `demo/quick-depth-2`
- Status: done
- Where: scripts/demo/free-roam. Why: lighter answers so the demo serves more visitors (see docs/REPOSITORY-RULES.md)
- Version impact: patch, demo snapshot only

## Goal

The snapshot owner's engine settings get `defaultEffort: 'quick'` (owner-approved), so demo answers are lighter.

## Scope

In: one line in `scripts/demo/free-roam/build-snapshot.ts`.
Out: product defaults for real teams.

## Steps

1. Add `defaultEffort: 'quick'` to the updateEngines call.

## Result

Done.
