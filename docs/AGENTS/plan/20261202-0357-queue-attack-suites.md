# The merge queue runs the Linux attack suite (T1) before a change lands on dev

- Date (UTC): 2026-12-02 03:57
- Branch: `ci/queue-attack-suites`
- Status: done
- Where: `.github/workflows/ci.yml` (the workflow the queue runs) and its test `tests/unit/ci-merge-queue.test.ts`.
  Why: the queue's own CI decides what lands on dev; `dev-build.yml` is not touched.
- Version impact: none, CI only (no shipped code changes).

## Goal

The Linux attack suite (T1: bwrap, nftables, cgroups and the srt dev environment in Docker, amd64 and arm64) runs only
after a merge into dev, so a change that breaks the sandbox lands first and is found later (t1-alert opens an issue).
Run it on each queued entry instead and make the required check wait for it, so such a change is stopped in the queue.

## Scope

In:
- `linux-docker` runs on `merge_group` too (needs `scope`; skipped for a docs-only entry, like the other heavy jobs).
- The required check (`check`) needs `linux-docker`; on a queued entry both legs must pass. On other events its result
  does not change the check (as before: the push to dev, main and a release's call judge it themselves).
- No duplicate: the queue's own push to dev (mode `tested`) is the SHA the entry just passed, so T1 is not run again
  there. Any other push to dev or main, a manual run and a release's call still run it.
- Smaller cost: the T1 job restores the native programs from the existing native cache (same key as the other jobs,
  restore only, as a queued entry never saves) instead of always building them.
- tests/security: already in the queue (the unit shards run `tests/unit` and `tests/security`,
  `scripts/ci/unit-shard.ts` TEST_DIRS), so nothing is added for it.
- Docs: a new decision file; the "T1 not in the queue" lines in `docs/RELEASE-CI.md` and the merge-queue decision's
  numbers stay as history (the new decision supersedes that part).

Out: the release bundle (L19) and the install test (T2) stay post-merge only (not attack suites). `t1-alert.yml` is
not changed: it still reads T1 on a push to dev that runs it (a push past the queue), and skips runs where T1 did not
run.

## Steps

1. `ci.yml`: `linux-docker` gets `needs: scope` and the new condition; cache restore for the native programs.
2. `ci.yml` `check`: needs `linux-docker`; the script requires its success on a queued entry (not docs-only).
3. Update the comments that say the Linux jobs never hold up a queued entry; job counts per entry.
4. `tests/unit/ci-merge-queue.test.ts`: the new condition, `check`'s needs and verdicts.
5. Decision file `docs/decisions/20261202-queue-attack-suites.md`; `docs/RELEASE-CI.md` T1 lines.

## Decisions

`docs/decisions/20261202-queue-attack-suites.md` (supersedes the "Linux jobs stay on the push to dev" part of
[the merge queue decision](../../decisions/20261117-merge-queue.md)).

## Risks

- Queue time: T1 takes ~7-9 min, beside the unit shards (~15-19 min), so a queued entry is not longer when runners are
  free. The org runs 20 jobs at once and the queue builds 2 entries: each entry goes from ~10 to ~12 jobs, so with
  two entries building at once some jobs wait for a runner (worst case a few minutes).
- A flaky T1 now removes an entry from the queue (it is re-queued); before, it only opened the t1-alert issue.
- `ubuntu-24.04-arm` runners must be available for `merge_group` runs (they already run on push).

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/ci-merge-queue.test.ts tests/unit/workflow-permissions.test.ts`,
YAML parse of `ci.yml`.

## Result

Built as planned. `linux-docker` runs on `merge_group` (needs `scope`; not docs-only, not in mode `tested`), restores
the native cache, and the required check needs it and requires its success on a queued entry only. tests/security was
already in the queue's unit shards. `t1-alert.yml` and `dev-build.yml` are unchanged. Decision:
`docs/decisions/20261202-queue-attack-suites.md`.
