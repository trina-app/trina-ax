# Release workflow: the manual run's windows input takes yes and no

- Date (UTC): 2026-12-04 03:32
- Branch: `fix/release-windows-input-quoting`
- Status: done
- Where: .github/workflows/release.yml, tests/unit. Why: the release workflow's manual input is CI (see docs/REPOSITORY-RULES.md)
- Version impact: none (CI workflow and a test; nothing in the product changes)

## Goal

A manual Release run must be able to say `windows: no` (or `yes`), as docs/RELEASE-CI.md 11장 says. GitHub reads
workflow YAML with YAML 1.1 rules, so `options: [tag, yes, no]` became tag/true/false: `no` was refused (422) and
`false` stopped windows-cadence.ts. v0.37.0 could not be re-run without Windows and went out as 0.37.1.

## Scope

In: quote the two options; a unit test that refuses a bare YAML 1.1 boolean word as a choice option in any workflow.
Out: nothing else in release.yml.

## Steps

1. `options: [tag, 'yes', 'no']` in release.yml.
2. tests/unit/workflow-choice-options.test.ts reads each option's raw token (Bun.YAML is YAML 1.2 and reads them as strings).

## Decisions

none

## Risks

release.yml changes reach releases only through main (the next release PR). The options keep the same words.

## Tests

`bun test tests/unit/workflow-choice-options.test.ts` (fails on the old file, passes on the new one), `bun run typecheck`.

## Result

Built as planned.
