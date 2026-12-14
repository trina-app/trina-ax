# Comments in the work card

- Date (UTC): 2026-12-11 08:04
- Branch: `feat/workcard-comments`
- Status: done
- Where: web/src (chat work card). Why: "이 채팅의 댓글" lives only in the title menu and is hard to find (owner ask).
- Version impact: patch (a new section in an existing card; no API, no data change)

## Goal

People in a shared or project chat see the chat's comments in the work card: how many, the two newest, the unread ones
in orange, and a way to the full list.

## Scope

In: a "댓글" section in the work card (shared chats only, between the files and who is viewing): the count, the two newest
comments (face, name, the same preview as "이 채팅의 댓글"), unread in the "새 댓글 N" orange, "아직 댓글이 없어요" when
there are none, "모두 보기 ›" opening "이 채팅의 댓글", a line opening that answer's comments. Live from the same store and
chat.people event as the comment list. Comments under an answer hidden from me never show (one helper shared with "이
채팅의 댓글", unit tested).
Out: phones (no work card; the ⋯ entry stays), the title menu entry (stays), the stream rendering.

## Steps

1. lib/workCard.ts: `visibleComments` (deleted and hidden-answer comments out) and `workComments` (count, the two newest,
   which are unread); AllComments uses `visibleComments` too.
2. WorkCard.tsx: the section; Chat.tsx passes the data and the two actions.
3. i18n (6 languages), changes file, unit test, e2e at 1440, screenshots light and dark.

## Decisions

none (follows docs/decisions/20261211-comments-under-answers.md)

## Risks

Chat.tsx is shared with another open branch: only the work-card lines change there.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit (fast), the work-card e2e at 1440.

## Result

Built as planned: lib/workCard.ts visibleComments + workComments, the 댓글 section in WorkCard.tsx, Chat.tsx passes the
data and one shared openCommentsAt (also "이 채팅의 댓글"'s pick). Two new strings in 6 languages. Unit test
web/test/unit/work-card-comments.test.tsx (hidden-answer comments never counted or shown); e2e in work-card.spec.ts at
1440 light and dark. "모두 보기" shows only when there is a comment.

UX review (12-11, coordinator): the card holds only the files and the comments, each section only when not empty, and the
card (and its narrow-window header button) only when one has something (lib/workCard.ts workCardShows); no empty lines
("아직 파일이 없어요", "아직 댓글이 없어요"); "지금 보고 있는 사람" removed from the card (the header's ringed faces say it). A phone's
group chat has no work card: its ⋯ says "이 채팅의 댓글 (N)" and "이 채팅의 파일 (N)" (a new menu kind `files`), the files as a
sheet (WorkFilesSheet). Unused strings removed (noFiles, viewers, me, viewersMore).
