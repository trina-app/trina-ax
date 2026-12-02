# Card answers count as given secrets; password wording no longer contradicts itself

- Date (UTC): 2026-12-02 03:37
- Branch: `fix/ask-answer-secrets`
- Status: done
- Where: `server/src/chat/` (ask-record, turn, tools, prompt, web-action-rule, device-line)
  the web ask card, message box, side chat, skill form, memory box and send hold, the app languages. Why: QA on dev (0.32.1) found a leak and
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
- A structural rule, not a guess about which text is a secret (chat/ask-record.ts): the `ask_user` step, its events and
  its step record never keep text the person typed on the card. A picked option keeps its label; typed text shows as
  "(Answered the AI's question)". The AI still gets the real answer as the call's result. `open_questions.answer` and
  `answered_questions` are never copied into step records (they feed the AI's context and the person's own message).
  The typed-secrets behaviour for the person's messages stays as it is on dev.
- Owner 2026-12-02: no "don't give the AI passwords or verification codes" notice anywhere. `ask.noSecrets` (card,
  message box, side chat), `skillForm.noSecrets` and the sentence in `memory.hint` are removed in all six languages.
  The message box's hold before sending (SecretWarning) keeps only its existing part for service keys and tokens
  (web/src/components/chat/SecretWarning.tsx hasLikelyKey: key prefixes, a private key, a JWT, Bearer, a value labelled as a key or token),
  never a password, a password in an address or a code; its text says "key or token for a service".
- `CONNECT_RULE`: the "never ask for a key, token or password" sentence covers keys and tokens for connecting a service
  only, and says it does not cover signing in to a website in the browser.
- `LIKE_CLAUDE_WEB_RULE`: a sign-in that needs a password the person has not given: ask for it, then type it; never tell
  them to change it afterwards or to type it themselves.
- Device line: an app older than 0.30.0 says plainly, in everyday words, to update the desktop app so it can type
  passwords (never promising that a newer version is out).

Out: hiding a card answer in the AI's later prose (the browser rule tells it never to repeat a secret); values typed
into pages (password and payment fields are hidden by field kind in the pane and the extension).

## Steps

1. `chat/ask-record.ts`; `tools.ts` ask_user detail; `turn.ts` tool_end record of ask_user.
2. Remove the notices and narrow the send hold; wording in prompt, web-action-rule, device-line.
3. Tests: a card answer with a letters-only password, an authenticator code and "headphones" through the real tool:
   none in the step, record, audit or events, all in the AI's result; a picked label; the send hold.

## Decisions

none (follows docs/decisions/20261130-browser-like-claude.md).

## Risks

A typed card answer no longer reaches the step record (`<steps_record>`) a fresh session reads: the API engine, which
never resumes a session, forgets a typed answer (a name, a search word) from the next turn on unless its own text said
it; Claude and Codex only after a fresh session. That is the rule asked for. A step no longer shows what the person typed on a card (they see it in their card while it is open; the AI's answer
goes on from it). An old client still shows the removed lines until it updates.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit` for typed-secrets, browser-like-claude, ask, prompt,
device-line, i18n; the web unit tests for the ask card.

## Result

https://github.com/trina-app/trina-ax/pull/937. A first version guessed secrets from the card's question wording; two
independent reviews found it both missed passwords and hid ordinary answers, so the coordinator chose the structural rule
above and the owner removed the notices. The guessing code is gone; typed-secrets.ts is as on dev.
