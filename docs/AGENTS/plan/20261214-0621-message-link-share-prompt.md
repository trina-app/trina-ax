# Message links: ask "show it to everyone here?" at send time, sharing by default

- Date (UTC): 2026-12-14 06:21
- Branch: `feat/message-link-share-prompt`
- Status: in progress
- Where: web (room composer), server (rooms/link-previews.ts), shared (none). Why: the owner's decision of 2026-12-14
  (see docs/REPOSITORY-RULES.md: team chat lives in web/src/components/rooms and server/src/rooms)
- Version impact: minor. A changed user-facing behaviour of team chat (a new prompt and a new default), no API break.

## Goal

The owner (2026-12-14): "슬랙처럼 링크를 보내면 자동으로 모두에게 공유하시겠어요 하고 다 보여야지". Today a person who
sends a link to a message that some people in the chat cannot see gets a quiet line in the box with "Only show link"
chosen. A real user sent with that default and the others saw a bare link. Now the person gets a clear question when
they press Send, and the answer that is picked already is to show the message to everyone.

## Scope

In:
- At send, when the box holds links to messages some readers here cannot see: a prompt in the box (the same place and
  pattern as the "@전체" question): "Show this message to everyone here?" with **Show to everyone** (primary, focused,
  Enter) and **Send link only**; Esc or ✕ goes back to the text. The cards it will show are drawn under the question.
- Default to sharing: every link that may be shared is shared unless the person picks "Send link only".
- Silent gaps closed: a check still on its way at send is awaited; a failed check (network, 429) is retried once, and a
  second failure still asks (in words that do not claim to know who can see it), sharing every link on yes (the server
  keeps only what may be shared); more than five links of any kind no longer skips the question: one question covers
  the first five message links, and their snapshots show as cards for people who cannot see the originals (live
  previews in such a message stay chips, Slack's rule).
- Links that may not be shared (an AI answer, an app's card, a shared answer: `snapshotAllowed`) keep the quiet line,
  "Some people here can't see that message", and never block a send.

Out: a server-side default (a send without `showMessages` still makes no snapshot: consent stays explicit, and AI, app
and connector sends never pass it); more than five shared messages in one message; links into the same room.

## Steps

1. `useLinkChoice`: state per link set (pending, done, failed), `declined` instead of `shown`, `check()` for send time
   (awaits or asks now, one retry).
2. `MessageLinkChoice`: the prompt (question, cards, two buttons) and the quiet line for links that cannot be shared.
3. `RoomComposer.submit`: after the "@전체" question, the link question; text changes close it.
4. Server: snapshots made and shown for the first five message links also in a message with more than five links
   (`snapshotsAtSend`, `linkPreviewsFor`, `keptAfterEdit`, hide-preview).
5. Words in en.ts and the five other languages (ko 해요체), decision file, changes file, tests.

## Decisions

docs/decisions/20261214-message-link-share-prompt.md. It changes
[Message links and their previews](../../DECISIONS.md#message-links-and-their-previews--메시지-링크-미리보기-featmessage-link-previews-2026-11-15-the-owner-plan-docsagentsplan20261114-1705-message-link-previewsmd)
(the default, the prompt, more than five links).

## Risks

No migration. Permissions: the server's checks do not change (a snapshot is still built from the sender's own access,
only from a person's message); the only server change is where the five-link Slack rule stops snapshots. Words in six
languages. Phone width: the prompt wraps the buttons under the question.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/b-room-link-previews.test.ts, web unit tests for the hook's
default and gaps, the ko word tests; a browser walk at 1440 and 390, light and dark.

## Result

(at the end)
