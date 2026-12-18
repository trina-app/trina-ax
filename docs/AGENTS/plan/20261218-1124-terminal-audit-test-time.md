# The terminal audit test's seven-outcome case shares one database

- Date (UTC): 2026-12-18 11:24
- Branch: `fix/terminal-audit-test-time`
- Status: done
- Where: `tests/unit/b-terminal-audit.test.ts`. Why: the test, not the code, outgrew bun's 5 s test timeout
- Version impact: none (a test only)

## Goal

The merge queue dropped #1536 twice (CI "unit tests (5/6)"): `b-terminal-audit.test.ts` › "each result the desktop
says is kept" timed out at 5000 ms. The case opens seven fresh in-memory databases, and each runs every migration
(about 0.5 s on CI, 0.55 s here). On the last green queue run of the same shard it took 3241 ms; the failing runs' runner
was about 1.5 times slower (the file's first two cases: 729 / 717 ms against 496 / 490 ms), which put it over 5 s. The
same test on origin/dev without #1536 is just as close; #1536 touches nothing it uses.

## Scope

In: `setup` takes an open database; the seven-outcome case opens one and clears `audit_log` between outcomes.
Out: making `openDb(':memory:')` itself faster (every test that opens many databases would gain; a separate change).

## Steps

1. `setup(..., { db })`; the loop shares one database.

## Decisions

None.

## Risks

None: the case checks one row per outcome as before.

## Tests

`bun test tests/unit/b-terminal-audit.test.ts` (the case: 3.86 s → 0.57 s here), `bun run check:prepush`.

## Result

As planned.
