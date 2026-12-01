# A card the AI raises never shows alone

- Date: 2026-12-01
- Status: accepted
- Supersedes: parts of [20261119-safety-cards-wait.md](20261119-safety-cards-wait.md),
  [20261118-questions-wait-and-todo-card.md](20261118-questions-wait-and-todo-card.md) and
  [20261122-late-card-answer-resumes.md](20261122-late-card-answer-resumes.md) (a card no longer ends the answer)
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
- **Cards wait inside the call (Claude Code parity, A1, A2, A4, A5):** a card no longer ends the answer. Every safety
  card of the tools that could wait after the answer (CARD_LATER_TOOLS and a connected service's tools) and the AI's
  ask_user in a chat a person watches first wait inside the call, like Claude Code's permission prompt and
  AskUserQuestion, with no time limit on the card itself: a press is the same call's result (it ran, or "the user did
  not allow this", or the answer for a question) and the AI goes on in the same answer, one message, one turn. Only a
  card still open after the wait (the admin's ask time, 10 minutes by default, under the engines' 30-minute tool limit)
  or when the answer ends meanwhile (not by the person's Stop) is kept as before (open_questions): it stays open in the
  app, and the AI is told it still waits and goes on with the rest of the work, never "end your answer now"; a later
  press runs the call again in the next turn (replay and `<answered_cards>` stay, as the fallback). A card that got no
  answer in time (a card that cannot wait after the answer) tells the AI to say what is pending and go on with the
  rest (policy/refusal.ts TIMEOUT_NEXT). A delete card while another card is open waits its turn behind it (the
  exclusive queue) instead of refusing as busy; a delete card kept open after its wait does not refuse the next delete
  of the answer.
- **Not changed:** the cards themselves, the card result the AI gets, the web app. A scheduled run raises no card and
  gets no line. The connect rule and the connect_service description are reworded in the same batch separately.
- **Why:** a card alone reads as the app acting by itself; Claude Code always says what it is about to do.
- **Tests:** tests/unit/card-never-alone.test.ts (every kind has a line in every app language, a new kind fails it;
  turns with a question, a server confirmation answered and not answered, a connect card, words before and after; a
  question and a delete answered mid-answer return to the same call and the answer goes on; pressed no; nobody
  presses: the card stays open and the AI goes on; two deletes at once queue).
- **Version impact:** patch.
