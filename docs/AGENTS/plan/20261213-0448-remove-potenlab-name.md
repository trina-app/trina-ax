# Drop Potenlab as the company name from the app and code

- Date (UTC): 2026-12-13 04:48
- Branch: `fix/remove-potenlab-name`
- Status: in progress
- Where: web i18n, tests, comments, relay unit file. Why: owner decision 2026-12-13, the product and company is Trina
  (Trina Inc., 주식회사 트리나); Potenlab is an unrelated company (see docs/REPOSITORY-RULES.md)
- Version impact: patch, two user-visible strings lose a wrong company name; no behavior change

## Goal

Problem reports say "The Trina AX team (Potenlab) reads it." in all six languages. People should read only the
Trina AX team. No public text or comment should present Potenlab as the company, team or owner.

## Scope

In: `problemReport.who` and `teamSettings.row.problemReportsDesc` in en/es/id/ja/ko/zh; the problem-reports e2e
assertion; sample team and workspace names in unit tests ("포텐랩", "Potenlab" -> "트리나", "Trina"); two comments in
`tests/unit/web-thin-page.test.ts` that call a site "the owner's"; the relay unit's Documentation link (old repo path ->
`trina-app/trina-ax`).
Out: hostnames (`potenlab.trina.app`, `potenlab.dev`, `aipm.potenlab.dev`) and emails used as real addresses, a zsh
prompt user name in terminal fixtures, code identifiers, LICENSE/NOTICE, provenance repo paths, `docs/DECISIONS.md`.
The docs-only part went in a separate docs PR.

## Steps

1. Drop the parenthesis with the company name from the two keys in each language.
2. Update the e2e assertion to the new wording and assert the old name is gone.
3. Replace the sample names in tests, the comments, and the relay link.
4. `changes/remove-potenlab-name.md`.

## Decisions

none

## Risks

Strings only in six languages; `bun run check:i18n` keeps key parity. No migration.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:prepush`, the touched unit tests.

## Result

Filled in at the end.
