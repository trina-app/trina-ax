# Launch QA: three small Admin UI fixes (Plugins badge, Sign-in methods spacing, Usage line)

- Date (UTC): 2026-12-07 15:15
- Branch: `fix/launch-qa-ui-polish`
- Status: done
- Where: web/src/pages/admin. Why: launch-QA findings w24, w28, w29 for 0.44.1 (see docs/REPOSITORY-RULES.md)
- Version impact: patch, visual fixes on three Admin pages; no API or data change

## Goal

Three things an admin noticed in launch QA:

1. Admin › Plugins shows a "Recommended" (추천) badge on HWP Preview in a Korean workspace. We do not recommend
   plugins; the badge says nothing useful. It came from the catalog's `recommendedFor: { locales: ["ko"] }`.
2. Admin › Sign-in methods is cramped: the status line, "Learn more" and the domains field sit on top of each other.
3. Admin › Usage cuts its line under the title to one line with "More"; it says how to read the numbers (time zone,
   as-of time) and should be read in full.

## Scope

In:
- Plugins: remove the badge from the card and the plugin's page, and its hint line; drop the two unused strings.
- Sign-in methods: "Learn more" follows the status line; space between the row's lines and the domains / Try it block.
- AdminPageHeader: a `wrapDesc` option (the line wraps in full, Korean wraps by word); Usage uses it.

Out:
- The server's `recommended` field and the catalog's `recommendedFor` stay (API and signed catalog untouched); the
  web no longer shows them.
- Usage's cost note at the bottom keeps its one line with More (on purpose, my-usage.spec.ts).

## Steps

1. Screenshots before: 1440 and 390, light and dark, mock server.
2. The three fixes; update web/test/e2e/plugins.spec.ts (no badge).
3. Screenshots after; typecheck, check:prepush, plugins / sign-in-methods / usage e2e.

## Decisions

none

## Result

Done as planned. Plugins: no badge on the card or the plugin's page (strings removed, e2e asserts none). Sign-in
methods: "Learn more" on the status line, \`mt-5 space-y-5\` above and between the domains and Try it, the domains hint
wraps by word. Usage: \`AdminPageHeader wrapDesc\`, the line wraps in full on a computer and a phone. Checked at 1440
and 390, light and dark, against the mock server; plugins, sign-in-methods, my-usage and usage-console e2e pass.
