# Chrome extension release: runners that exist, a Windows test on one drive (0.12.5)

- Date (UTC): 2026-12-04 05:38
- Branch: `fix/chrome-release-runners`
- Status: done
- Where: `.github/workflows/chrome-extension.yml`, `tests/unit/`. Why: the chrome-v0.12.4 run could not build (see docs/REPOSITORY-RULES.md)
- Version impact: none for the app; the extension goes 0.12.4 → 0.12.5 (patch: the tag must name a new version, the
  release pipeline was fixed, the zip is the same code)

## Goal

The run of chrome-v0.12.4 (47274393104) stopped before signing, twice:

1. `local-program` and `sign-mac` ask for `macos-14`. GitHub retired that image ("The configuration
   'macos-14-arm64-us-default' is not supported"), so the Mac jobs were cancelled with no runner.
2. `local-windows` "Install and remove for real" failed with `folder left`. The test moves LOCALAPPDATA to
   `$RUNNER_TEMP\tc` (drive D:) but TEMP stays on C:. The uninstall moves its own running exe to TEMP, which fails across
   drives, so the folder is left for the deferred clean-up and the check right after the uninstall sees it. On a real PC
   both are on C:.

## Scope

In: `macos-15` in both jobs; TEMP and TMP to `$root\tmp` in the Windows test; a unit test that fails when a workflow
asks for a macOS runner label outside an allowed list; `bun run chrome:bump patch` (0.12.5) so the next tag is new;
RELEASE-CI.md section 16 table names macos-15.
Out: the uninstall's own cross-drive case (deferred removal already handles it).

## Steps

1. Workflow: `runs-on: macos-15` (two jobs); in the Windows test make `$root\tmp` and set `$env:TEMP`, `$env:TMP`.
2. `tests/unit/workflow-macos-runners.test.ts`: every `macos-…` label in a workflow (comments left out) is on the list.
3. `bun run chrome:bump patch`.
4. Typecheck, check:prepush, chrome tests. Batch with #1057, one queue run. Tag chrome-v0.12.5.

## Decisions

none

## Risks

Only the release workflow and a test. No migration, no app code.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/chrome-ext-*.test.ts tests/unit/workflow-*.test.ts`.

## Result

Built as planned. The batch PR carries this branch and #1057.
