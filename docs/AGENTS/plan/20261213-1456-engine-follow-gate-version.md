# Engine follow: each gate leg tests only its own engine's version

- Date (UTC): 2026-12-13 14:56
- Branch: `fix/engine-follow-gate-version`
- Status: done
- Where: `.github/workflows/engine-follow.yml`, `tests/unit/engine-follow.test.ts`. Why: CI only (see docs/REPOSITORY-RULES.md)
- Version impact: none, CI only; nothing ships to users

## Goal

`Gate (claude)` fails on every day that only Codex has a newer release (runs 49091382080, 48967874339, 48768795012:
`downloads.claude.ai/claude-code-releases/0.177.4/manifest.json: HTTP 404`). The gate's
`VERSION: ${{ matrix.engine == 'claude' && needs.check.outputs.claude || needs.check.outputs.codex }}` is not a
ternary: an empty Claude output is falsy and the expression falls through to the Codex version. The Claude leg should
have skipped its steps (`env.VERSION == ''`).

## Scope

In: give each matrix leg its own version through `strategy.matrix.include` (`{engine, version}` from
`needs.check.outputs`), `VERSION: ${{ matrix.version }}`; check every other `a && b || c` in the workflow for a
possibly-empty `b`; a unit test that fails on the old form.
Out: any other workflow (dev-build.yml is never touched).

## Steps

1. Matrix `include` with `engine` and `version` per leg; `VERSION` from `matrix.version`.
2. Audit the other `&& ... ||` expressions (`TARGET_REF`, `DRY_RUN`: their middle is a non-empty literal, so they are safe;
   the bump and report jobs read `CLAUDE_V`/`CODEX_V` directly).
3. Test: each leg's version comes only from its own engine's output, and no expression in the file has an
   `&& <non-literal> ||` fallthrough.

## Decisions

none

## Risks

None outside the workflow. An empty `version` in a matrix include stays an empty string, so the leg skips as meant.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/engine-follow.test.ts tests/unit/workflow-permissions.test.ts`,
`actionlint .github/workflows/engine-follow.yml`.

## Result

The gate matrix is `include: [{engine: claude, version: needs.check.outputs.claude}, {engine: codex, version: needs.check.outputs.codex}]`
and `VERSION: ${{ matrix.version }}`. The only other `&& … ||` expressions (`TARGET_REF`, `DRY_RUN`) have a non-empty
literal in the middle and are safe; the bump and report jobs read each output directly. New test in
`tests/unit/engine-follow.test.ts` fails on the old expression. As planned; PR into `dev`.
