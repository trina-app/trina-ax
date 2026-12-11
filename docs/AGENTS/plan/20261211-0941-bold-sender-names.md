# Bold sender names in message lists

- Date (UTC): 2026-12-11 09:41
- Branch: `feat/bold-sender-names`
- Status: done
- Where: web/src/components (rooms, chat). Why: the name over a run of messages is the same weight as the words, so a
  run's start is hard to see (owner, like Slack mobile)
- Version impact: patch, a weight change on existing names, no new feature or setting

## Goal

In team chat (rooms, DMs, threads), shared Trina chats, comments and the side chat, the sender's name reads bold like
Slack: the name in semibold, the time small and muted next to it, the words in normal weight.

## Scope

In: one weight for every sender name over messages: `RunName` (rooms, DMs, threads, a chat answer's thread, comments),
`AppSender` (an app's name over its cards), `MessageAuthor` (a person's name over their question in a shared Trina
chat), the message link card (a message pasted as a link) and the names in "All comments".
Out: sizes, colours and layout (unchanged); quotes and the reply chip (a quote is not a run's start); search results;
WorkCard's comment names (their weight marks unread). The mobile app is a web view of the same pages, no own renderer.

## Steps

1. One constant `SENDER_NAME` (`font-semibold`, the app's heaviest step: titles use 600) in rooms/MessageRun.tsx.
2. Use it in the places above in place of `font-medium`.
3. Screenshots in the real app at 1440 and 390, light and dark, Korean names.

## Decisions

None.

## Risks

Weight only; Korean names in Apple SD Gothic Neo / Noto Sans KR have a 600 face. No i18n, no server change.

## Tests

`bun run typecheck`, the web unit tests for the touched components, `bun run check:prepush`.

## Result

Done. `SENDER_NAME` lives in `web/src/components/messages/senderName.ts` (not rooms/MessageRun.tsx: chat/Messages.tsx
must not import the rooms' run layout, web/test/unit guard). Screenshots at 1440 and 390, light and dark, Korean names:
room, DM, shared Trina chat, chat thread. typecheck, web unit tests (5341 pass) and check:prepush pass.
