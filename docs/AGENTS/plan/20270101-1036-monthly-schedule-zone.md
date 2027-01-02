# Preserve skipped months in schedule descriptions (#1592)

- Date (UTC): 2027-01-01 10:36
- Branch: `fix/monthly-schedule-zone`
- Status: done
- Where: trina-ax/shared/src, web/src and server/src/tools. Why: the web and server cards share the time zone conversion.
- Version impact: patch, corrects misleading monthly repeat descriptions.

## Goal

A Seoul task on the 29th at 07:15 skips February in 2027. UTC readers should see the team rule and zone so the repeat agrees with the next run.

## Scope

Show the team's schedule when the local date would imply extra runs. Leave execution, storage, translations and next-run timestamps unchanged.

## Steps

1. Reproduce the incorrect repeat in shared, card and web tests.
2. Use the existing team-zone fallback when the original day can be absent.
3. Verify boundary days and same-day conversions.
4. In the Scheduled list, name the team's time zone whenever the repeat cannot be expressed in the reader's time zone. Keep ordinary local times free of extra labels.
5. Let team-time repeats wrap on narrow cards and check the label in Chromium.
6. Keep the repeat and next run in their respective zones in schedule_create and schedule_list results. Preserve the original instructions for exact conversions and test both paths.

## Decisions

None. Follow the [monthly schedule rules](../../decisions/20261118-shared-schedules-any-frequency.md).

## Risks

Keep local times when the calendar day stays the same or both days exist every month.

## Tests

Run the server schedule and viewer-zone tests, the web schedule tests and the Chromium schedule notification tests. Check types, translations and docs.

## Result

The task now shows the 29th at 07:15 Seoul time. In Chromium set to UTC, ScheduleView showed the next run on March 28 at 22:15. Server tests cover February in both 2027 and 2028. The list kept the team zone visible across six languages at 320, 360, 640 and 960 pixels. Both schedule tools label the repeat as Seoul time and the next run as UTC for this example. For a daily 11:00 Seoul task viewed in Jakarta, the same test confirmed the original 09:00 instructions on both the base revision and the fix.
