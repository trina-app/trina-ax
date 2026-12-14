# Message links: Slack's "show it to everyone here?" at Send, never skipped

- Date (UTC): 2026-12-14 06:21
- Branch: `feat/message-link-share-prompt`
- Status: done
- Where: web (room composer), server (rooms/link-previews.ts), shared (none). Why: the owner's decision of 2026-12-14
  (see docs/REPOSITORY-RULES.md: team chat lives in web/src/components/rooms and server/src/rooms)
- Version impact: minor. A changed user-facing behaviour of team chat (a new prompt and a new default), no API break.

## Goal

The owner (2026-12-14): "슬랙처럼 링크를 보내면 자동으로 모두에게 공유하시겠어요 하고 다 보여야지", then "아니요 하면
못보내게해", replaced the same day by "오키오키 슬랙이랑 같이 ㄱㄱ" (match Slack). Today a person who sends a link to a
message some people in the chat cannot see gets a quiet line with "Only show link" chosen; a real user sent with that
default and the others saw a bare link. Now a clear question at Send, Show to everyone picked.

## Scope

In:
- At Send, for links some readers here cannot see: a prompt in the box (the place and pattern of the "@전체" question):
  "Show this message to everyone here?" with **Show to everyone** (primary: Enter on the question), **Send link only**
  and **Cancel** (nothing is sent, the text stays). Esc and ✕ cancel. The cards are drawn under the question. The focus
  is on the question, not a button; Enter within 400 ms of it showing, a held Enter or Space answers nothing.
- Never skipped: the check is made again at Send unless under a minute old and after every send; a check on its way is
  awaited; a failure (network, 429) is retried once, then asks with Try again. More than five links of any kind no
  longer skips it: snapshots show as cards there too (live previews stay chips, Slack's rule).
- Links that cannot be shown (`snapshotAllowed`; past the first five; more than 20 links): a short note, link only.
- The server refuses a person's send that skipped the question (`linkGate`; `linkOnly: true` marks an answer); an edit
  cannot add such a link.

Out: AI, app and connector sends (never snapshots; not gated); more than five shown messages in one message.

## Steps

1. `useLinkChoice` (check per Send, kept a minute, one retry, invalidate after a send); `linkSendPlan` (send, ask,
   linkOnly, failed).
2. `MessageLinkPrompt` (question, note, buttons, the 400 ms guard).
3. `RoomComposer.submit`: after the "@전체" question, the link question; `linkOnly` through store/rooms.ts.
4. Server: `gateLinks` on the send and edit routes, `linkOnly`, `shareLinks`, audience up to 20 links with `rootId` and
   `why`; deleted and wrong-thread links not asked about.
5. Words in six languages (ko 해요체), server refusals, decision file, changes file, docs/ASKS.md row, tests.

## Decisions

docs/decisions/20261214-message-link-share-prompt.md. It changes
[Message links and their previews](../../DECISIONS.md#message-links-and-their-previews--메시지-링크-미리보기-featmessage-link-previews-2026-11-15-the-owner-plan-docsagentsplan20261114-1705-message-link-previewsmd)
(the default, the prompt, more than five links).

## Risks

No migration. Permissions: a snapshot is still built from the sender's own access, only from a person's message. New
refusals on a person's send and edit (a script or an older app that sends such a link gets 409 and must pass
showMessages or linkOnly). Words in six
languages. Phone width: the prompt wraps the buttons under the question.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/b-room-link-previews.test.ts, web unit tests for the hook's
default and gaps, the ko word tests; a browser walk at 1440 and 390, light and dark.

## Result

Built as above in PR #1492 (Slack's three answers after the owner's second word of the day; the first, "no sends
nothing", was built and replaced). The AI connector path stays ungated (an owner call, in the PR).
