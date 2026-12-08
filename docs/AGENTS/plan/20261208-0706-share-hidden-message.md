# Say which room and what to do when an answer is not sent for hidden earlier answers

- Date (UTC): 2026-12-08 07:06
- Branch: `fix/share-hidden-message`
- Status: done
- Where: trina-ax `server/src/chat` (answer-share.ts, i18n.ts, post-to-room.ts), `server/src/integrations/slack/text.ts`,
  `web/src/components/chat/ShareToRoom.tsx`. Why: the refusal text of 대화방에 보내기 is server-side, the web only shows it.
- Version impact: patch (clearer refusal text and structured params on an existing 409; no rule, API shape or migration change)

## Goal

The owner sent an answer to a 4-person room and got only "이 대화의 일부 사람에게 가려진 예전 답이 이 답에 쓰여서 보낼 수
없어요." It does not say which conversation, how many people, or what to do. Say that in plain words.

## Scope

In:
- `answer_share_hidden` (button and post_to_room): name the room(s) the answer read (as the sender sees them, only
  rooms they are in now; others counted), the number of recipients who cannot see part of their earlier answers, and
  the next step (ask again in a new chat without that room, or write it yourself). The "read rooms without a record of
  which" case gets its own sentence. Structured params `why`, `rooms`, `people` for clients; the web toast stays
  longer for it.
- `chatShareHidden` and Slack `postHidden`: same cause, reworded to say what to do.

Out:
- Turning the "rooms read, which not recorded" block into a confirm card. The decisions forbid it: docs/DECISIONS.md
  "지난 대화" ("confirmed or not … any room may be in it") and docs/decisions/20261118-dm-own-paste.md ("a confirm
  still cannot carry it"). Recorded in a new decision file; the owner can reopen it.
- Naming the recipients: "지난 대화" says never who (it tells their access). Count only.

## Steps

1. Provenance keeps which rooms and which recipients made it hidden (`hiddenWhy`), next to `hidden`.
2. One refusal helper builds the localized text (6 languages) and params; checkShare/sendShare use it.
3. post_to_room's next step for the AI names the rooms.
4. Reword chatShareHidden, postHidden.
5. Decision file, changes file, tests.

## Decisions

docs/decisions/20261208-share-hidden-message.md

## Risks

Room names in the text: only rooms the sender is a member of now, by the title they see in their own sidebar. People
are a count, never names. No migration.

## Tests

tests/unit/b-rooms-history.test.ts: both cases assert the room name, the count and the next step in the message and
params. typecheck, check:prepush, the touched unit and security tests.

## Result

Built as planned. The "rooms read, which not recorded" case stays a hard stop (decisions forbid a confirm); its
refusal now names the rooms where recipients have hidden answers. roomTitleFor moved to chat/room-title.ts so
answer-share.ts can use it without an import cycle. Tests: b-rooms-history (both cases), c-slack (new text).
