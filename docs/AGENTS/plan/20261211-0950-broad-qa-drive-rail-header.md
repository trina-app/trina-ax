# Broad QA walk 12-11, part 2: Drive grid, the rail's team name, one time style, the phone chat header

- Date (UTC): 2026-12-11 09:50
- Branch: `fix/broad-qa-1211-b`
- Status: in progress
- Where: web/ (FileGrid, Files, RecentFiles, TeamMenu, SearchDialog, Chat header and its title menu, entityMenu).
  Why: findings 5-7 of the broad QA walk on qa.trina.app (build cd1c376d8b). Part 1 (findings 1-4) is its own PR.
- Version impact: patch. Layout and words; no API or data change.

## Goal

- Drive's grid: a folder's name on up to two lines across its pill; a document's meta line (date and time, size) whole,
  on two lines when narrow; the grid's date and time are the list's (one format).
- The rail's team name on up to two lines, the whole name on hover.
- The "new version" toast sits above the chat's box (checked at 1440 and 390; the bottom-bar rule already covers it).
- Search: a History row's time in the same style as the messages' ("오후 2:24", 어제, a weekday, a date).
- A phone's chat header drops the project chip; the title menu has "'<project>' 프로젝트 열기"; a computer keeps
  "Project / Title".

## Scope

In: the above, with e2e at 1440 and 390 where the surface exists.
Out: the project list duplication, the preview's 7 icons, a file shown three times in a chat (need a design decision).

## Decisions

none.
