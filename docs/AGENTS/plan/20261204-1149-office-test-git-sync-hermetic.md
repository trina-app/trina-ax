# Office installer test "git for project sync" and attack-suite S-4: stop the merge-queue timeouts

- Date (UTC): 2026-12-04 11:49
- Branch: `fix/office-test-git-sync-hermetic`
- Status: done
- Where: `tests/unit/` only. Why: two tests time out on CI and fail merge-queue runs (see docs/REPOSITORY-RULES.md)
- Version impact: none, tests only

## Goal

The merge queue fails on `tests/unit/office.test.ts` "git for project sync" (7 s on unit shard 6/6, limit 5 s) and, in
the Linux attack suite, on `tests/unit/proxy-credentials.test.ts` S-4 (5.07 s) and then S-6.

Root causes:

- "git for project sync" runs no git and touches no network. It ran the whole `office-install.sh --check-only` four
  times (one per git case); each run starts the bundled bun 3-4 times (configure, claude-mcp check, check-ports,
  desktop dry run) on the office CLI's TypeScript, about 1.5 s per run on a CI runner.
- S-4 sends 1,000 real requests through the model proxy: about 1.5 s on a Mac, past 5 s in the attack suite's Docker
  run. When it timed out, its requests kept running into S-6, which then found them in `seen` and failed too.
- On a Mac with a real office installation, two other check-only tests saw that Mac's own LaunchAgent through the real
  `launchctl` ("in use by this installation's running agent") and failed.

## Scope

In: the git test runs the installer's own git block for the four cases, plus one whole check-only run with no git;
the dry-path tests get a `launchctl` that knows no agent; S-4 gets a 30 s limit (bounded work: 20 rounds of 50).
Out: no change to the installer or the proxy.

## Steps

1. Office test: cut the lines under `# ---- git for project sync` out of the bundled `office-install.sh` and run them
   with bash for each case; one whole `--check-only --no-desktop` run with the exit-69 stub.
2. Office test `run`: put a `launchctl` that exits 113 first on PATH.
3. S-4: explicit 30 s test limit.

## Decisions

none

## Risks

None for the product: tests only. The git test still runs the shipped script's own lines, and a change that makes
missing git stop the installer still fails it (checked by turning `say` into `die` there).

## Tests

`tests/unit/office.test.ts` 20 runs in a row, `tests/unit/proxy-credentials.test.ts`, `bun run typecheck`,
`bun run check:prepush`.

## Result

As planned. The git test went from about 3.7 s to under 1 s here; 20 of 20 runs of the office test file pass.
