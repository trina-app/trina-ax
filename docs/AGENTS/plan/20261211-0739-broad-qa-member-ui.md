# Broad QA walk of the member UI (12-11, build cd1c376d8b): phone send, 알림 counts and rows, one name for comments

- Date (UTC): 2026-12-11 07:39
- Branch: `fix/broad-qa-1211`
- Status: in progress
- Where: web/ (answer actions, 알림 panel and rail, room thread of an answer card, i18n), server/src/notifications and
  chat/project-joins.ts (the "added you to a project" notice keeps the project's name), shared/src/step-labels.ts.
  Why: findings 1-4 of the broad QA walk on qa.trina.app.
- Version impact: patch. Fixes and words; no API removed, one optional field kept in an audit row's detail.

## Goal

1. A phone (390 px) reaches "대화방에 보내기" for an answer of a shared chat: its long-press sheet and a ⋯ in the
   answer's row (visible at that width) both have it; no 0x0 "더 보기" left on a phone.
2. 알림's rail count, dot and the 나를 부른 것 chip's dot read the same counts as the rows; mark-all on 나를 부른 것 empties
   the number; the dot for other unread says "읽지 않은 알림" (not "새 답"), never a number.
3. One unread look for every 알림 row; a "프로젝트에 추가됐어요" notice always names who added me or the project.
4. An answer card's thread in a room is its comments: "댓글 N개" under the card, "댓글 달기" on its hover bar and sheet,
   "댓글" as the panel's title and the chat's box words. Ordinary room threads keep 답글/스레드. "대화방에 보내기"
   everywhere in Korean (the AI step label too); 6 languages.

## Scope

In: the four items above, with unit and e2e tests (1440 and 390).
Out: the project list duplication, the preview's 7 icons, a file shown three times in a chat (need a design decision).
Items 5-7 (Drive grid, rail name, toast, time style, phone header) are a second PR.

## Steps

1. Messages.tsx (group sheet + phone ⋯), MessageActions (open the sheet from a button).
2. ActivityPanel, Rail/BottomTabs mark words, server notice text for project.joined.
3. RoomMessages / ThreadLine / ThreadPanel wording for answer cards; i18n in 6 languages; step label.
4. Tests: web unit, server unit, e2e answer-to-room (390), activity mark-all.

## Decisions

none (follows 20261209-simple-member-ui-2 and 20261211-answer-comments-room-thread).
