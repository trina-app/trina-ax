# The side panel answers in the person's language, and its final OK is one card with the missing choices

- Date: 2026-12-20
- Status: accepted
- Supersedes: none (adds to [20261219-panel-confirm-final-step](20261219-panel-confirm-final-step.md))
- Branch: fix/panel-language-confirm-card (real QA of the side panel on qa.trina.app after #1542; plan
  [20261220-0709-panel-language-confirm-card](../AGENTS/plan/20261220-0709-panel-language-confirm-card.md))

- **Ask:** (1) in a Korean chat on an English page one panel reply came in English. (2) The final-step OK came as a
  numbered line of a free-text question together with the missing required choices; a typed answer that left the OK
  out led to a second question or no send. Fix both generally, for every locale and engine, without more questions.
- **Root causes:** (1) nothing in the panel's words named the language while everything around the turn (the page, its
  fields, the tool results, the rule and the page header) was in the page's; the local engines (Claude Code, Codex) get
  no language line at all. (2) the rule said "ask once" but not how, and the side panel drew only the `question` text
  of an ask_user card that asks several things, so even a well-made card became one free-text box.
- **Rule (`PANEL_ACT_RULE`, every engine):** the one ask is one ask_user card when the AI has it: each required choice
  or field the person did not give as its own question with the page's choices as options, and last a yes/no to go
  ahead with that step; without the card, the same in one short message. Answers and questions, options too, are in
  the language of the person's message, not the page's; only a button or field may be quoted as the page says it.
- **Panel:** a card with `questions` (2-4) shows each question with its option buttons and, where it takes typing, its
  own box, and one Answer sends `{ form }` (as the web app; the server writes the text the AI reads). The box's
  placeholder names the team's AI by the web app's name per language (`rooms.aiName`), local engines by theirs.
- **What stays:** the OK itself and what needs it (20261219), `WEB_ACTION_CHECK_RULE`, every non-panel turn.
- **Tests:** `tests/unit/chrome-panel.test.ts` (the rule's words), `tests/unit/chrome-ext-panel-look.test.ts` (the AI's
  name per language), `tests/e2e/chrome-panel-look.test.ts` (the card that asks several).
- **Version impact:** server and desktop patch (the AI's instructions). Extension: patch, 0.19.2 -> 0.19.3 (0.19.2 was
  never tagged; `chrome:check` wants a higher version whenever the extension changes).
