# Step lines show a wildcard inside a name as "…" ('Find files "…alary…"', not "alary")

- Date (UTC): 2026-12-05 21:15
- Branch: `fix/find-files-step-pattern`
- Status: done
- Where: shared/src/step-labels.ts. Why: the step line is built there for every surface (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a wording fix in step lines with no API change. The Chrome extension bundles
  `shared/src/step-labels.ts`, so its version gets a patch bump (`bun run chrome:bump patch`, docs/RELEASE-CI.md)

## Goal

On demo.trina.app (pre-launch walk, 12-06) the English salary question showed the step `Find files "alary"`. The AI's
real call (instance session log): `mcp__team__glob {"pattern":"**/*alary*"}`, the first letter left out so "Salary" and
"salary" both match. `globLabel` drops every wildcard, so the step read a fragment that looks like a typo. The same
happens for `*?alary*`, `*[!x]alary*`, `*[abc]ooth*`, `[^B]ooth` (grep) and `\p{L}+원`. The step should show that the
name goes on: "…alary…".

## Scope

In: glob and grep step lines (`globLabel`, `searchPatternWords`): a wildcard that touches a letter or digit, with a
letter, a digit or the end of the words on its other side, shows as "…"; any other wildcard stays a space. Glob also
drops a regular-expression flag (`(?i)`), and a pattern whose last segment is wildcards only (`**/*salary*/**`) takes
its name from the last segment with letters.
Out: the query tools (plain words), the folder part of a glob (already said as a place).

## Steps

1. Unit tests for the demo call and the other shapes (bracket classes, `?`, `*`, regex flags, kinds of file, lists).
2. `gapWords` in step-labels.ts, used by both builders.
3. `changes/find-files-step-pattern.md`, `bun run chrome:bump patch`.

## Decisions

none (a wording detail of the step line)

## Risks

Shared code read by the web, desktop, server and extension step lines; no migration, no i18n strings. Steps that read
`"배너"` now read `"…배너…"`.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/step-label*.test.ts`.

## Result

`gapWords` in `shared/src/step-labels.ts`; tests in `tests/unit/step-label-search-term.test.ts`.
