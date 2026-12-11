# Make the download descriptor test deterministic

- Date (UTC): 2026-12-11 20:02
- Branch: `fix/download-descriptor-flake`
- Status: done
- Where: tests/unit and server/src/team-files/download.ts (a counter for tests). Why: the test failed twice in the dev merge queue
- Version impact: none (a test and a counter that only tests read; nothing a user sees changes)

## Goal

`tests/unit/download-checked-descriptor.test.ts` "an answer without a body, a refused one and a body that was read
leave nothing open" failed in the merge queue at `expect(lentDescriptors()).toBe(lent)` (expected 50, got 28; expected
26, got 23). It should pass every time and still catch a leaked descriptor.

## Cause

`lentDescriptors()` is a module-wide count of descriptors lent to sendfile bodies; each is given back `LEND_MS`
(30 s) after it was lent. On Linux (`SENDFILE`) earlier downloads lend descriptors: earlier tests of this file and
every other test file in the same CI shard (one `bun test` process, one module). When their 30 s run out while this
test's 40 rounds run, the count goes down, so "the same count as before the rounds" fails. Not a product race: the
product closes each lent descriptor once, on time.

## Steps

1. download.ts: a second counter, `lendsMade()`, that only goes up (every lend), next to `lentDescriptors()`.
2. The test checks that the rounds lent nothing (`lendsMade()` unchanged), which other tests' timers cannot change,
   and keeps the open-descriptor check. The "borrows one descriptor" test checks `lendsMade()` + 1 too.
3. Prove it: the old check fails at once with a short `LEND_MS` locally; the new one passes; 30 runs in a loop.

## Decisions

none

## Risks

None for users; the counter is read only by tests.

## Tests

`bun run typecheck`, `bun run check:prepush`, the test file 30 times on Bun 1.3.12.

## Result

Built as planned. A lend made right before the rounds with `LEND_MS` set to 5 ms locally made the old check fail
every time (expected 1, got 0) and the new one pass; a lend inside the rounds still fails the new check (expected 0,
got 40). The file passed 30 runs in a row on Bun 1.3.12.
