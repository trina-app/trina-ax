# A card the AI raises never shows alone

- Date (UTC): 2026-12-01 02:44
- Branch: `fix/card-outcome-and-lead`
- Status: done
- Where: server/src/chat (turn, prompt, i18n). Why: the chat runtime decides what an answer holds (see docs/REPOSITORY-RULES.md)
- Version impact: patch: an answer with a card now always has a plain line; no API change

## Goal

The owner: "왜 설명도 안 해 주고 카드만 띄우냐". A person asked the AI to do something and the answer was only a card
(a connect card here, but any card kind can do it): no word on what happened or what the card is for. Every card
the AI raises comes with a short plain line, and no answer ends with only a card.

## Scope

In:
- Root cause: the rules tell the AI to call a card tool without writing first, the "card waits" notes allow zero
  lines after it, and the server has no guarantee of its own.
- Server: when a card opens (every kind of `TurnRequest`, all through `TurnExec.waitForPerson`) and the AI wrote no
  visible text for that call, the server writes one plain line in the chat's language, from the card's kind and its
  name or host (new `server/src/chat/card-lead.ts`, words in `i18n.ts`).
- Server: at the end of an answer that shows a card, when nothing visible was written after it, one line with the
  card's outcome (answered, waiting, closed without an answer, closed at the end).
- Prompt: one general rule: before a call that shows a card, one short sentence on what you did and what the card is
  for; after it closes, its outcome. Other card rules that say "just make the change; the card asks" are worded so they
  no longer suggest silence.
- Guard test over every `TurnRequest` kind and every app locale, and a turn-level test with several card kinds.

In (added 2026-12-01, parity audit A1, A2, A4, A5): cards wait inside the call first (safety cards and ask_user),
a press is the same call's result and the answer goes on; a card still open after the wait is kept as before and the
AI goes on with the rest; the timeout text no longer ends the answer; a second delete card queues instead of "busy".

Out: the card removals of the parity audit (other branches), the connect rule and the connect_service tool description (another change rewrites them), the card result
delivery (answer/openRequest), the web app.

## Steps

1. card-lead.ts: lead line per card kind (a record keyed by every kind, so a new kind fails typecheck and the test),
   outcome line per outcome.
2. turn.ts waitForPerson: write the lead when the call raising it has no visible text before it and no earlier card
   of this answer still waits with no text since; note the card and how it closes.
3. turn.ts finishState: the outcome line when nothing visible follows the last card.
4. prompt.ts: CARD_WORDS_RULE in the main prompt; soften "just make the change; the card asks".
5. Tests, changes/, decision file.
6. turn.ts cardLater returns how to keep a card; waitForPerson shows it in the call with no expiresAt and keeps it at
   the wait's end (keepLater) or at the answer's end (not Stop); askInCall for ask_user; tools.ts notes; refusal.ts
   TIMEOUT_NEXT; delete-files.ts busy removed.

## Decisions

docs/decisions/20261201-card-never-alone.md

## Risks

The six app languages (ko, en, id, ja, es, zh) all get the lines. The line becomes part of `Message.content` (copy,
history), like the AI's own words. Shared chats: others see the line, the card stays the runner's. A scheduled run
raises no card, so no line.

## Tests

`bun run typecheck`, tests/unit/card-never-alone.test.ts, tests/unit/narration-hold.test.ts, prompt tests.

## Result

Built as planned. Root cause: the connect rule ("call it before you write anything … never announce a connect card"),
the waiting notes ("at most one short line", so none), and no server guarantee. New chat/card-lead.ts (a line per
TurnRequest kind, an outcome line), turn.ts cardOpens/cardEndWords, CARD_NOT_ALONE_RULE. The server's line stands in
for the AI until its words come (they replace it with a reset), so a turn that speaks never says it twice. Added on
the same branch: cards wait inside the call (A1, A2, A4, A5). The connect rule itself is reworded on another branch.
