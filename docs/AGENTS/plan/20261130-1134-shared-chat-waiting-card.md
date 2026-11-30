# Another person's waiting card in a shared chat: who can answer it, and a teammate's redirect

- Date (UTC): 2026-11-30 11:34
- Branch: `fix/shared-chat-waiting-card`
- Status: done
- Where: server/src/chat (open-questions, runtime, turn). Why: the waiting cards, the turn start and the engine message
  live there (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a teammate's message now closes an earlier answer's web page card; the AI names who can answer
  a card; no new API, table or setting

## Goal

The owner, 0.25.0, a shared project chat. 강현's research stopped on a web page card (web_fetch's address card: "웹 페이지
가져오기 · 답을 기다리는 중"). dion wrote "테스트"; the AI told dion to allow it on the card, which only 강현 can press. dion
said "긱뉴스 빼고 진행해" and the work ran again in dion's turn, while 강현's card stayed open and pressable: a late press
would run the old line of work beside the new one.

## Scope

In:
- Another person's own typed message closes the asker's waiting **read** cards (web_fetch: open a web page; nothing is
  changed or sent) when every waiting card of that answer is one: like an AI question, the conversation went on. The
  asker's step says "답하지 않고 넘어가서 하지 않았어요" (`moved_on`), the card closes in their windows, a late press gets 409.
  The new turn's engine message names whose request stopped there (`<closed_card>`: who, never the page).
- A card that stays (a send, write, delete, share … of another person): the turn's engine message names whose card
  waits and that only they can answer it (`<others_card>`), so the AI never sends this person to press it.
- A late press after other people wrote: `<answered_cards>` says who wrote after the card, so the AI checks before it
  goes on (no second line of the same work).

Out:
- Send, write and every other approval card keep the asker-only rule (docs/decisions/20261128-stale-approval-cards.md).
- Browser site cards (a desktop window's browser, whose call may click or type): unchanged.

## Steps

1. open-questions.ts: `READ_CARD_TOOLS`; closeChatQuestions closes others' all-read waiting groups for `movedOnBy`;
   `othersCardNote`, `closedCardNote`, `othersSince` (`<since_card>`).
2. runtime.ts createTurn: settle the asker's step, `spec.closedCards` names; own moved-on only for the person's own.
3. turn.ts: the notes in the engine message.
4. Tests: tests/unit/b-shared-chat-others-cards.test.ts (fake engine, real launcher and gate).
5. Decision file, changes file.

## Decisions

docs/decisions/20261130-shared-chat-waiting-card.md (amends 20261128-stale-approval-cards.md for read cards only).

## Risks

A teammate's unrelated message ("테스트") also closes the asker's web page card; the AI then says in one line that their
request stopped there and they can ask again. Declining a read is always safe (nothing opened); approval stays the
asker's alone. No migration.

## Tests

tests/unit/b-shared-chat-others-cards.test.ts; b-late-card-answer, b-shared-chat-opposite-requests stay green.

## Result

Built as planned. Before the fix (same test, fake engine): the teammate's message left the web page card open and
the teammate's turn heard nothing about whose card waited. After: tests/unit/b-shared-chat-others-cards.test.ts 4/4;
the shared-chat, late-card, safety-card and url-gate area (298 tests) green; typecheck and check:prepush OK.
Review fixes: the settled step goes to every other viewer (turn.ts stepToOthers), `<others_card>` only for cards of
the turn's branch, the late press's `<since_card>` checked in the engine message, a guest's message stated.
