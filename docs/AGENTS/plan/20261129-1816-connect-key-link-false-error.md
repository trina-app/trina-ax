# Connect card: an honest key link, and no stale "couldn't load" after a connect

- Date (UTC): 2026-11-29 18:16
- Branch: `fix/connect-key-link-false-error`
- Status: done
- Where: server/src/chat (connect-service.ts, turn.ts), shared/src (tools.ts, api/ws.ts), web (ConnectCard, i18n).
  Why: the connect flow for non-developers (docs/decisions/20261129-connect-for-non-developers.md) is server + card.
- Version impact: patch. Two fixes to an existing flow; one optional card field older apps ignore.

## Goal

Two follow-ups from QA of "Trina finds the address herself, asks for a key":

1. The card's "Open the page to get the key" link sometimes opened the page where the address was found
   (`/settings/integrations`, docs, the front page), not the page where the key is made (`/settings/cli`).
   Cause: `keyPage`'s own description invites "its help or docs" pages, and the card calls whatever it gets the key
   page. One field means two things.
2. After a connect, the answer said "I tried to load the project list but couldn't in this answer, ask again next
   message", and then the same answer went on and listed the projects. Cause: on the Claude Code engine the answer goes
   on in a continuation after the connect step (CONNECTED_NEXT.step); the AI is told to write nothing more, but words
   it writes anyway (before the new tools exist, often after trying a tool it does not have yet) stay in the answer
   above the real result, and the continuation then refers to them ("earlier I couldn't…").

## Scope

In:
- `keyPage` means only the page where the key is made or copied; a new `keyHelp` is a help/docs page about getting a
  key. The server keeps each only on the service's own site; a front page is never either; a docs/help-looking
  `keyPage` is shown as help, not as the key page. The card shows "Open the page to get the key" for `keyPage`, else
  "How to get the key" for `keyHelp`. The browser-search note tells the AI the address page is not the key page.
- Claude Code continuation: the text written after the connect result in the step that ends for the continuation
  is taken out of the answer when the continuation writes an answer of its own (it stays when the continuation
  writes nothing, so an answer is never blank); interim pieces from that stretch are folded. The continuation note
  says those words were not shown and not to refer to them.

Out: the API engine (its tools come in the next round of the same loop; no stale stretch). Checking that a page
really is a key page by reading it (pages behind sign-in; not reliable).

## Steps

1. shared: `keyHelp` in ConnectServiceInput and the card schema; sharper `keyPage` description.
2. connect-service.ts: `keyLinksFor` (key vs help, front page dropped); noEntrance wording.
3. ConnectCard + six languages: the help label.
4. turn.ts: remember where the answer was when a 'step' connect happened; cut/restore around the continuation;
   continueAfterConnect wording.
5. Tests: unit for `keyLinksFor`, card render, a continuation test where the AI writes a stale line after the connect.

## Decisions

None new; refines docs/decisions/20261129-connect-for-non-developers.md (key link) and the 2026-11-12 "the same answer
goes on" decision (docs/INTEGRATIONS.md "Connecting from a chat").

## Risks

No migration. A tool-schema and prompt change: engine prompt pins re-recorded. Six languages for one new string.
Text that streamed and is then taken out resets the live message (the same reset interim pieces use).

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/connect-*.test.ts, c-connector-honest-status, web
connect-card unit, engine-prompt-pin.

## Result

Built as planned. Key link: `keyLinksFor` in connect-service.ts; `keyHelp` in the tool input and the card; the card's
help label in six languages; the tool, rule and browser-search wording. Stale words: `connectAt` / `setAsideStale` /
`restoreStale` in turn.ts and one sentence in `continueAfterConnect`. The fake engine's continuation without
directives now writes nothing (it echoed the note), so tests that read a connect result in the answer still see it
(the stale stretch comes back when nothing follows); tests that read it with a continuation that answers now check
it is gone, and one new test per area reads the result with a quiet continuation. Engine prompt pins re-recorded.
