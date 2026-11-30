# QA 11-30: one room count for a project's room, a lean share sheet, plain words in Allowed for Trina

- Date (UTC): 2026-11-30 14:30
- Branch: `fix/qa1130-unread-sharein-browser`
- Status: done
- Where: web/ (and the project's room count on the server). Why: three QA findings on qa.trina.app (TC-9536/9542,
  TC-9546, TC-9547).
- Version impact: patch (fixes of shown counts, a sheet's layout and wording; nothing new)

## Goal

1. A project's chat room shows the same count everywhere. Today the row's ⋯ (Open chat room 2) and the project page's
   Chat room button count every unread message, while the Chats list and the rail go by the room's level (a project's
   room is at Mentions by default: bold, no number, not in the rail's count). One rule (shared roomCounts) for all.
2. The share sheet (#849) shows the message box and Send only after a conversation is picked; the shared text shows in
   the preview until then. No search focus (no keyboard) when it opens on a phone.
3. Phones: /settings/browser lands on Allowed for Trina (where Browser lives on a phone) even when the Browser part is
   not there, and scrolls to that part when it is. The first part's heading says what it lists ("What you always
   allow"), not "New files in conversations". The AI-task sites part loses developer words (commands, Full internet,
   IP addresses, dev environment, dev servers) in en.ts and every locale.

## Scope

In: web/src/components/rooms/ProjectRoomButton.tsx (useProjectRoom by roomCounts), server Project.room.unread by the
same rule, ShareInSheet.tsx, SettingsDialog.tsx redirect, AiAllowances heading, i18n (6 locales), server devenv
messages (two user-facing errors), tests.
Out: team-skills files (another agent), the AI-facing tool texts of the dev environment.

## Steps

1. useProjectRoom: the room in my list → roomCounts (number, quiet, bold); else Project.room.unread, which the server
   now counts by the same rule (roomCounts with my level for the room).
2. ShareInSheet: footer only with a pick; the shared text in the preview until then; no autofocus on touch or narrow.
3. SettingsDialog: phone-folded tabs redirect before the "unknown tab" check; Settings scrolls to the asked part.
4. Words: allowances.part, settings.devEnvSites, devEnvSites.*, devEnvSite.body/listFull, find keywords, in 6 locales.
5. Tests: unit for useProjectRoom/roomForViewer counts, share sheet e2e, phone settings e2e; ui-polish at 1440/390.

## Decisions

docs/decisions/20261130-qa1130-project-room-count.md (a project room's count goes by roomCounts everywhere). Changes the
"with the unread count as its hint" line of 20261130-project-row-new-chat.md.

## Risks

Six locales; the phone settings e2e expects the old addresses to land on allowances (kept).

## Tests

bun run typecheck, unit tests for rooms/settings/share-in, e2e phone-share-in, phone-settings-rows, projects-panel.

## Result

Done as planned. The project room's ⋯ hint, Chat room button and Project.room.unread follow roomCounts (decision
20261130-qa1130-project-room-count); the share sheet shows its message box and Send after a pick; phones' old Browser
and Dev environment sites addresses land on Allowed for Trina at their part (also with no Browser part); "What you
always allow", "Sites for AI tasks" and "Allow every site" in six locales (admin audit lines keep the old name in
brackets). Checked at 1440/390, light/dark, ko/en; web unit, the touched e2e specs and server tests pass.
