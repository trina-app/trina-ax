# Preserve skipped months in schedule descriptions (#1592)

- Date (UTC): 2027-01-01 10:36
- Branch: `fix/monthly-schedule-zone`
- Status: in progress
- Where: trina-ax/shared/src. Why: the web and server cards share the time zone conversion.
- Version impact: patch, corrects misleading monthly repeat descriptions.

## Goal

A Seoul task on the 29th at 07:15 skips February in 2027. UTC readers should see the team rule and zone so the repeat agrees with the next run.

## Scope

Change monthly descriptions when a date shift would lose skipped months. Leave execution, storage, translations and next-run timestamps unchanged.

## Steps

1. Reproduce the incorrect repeat in shared, card and web tests.
2. Use the existing team-zone fallback when the original day can be absent.
3. Verify boundary days and same-day conversions.

## Decisions

None. Follow the [monthly schedule rules](../../decisions/20261118-shared-schedules-any-frequency.md).

## Risks

Keep local times when the calendar day stays the same or both days exist every month.

## Tests

Run schedule-zone, schedule-timing and schedule-reader-zone tests, typecheck, check:i18n and check:docs.

## Result

Pending.
