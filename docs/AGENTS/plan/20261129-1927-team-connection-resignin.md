# A sign-in connection never reads "key" (and a key one never "sign in"); the AI fixes the listed connection first; a memory refused for an address is kept without it

- Date (UTC): 2026-11-29 19:27
- Branch: `fix/team-connection-resignin`
- Status: done
- Where: server/src/chat (connect-service.ts, tools.ts remember, prompt.ts), server/src/integrations/connections (text.ts,
  store.ts, tools.ts "Connected services"), web (ConnectionPage errorLine, Admin home, search). Why: the connection
  words and the AI's connect and memory rules live there (see docs/REPOSITORY-RULES.md)
- Version impact: patch. Wording and AI guidance fixes to existing flows; no API, setting or migration.

## Goal

The owner (an admin of a hosted team, on 0.25.0) asked Trina to connect Higgsfield. The team connection "Higgsfield"
(`https://mcp.higgsfield.ai/mcp`, sign-in) had stopped. Trina first went to Higgsfield's API key pages, called the
connection "key needed", said it could not show a re-sign-in card for a team connection, then installed Higgsfield's CLI
in the dev environment and said a memory "was not saved; write it again or add it in Settings › Memory".

- A: what the AI is told about a connection that stopped is `stateOf` (connect-service.ts): "needs a sign-in or a new
  key" for every connection, so a sign-in connection is read as needing a key. The person's words have the same mix:
  `refused` / `scope` / `keyMember` (text.ts) and the page's "서비스가 키나 로그인을 받아 주지 않았어요" (errorLine) for
  both kinds; Admin home and search call a refused key "Sign-in needed".
- B: on 0.25.0 a broken team connection asked for by its address answered "an admin can fix it in Admin" with no card.
  dev already gives an owner or admin the reconnect card (#808, docs/decisions/20261129-connect-address-honest.md):
  nothing to change.
- C: an auto memory refused because it names an address the person did not write is told "keep the lesson without it"
  and, in the same note, "do not try again with other wording", while the rule says "if remember answers kept: false,
  do not retry". The AI cannot retry without the address, gives up and tells the person to type it, against the
  decision that refused saves are silent (docs/decisions/20261122-auto-memory.md).
- D: nothing tells the AI that a service already listed under "Connected services" is reached through that connection:
  fixed as its line says, before an API key page, a command-line tool or another address of the same service.

## Scope

In:
- A: `stateOf` by sign-in method; `reasonText` takes the method (key or sign-in) and picks a key-only or sign-in-only
  sentence for `refused`, `scope` and the member line; store.ts passes it; the page's error line and the Admin home /
  search labels by method (six languages).
- C: the address and contact skips say to call remember once more with the lesson without it, and not to bring it up;
  the rule's "do not retry" names that exception.
- D: one line in "Connected services" when a listed connection is not usable now.

Out: B (done on dev). A team connection limited to other people, asked for by an admin who is not among them, is still
not offered on the admin's card (only the team request sees it): left as is. E (the CLI login kept in the dev
environment's home): report only.

## Steps

1. text.ts: `signin_refused`, `signin_scope`, `keyMemberKey`, `signInMember`; `reasonText`'s last argument may be
   'sign_in'. store.ts view passes it.
2. connect-service.ts `stateOf` by method.
3. web errorLine + overview + SearchDialog: words by method; i18n keys in six languages.
4. tools.ts (connections): the existing-connection line. chat/tools.ts remember notes; prompt.ts memory rule.
5. Tests: reasonText by method, stateOf through the connect tool, the Connected services line, the remember note,
   web errorLine. Engine prompt pins re-recorded.

## Decisions

None new: follows docs/decisions/20261129-connect-address-honest.md ("A key connection never reads sign in") the other
way round too, and the "skipped silently" rule of docs/decisions/20261122-auto-memory.md.

## Risks

Prompt and tool-text changes (pins re-recorded). Six languages for new strings. No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, tests/unit/connect-*.test.ts, c-integrations-*,
auto-memory tests, web connection page unit, engine-prompt-pin.

## Result

Built as planned, plus two more places with the same mix: a sign-in template's line in "Connected services" said
"the user's own key", and a refused call said "the stored key or sign-in"; both follow the method now. Words:
`needsWhat` / `stateOf` (connect-service.ts), `reasonText(..., 'sign_in' | true)` with `signin_refused`, `signin_scope`,
`signInMember`, `keyMemberKey` (text.ts; a connection whose method is unknown or none keeps the old words), the page's
`connectors.err.keyOnly|signInOnly|scopeKey|scopeSignIn`, `integrations.status.needs_key`, `search.attn.key`. The AI:
`FIX_LISTED_FIRST` in "Connected services" only when a listed connection is not usable now; the remember notes'
`withoutIt` and one clause in `AUTO_MEMORY_RULE`. Engine prompt pins re-recorded. docs/CONNECTIONS.md unchanged: no
connection mode or surface was added or removed (wording and AI guidance only). Merged origin/dev (with #821) before
the PR.
