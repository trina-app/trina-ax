# The admin step-up TOTP replay test no longer flakes at a 30 s window edge

- Date (UTC): 2026-12-09 09:39
- Branch: `fix/totp-step-up-flake`
- Status: done
- Where: tests/unit/a-admin-mfa.test.ts only. Why: a unit test that knocked a PR out of the merge queue
- Version impact: none (a test change; no shipped code changes)

## Goal

`owners and admins step up before the team's Google data > every new sign-in ... a code is accepted once` sometimes
gets 200 where it expects 400 (merge queue run 48267572279, unit tests 4/6). The test "replays" the enrolment code by
making a code again from the clock. When the 30 s TOTP window rolls between the enrolment and the replay, that is the
next step's code, a new code the server rightly accepts.

## Scope

In: keep the exact code string that confirmed the enrolment and replay that string; also replay it after moving the
clock into the next window (one step of drift still reaches back to it), so the "used once for its whole validity
span" rule is checked on purpose. Out: server changes. `spendTotp` keeps `user_mfa.last_step` monotonic with an atomic
UPDATE, so a spent step is refused in every window that can still reach it.

## Steps

1. Save `spentCode`/`spentStep` at the enrolment confirm; replay `spentCode` in the same step and in the next one.
2. Reproduce the old failure by forcing the window roll; check the new test passes with it; run the file 30 times.
