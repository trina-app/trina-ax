# A card the AI raises never shows alone

- Date: 2026-12-01
- Status: accepted
- Supersedes: none
- Branch: fix/card-outcome-and-lead (the owner: "왜 설명도 안 해 주고 카드만 띄우냐")

- **Ask:** a person asked the AI to do something and the whole answer was a connect card: no word on what happened or
  what the card was for. Any card kind could do it.
- **Root cause:** nothing made the AI's words come with a card. The connect rule told it to call the tool before
  writing anything and never to announce the card; the notes a waiting card returns said "at most one short line",
  so none was allowed; skill rules said "just make the change; the card asks". The server had no guarantee of its own.
- **Rule:** every card kind (`TurnRequest`: ask_user from the AI or a server check, connect_service, browser_site,
  dev_env_site), all opened through `TurnExec.waitForPerson` or `askLater`:
  1. When the card opens and the AI wrote no visible words for the call that raises it (text, or an interim piece
     shown at its place, since the main AI's step before that call) and no earlier card of the answer still waits with
     nothing written since, the server writes one plain line in the chat's language from the card's kind and its name
     or host (chat/card-lead.ts, words in chat/i18n.ts). It stands in for the AI: the AI's next words take its place
     (the stream gets a reset), so a turn that speaks never says it twice.
  2. When the answer ends with no visible words after its last card, one more line says what became of it: answered,
     still waiting (only when the answer has no words at all), closed by its time limit or closed when the answer
     ended (nothing done).
  3. The main prompt says it once, generally: before a call that may show a card, one short sentence on what you do
     and what the card is for (that is not asking first); after the card closes, its outcome in one line. The waiting
     notes ask for that one line.
- **Not changed:** the cards themselves, the card result the AI gets, the web app. A scheduled run raises no card and
  gets no line. The connect rule and the connect_service description are reworded in the same batch separately.
- **Why:** a card alone reads as the app acting by itself; Claude Code always says what it is about to do.
- **Tests:** tests/unit/card-never-alone.test.ts (every kind has a line in every app language, a new kind fails it;
  turns with a question, a server confirmation answered and not answered, a connect card, words before and after).
- **Version impact:** patch.
