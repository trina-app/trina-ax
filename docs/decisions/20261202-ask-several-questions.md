# The AI asks several things on one card: ask_user takes questions (1-4), each with its own options, one send

- Date: 2026-12-02
- Status: accepted
- Supersedes: the line of ask_user's description "When more than one thing is unclear …, ask about all of them in this
  one question" (2026-11-17, AI scenario CHT-02)
- Branch: fix/ai-chat-p1-cards (audit 2026-12-02 A#2)

- **Ask:** "Help me plan a team lunch for next week. Ask me whatever you need to know first." gave one card with six
  questions packed into its text (day, people, budget, area, diet, purpose) and three chips that answered only one of
  them; a press on a chip sent that alone and the AI planned with blanks.
- **Rule:** like Claude Code's AskUserQuestion, ask_user takes `questions`: 1-4 items, each `{question, options?,
  multiple?, allowText?}`; `question` beside them is an optional line above them. The person answers all of them on
  one card (each question a plain row with its options as small buttons and, where the AI allows their own words, a
  one-line box) with one [답하기]. The answer is one text naming each question with its answer (an option by its
  label), a question left blank marked as such (`shared/src/ask-questions.ts` askFormAnswer). Typing in the message
  box answers the whole card, with what is already picked on it. The description tells the AI one thing per item,
  never a list of questions in one question's text.
- **Compatible:** the old single question (`question` + `options` …) is unchanged, and one item in `questions` is that
  same card. A card with several keeps `question` as one text naming them all (and a text box), so an app that knows
  only that field (the Chrome side panel, an older app) shows every question and takes a typed answer. The answer stays
  one text, so `/api/turns/:id/answer`, the questions kept after an answer (open_questions, a reload or a restart: the
  card is stored as JSON with its items), the answered message, Slack (it only links to the app) and scheduled runs
  (no card, skipped) needed no change.
- **Left out:** a short header per question (Claude Code's `header` chip); a per-question "skip".
- **Tests:** `tests/unit/ask-several-questions.test.ts` (input, the card, the answer text, in-call and kept answers),
  `web/test/unit/ask-card-questions.test.tsx` (the form renders every question and sends once; the message box).
- **Version impact:** minor (a new optional field `questions` on the ask card; old cards and calls unchanged; no migration).
