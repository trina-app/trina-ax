# Flaky test: terminalOff "still off" timed out in CI

- Date (UTC): 2026-12-10 04:06
- Branch: `test/terminal-off-flaky`
- Status: done
- Version impact: none (test only)

## Goal

`tests/unit/b-terminal-files.test.ts` "still off: ..." took 5158 ms in CI shard 6/6 (run 48465272672) and hit the 5000 ms
limit. Each case built a new in-memory db (all migrations).

## Change

Build one seeded db per guest flag and reuse it (terminalOff only reads it); split the eight cases into one test each
with `test.each`. Same assertions.
