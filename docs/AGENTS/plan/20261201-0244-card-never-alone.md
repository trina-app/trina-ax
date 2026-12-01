# A card the AI raises never shows alone

- Date (UTC): 2026-12-01 02:44
- Branch: `fix/card-outcome-and-lead`
- Status: in progress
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

Out: the connect rule and the connect_service tool description (another change rewrites them), the card result
delivery (answer/openRequest), the web app.

## Steps

1. card-lead.ts: lead line per card kind (a record keyed by every kind, so a new kind fails typecheck and the test),
   outcome line per outcome.
2. turn.ts waitForPerson: write the lead when the call raising it has no visible text before it and no earlier card
   of this answer still waits with no text since; note the card and how it closes.
3. turn.ts finishState: the outcome line when nothing visible follows the last card.
4. prompt.ts: CARD_WORDS_RULE in the main prompt; soften "just make the change; the card asks".
5. Tests, changes/, decision file.

## Decisions

docs/decisions/20261201-card-never-alone.md

## Risks

The six app languages (ko, en, id, ja, es, zh) all get the lines. The line becomes part of `Message.content` (copy,
history), like the AI's own words. Shared chats: others see the line, the card stays the runner's. A scheduled run
raises no card, so no line.

## Tests

`bun run typecheck`, tests/unit/card-never-alone.test.ts, tests/unit/narration-hold.test.ts, prompt tests.

## Result

(at the end)
