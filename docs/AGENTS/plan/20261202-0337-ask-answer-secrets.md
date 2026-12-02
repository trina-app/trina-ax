# Card answers count as given secrets; password wording no longer contradicts itself

- Date (UTC): 2026-12-02 03:37
- Branch: `fix/ask-answer-secrets`
- Status: in progress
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
  (`answered_questions`). A typed answer to a question that names a secret (password, PIN, code, …) is hidden; a key-shaped
  value or "password: X" inside any answer is hidden; a picked option is never a secret. The `ask_user` step detail and its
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

Over-hiding: a short typed answer to a question that names a secret word is hidden in the answer text. Only typed
answers count; a bare letters-only answer only after a strong word (password, PIN, one-time code).

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit` for typed-secrets, browser-like-claude, ask, prompt,
device-line, i18n; the web unit tests for the ask card.

## Result

(filled in at the end)
