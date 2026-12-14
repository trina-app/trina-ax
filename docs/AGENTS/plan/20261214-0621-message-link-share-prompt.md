# Message links: ask "show it to everyone here?" at send time, sharing by default

- Date (UTC): 2026-12-14 06:21
- Branch: `feat/message-link-share-prompt`
- Status: in progress
- Where: web (room composer), server (rooms/link-previews.ts), shared (none). Why: the owner's decision of 2026-12-14
  (see docs/REPOSITORY-RULES.md: team chat lives in web/src/components/rooms and server/src/rooms)
- Version impact: minor. A changed user-facing behaviour of team chat (a new prompt and a new default), no API break.

## Goal

The owner (2026-12-14): "슬랙처럼 링크를 보내면 자동으로 모두에게 공유하시겠어요 하고 다 보여야지", and then "아니요 하면
못보내게해". Today a person who sends a link to a message that some people in the chat cannot see gets a quiet line in
the box with "Only show link" chosen. A real user sent with that default and the others saw a bare link. Now the person
gets a clear question when they press Send; yes shows the message to everyone, no sends nothing.

## Scope

In:
- At Send, when the box holds links to messages some readers here cannot see: a prompt in the box (the same place and
  pattern as the "@전체" question): "Show this message to everyone here?" with **Show to everyone** (primary, focused,
  Enter) and **Cancel** (nothing is sent, the text stays). Esc and ✕ cancel. The cards it will show are drawn under the
  question. No "link only".
- No silent gaps: a check still on its way at Send is awaited, an old answer (over a minute) is asked again; a failed
  check (network, 429) is retried once, and a second failure stops the send with Try again. More than five links of any
  kind no longer skips the question: one question covers the first five message links, and their snapshots show as
  cards for people who cannot see the originals (live previews in such a message stay chips, Slack's rule).
- Links that may not be shown (an AI answer, an app's card, a shared answer: `snapshotAllowed`; past the first five
  linked messages; more than 20 linked messages) stop the send with the reason.
- The server enforces it on a person's own send and edit routes (`linkGate`): 409 `link_not_shared` /
  `link_cannot_share`, 400 `link_too_many`; an edit cannot add such a link.

Out: AI, app and connector sends (never snapshots; not gated); more than five shown messages in one message.

## Steps

1. `useLinkChoice`: the answer per link set (kept a minute), `check()` for Send (awaits or asks now, one retry);
   `linkSendPlan` (send, ask, blocked, failed).
2. `MessageLinkPrompt`: the question, the blocked reason, the failure with Try again.
3. `RoomComposer.submit`: after the "@전체" question, the link question; text changes close it.
4. Server: `gateLinks` on the send and edit routes; snapshots for the first five message links also in a message with
   more than five links (`shareLinks`); the audience question takes up to 20 links and says why one cannot be shown.
5. Words in en.ts and the five other languages (ko 해요체), server refusals in six languages, decision file, changes
   file, docs/ASKS.md row, tests.

## Decisions

docs/decisions/20261214-message-link-share-prompt.md. It changes
[Message links and their previews](../../DECISIONS.md#message-links-and-their-previews--메시지-링크-미리보기-featmessage-link-previews-2026-11-15-the-owner-plan-docsagentsplan20261114-1705-message-link-previewsmd)
(the default, the prompt, more than five links).

## Risks

No migration. Permissions: a snapshot is still built from the sender's own access, only from a person's message. New
refusals on a person's send and edit (a script or an older app that sends such a link gets 409 and must pass
showMessages). Words in six
languages. Phone width: the prompt wraps the buttons under the question.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/b-room-link-previews.test.ts, web unit tests for the hook's
default and gaps, the ko word tests; a browser walk at 1440 and 390, light and dark.

## Result

(at the end)
