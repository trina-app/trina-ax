# Free-roam chips clear Home's draft; Activity: no double "@", faces with photos

- Date (UTC): 2026-12-07 16:13
- Branch: `fix/demo-chips-activity-mentions`
- Status: done
- Where: web (components/demo/FreeRoam.tsx, pages/Activity.tsx, components/settings/RoomNoticeRow.tsx). Why: demo QA 12-07 (see docs/REPOSITORY-RULES.md)
- Version impact: patch: three small display fixes, nothing new

## Goal

Three things a demo visitor saw: after a skill's "Use" (Team skills) put "/social-posts" in Home's box, a suggestion
chip sent its own question and "/social-posts" stayed in the box; Activity's mention rows read "@ @이미나" (an "@" mark in
front of a line that starts with the mention); Activity showed initials for people who have photos when it was the
first screen opened (its faces never read the directory).

## Scope

In: the chip's send clears Home's new-chat draft (its text and base); the "@" mark only when the line does not start
with "@"; Face and the chat-thread row read the directory (usePeopleList), as useFaceOf does.
Out: anything else in Activity.

## Steps

1. FreeRoam.tsx clearHomeDraft after a sent suggestion.
2. RoomNoticeRow.tsx startsWithMention; Activity.tsx uses it.
3. usePeopleList in Face and the chat-thread row.

## Test

web/test/unit/demo-qa-1207-rows.test.tsx; the web unit tests; check:prepush.

## Result

As planned.
