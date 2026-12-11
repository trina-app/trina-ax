# Comments: last polish from the QA walk of 12-11

- Date (UTC): 2026-12-11 02:44
- Branch: `fix/comments-final-polish`
- Status: in progress
- Where: web/ (chat header, comments, toasts, i18n), shared/src/api/rooms.ts (one Korean button word). Why: findings of
  the QA walk on the real server after #1368 and #1378.
- Version impact: patch. Words, spacing and where toasts sit; no API, data or setting changes.

## Goal

The five findings of the walk are gone: the phone header's ⋯ reads at a glance, "대화방에 보내기", a room thread's box
reads as a reply, a toast never covers the comment box, the bell-off mark has room, and "이 채팅의 댓글" says how many
more an answer has.

## Scope

In:
- Phone header: the ⋯ was painted from the first frame (the same pixels before and after a tap); at 18 px its three
  dots read as nothing beside the faces. 22 px as the admin bars' ⋯. e2e right after load: in sight, not covered,
  22 px, with a screenshot.
- Korean only: "대화에 보내기" → "대화방에 보내기" (the answer menu, its dialog, the side chat's button). The other
  languages already call a room by its own name there (Conversation, トーク, 聊天, Conversación, Percakapan).
- A room thread of an answer card: the box says the room thread's "답글 남기기"; the chat's comment panel keeps
  "댓글 달기 · 사람들에게만 가요".
- The comment box is a bottom bar for toasts (data-bottom-bar), so "보냈어요" sits above it.
- Phone: 4 px more between the title (and its bell-off mark) and the faces.
- "이 채팅의 댓글": the two newest comments per answer and "댓글 N개 더 보기" (the mockup shows two; the group's click
  already opens that answer's comments).

Out: the AI's step label "대화에 보내기 · #room" (a step line, not the button).

## Steps

1. Chat.tsx, Comments.tsx, ThreadPanel.tsx, i18n (6 languages for the new "N more" line), rooms.ts.
2. e2e: share-chat-people (phone header right after load, the mark's gap), comments (N more, toast above the box),
   answer-to-room-thread (the box's words); updated wording in answer-to-room, side-chat-send, thread-plus-trina,
   share-blocked-reasons.

## Decisions

none.
