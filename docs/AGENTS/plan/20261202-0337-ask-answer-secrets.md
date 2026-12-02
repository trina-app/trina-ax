# Card answers count as given secrets; password wording no longer contradicts itself

- Date (UTC): 2026-12-02 03:37
- Branch: `fix/ask-answer-secrets`
- Status: done
- Where: `server/src/chat/` (typed-secrets, turn, tools, prompt, web-action-rule, device-line), `shared/src/api/ws.ts`,
  the web ask card, message box and side chat, the five app languages. Why: QA on dev (0.32.1) found a leak and
  contradictory wording around passwords the person gives for a browser sign-in.
- Version impact: patch. A fix of how answers are hidden and of wording; no new feature, no migration.

## Goal

QA (24/24 runs): the AI types passwords the person gives in the desktop pane and the Chrome extension, but

1. a password or code the person gives on the AI's question card (`ask_user`) is stored in the clear in the step's detail
   and the step record of the call's result: the turn's redactor reads only the person's `role='user'` messages, so a
   card answer never joins it;
2. the card shows "Don't give the AI passwords or verification codes" under every question, and the connect rule says
   never to ask for a password in the chat and that a pasted one should be revoked, while the browser rule says to ask
   for the password and type it;
3. a desktop app older than 0.30.0 cannot type passwords, and the AI should say plainly that updating the app fixes it.

## Scope

In:
- Every answer the person gives this turn, through any channel, is a source of given secrets like their own messages:
  a live card answer (`TurnExec.answer`, the one path for the app, the Chrome side panel and Slack), a card answered after
  its answer ended (`open_questions.answer`) and the answers kept with the person's later message
  (`answered_questions`). In an answer to a question that asks for a password, a PIN or a one-time code, the tokens with a
  digit or a symbol are hidden (a question about a code that was sent: a 4-8 digit answer); a key-shaped value or
  "password: X" inside any answer is hidden; a password-shaped value (letters and digits mixed, or a symbol) from an
  answer to a sign-in question that the AI types into a page is hidden from then on, steps already written included; a
  picked option is never a secret. Not caught: a letters-only password given on a sign-in question that names no
  password (too like a user name). The `ask_user` step detail and its
  result in the step record go through the same redactor.
- `ask.noSecrets` shows only on a card the AI asks while it connects a service in this answer (a new `keyAsk` mark on the
  card, set by the server when this answer called `connect_service`), and says "a service's key or token goes into the
  connect card". All six languages.
- `CONNECT_RULE`: the "never ask for a key, token or password" sentence covers keys and tokens for connecting a service
  only, and says it does not cover signing in to a website in the browser.
- `LIKE_CLAUDE_WEB_RULE`: a sign-in that needs a password the person has not given: ask for it, then type it; never tell
  them to change it afterwards or to type it themselves.
- Device line: an app older than 0.30.0 says plainly, in everyday words, to update the desktop app so it can type
  passwords.

Out: the composer's "This looks like a key or password" hold on send (a separate warning; unchanged).

## Steps

1. `typed-secrets.ts`: `answeredSecrets`, `answerSources`, `ownRecentAnswers`, `answerTexts`.
2. `turn.ts`: `answer()` adds an ask_user card's typed answer; `redactor()` and typed checks read the answers too;
   `tools.ts` browser handler the same; `ask_user` marks `keyAsk`.
3. Wording: prompt, web-action-rule, device-line, i18n, web components.
4. Tests: card reply with a password, with an OTP, a later answer (`answered_questions`/`open_questions`), wording.

## Decisions

none (follows docs/decisions/20261130-browser-like-claude.md).

## Risks

Over-hiding: a value hidden by a question's word is hidden everywhere in the turn. Only strong words count (never bare
key, code, token; never "암호화폐"), only tokens with a digit or a symbol, and a plain word only once it is typed into a
page. Negative cases are in the test.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit` for typed-secrets, browser-like-claude, ask, prompt,
device-line, i18n; the web unit tests for the ask card.

## Result

Built as planned in https://github.com/trina-app/trina-ax/pull/937. Changed after an independent review: the question
words are the strong ones only (the broad list hid "2026", "sure", "Seoul"); a value typed verbatim from any card answer
from a sign-in question counts, when password-shaped (a sign-in question with no secret word missed a password; a
search value like "headphones" or "2026" must stay); a code question needs a code that was sent (not an error code, a
postal or an order number); steps written before a value became a secret are
hidden again; the engine prompt pins re-recorded. Kept answers in `answered_questions` cannot tell a picked option from
typed text when one answer of the message was typed (a picked value then counts only by the rules above).
