# The merge queue runs the Linux attack suite (T1); the required check waits for it

- Date: 2026-12-02
- Status: accepted
- Supersedes: the "Linux attack suite, release bundle and install test stay on the push to dev" part of
  [dev takes pull requests through a merge queue](20261117-merge-queue.md) (for T1 only)
- Branch: ci/queue-attack-suites (security fix B, asked by the owner)

- **Ask:** the attack test suites ran only after a merge into dev, so a change that broke the sandbox landed first and
  was found later (t1-alert's issue, or a held-up release). Run them in the merge queue so such a change is stopped
  before it lands, with as little extra queue time as possible.
- **Rule:** `ci.yml`'s `linux-docker` job (T1: bwrap, nftables, cgroups, the srt dev environment, prune and roll-back,
  in Docker, amd64 and arm64) runs on each queued entry (`merge_group`), except a docs-only entry. The required check
  "typecheck, native, unit, fast fuzz, web, relay" needs it, and on a queued entry passes only when both legs passed. On
  other events T1's result is not part of the required check (as before). The queue's own push to dev (mode `tested`,
  the SHA that just passed) does not run T1 again; any other push to dev or main, a manual run and a release's test run
  still run it. `tests/security` was already in the queue: the unit shards run `tests/unit` and `tests/security`
  (`scripts/ci/unit-shard.ts` TEST_DIRS), so nothing was added for it.
- **Queue time:** T1 takes ~7-9 minutes (dev pushes, 2026-12-01/02), the unit shards ~15-19, all starting after the
  `scope` job: on free runners an entry takes no longer. T1 restores the native programs from the cache the other jobs
  use (restore only) instead of building them. Each entry now needs 12 jobs instead of 10, and the queue builds 2
  entries on the org's 20 concurrent jobs; the post-merge push runs two Linux jobs fewer than before (T1 no longer
  runs there), which gives back part of that.
- **Left out:** the release bundle (L19) and the install test (T2) stay on the push to dev (they build and install,
  they are not attack suites, and T2 needs ~20 minutes on a VM runner). `t1-alert.yml` is unchanged: it reads T1 on a
  dev push that runs it and skips runs where T1 did not run, so its issue now opens only for a push past the queue.
- **Tests:** `tests/unit/ci-merge-queue.test.ts` (the job condition, the check's needs and its verdicts on a queued
  entry and on other events).
- **Version impact:** none (CI only).
