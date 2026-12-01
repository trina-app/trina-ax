# The connect check judges by real calls; the AI always learns a card's outcome

- Date (UTC): 2026-12-01 02:45
- Branch: `fix/connect-check-wrong-base`
- Status: done
- Where: server (integrations/connections, chat). Why: the owner's run on 0.31.0 (a key-based HTTP connector added from a
  chat's connect card) said "address wrong" for a key a later real call used, and the AI got "interrupted / no result"
  for two cards the person had filled in (see docs/REPOSITORY-RULES.md)
- Version impact: patch, bug fixes in the connect check and in what the AI is told; no API or schema change

## Goal

(a) A key-based HTTP API whose base address answers 403 with words naming a path *under* that base ("PAT is for
/api/* only" at `https://host/`) was stored as `wrong_base`, and the card said "연결하지 못했어요: 주소가 맞지 않는
것 같아요". But api_request builds every call under the base, so `/api/...` is reachable and the key worked. The check
must say "wrong address" only when the address really is wrong: calls built under it can never reach the path the
service names. Anything else at the base address (that path is reachable, or a bare 403 at the first page) says
nothing clear: "saved, not checked yet" (the existing unconfirmed outcome), confirmed by the AI's first real call.

(b) A card's tool call whose result never reached the engine (the answer was stopped, ended with an error, or the
server stopped while the card was open or its call was finishing) leaves the resumed session with "interrupted / no
result", and nothing told the next answer what the card did. Every card kind: the turn remembers each card it raised
whose result did not reach the AI, and the person's next message in that chat carries `<earlier_cards>` with each
card's real outcome (a connect card: read from its connection as it is then).

(c) connect_service results carry `happened`: one fact the AI can repeat (key saved and verified by a real call; saved
but not verified; refused by the service with code X; address wrong; dismissed; closed unanswered).

## Scope

In: refusal.ts wrongBase (reachable-path rule, HTTP vs MCP), service.ts check (HTTP base 403 rules), turn.ts card
outcome bookkeeping + next-turn block, connect-service.ts result facts (result functions and the end of the tool only).
Out: persisting the outcome across a server restart (kept in memory on the runtime; the restart note covers it), any UI
change.

## Steps

1. wrongBase(url, status, said, { under }) : an HTTP API (calls under the base) is wrong only when the named path is
   neither under the base nor above it; a bare 403 at "/" is no longer `wrong_base` for an HTTP API.
2. service.ts check: an HTTP base 403 that is not a refused token and not a real wrong address -> `http_status:403`
   (unconfirmed).
3. turn.ts: track cards raised per call; mark delivered when the call returns while the answer still runs; at finish,
   the undelivered ones go to the runtime per chat and person; the next turn's message gets `<earlier_cards>`.
4. connect-service.ts: a describer for its card's outcome (registered with the turn); `happened` on every result.
5. Tests: held-out fake services for (a); a stopped answer with a filled connect card and with an ask card for (b);
   result facts for (c).

## Decisions

docs/decisions/20261201-connect-check-and-card-outcome.md (wrong address only when unreachable; the next answer is
told a card's outcome its call could not deliver).

## Risks

No migration. The `wrong_base` text keys stay. Tests that pinned the old rule are updated to the new one.

## Tests

`bun run typecheck`, `bun test ./tests/unit/connect-lifecycle.test.ts`, connect-service, c-connector-honest-status,
connect-continue, the new tests.

## Result

Built as planned. refusal.ts wrongBase takes `under` (an HTTP API) and baseNotEndpoint; service.ts check stores
`http_status:403` for a base 403 that points below the base or is bare at "/" (a JSON error's own path list is read
too). chat/earlier-cards.ts keeps undelivered cards per chat and person (turn.ts runAsCall marks delivery,
finish keeps the rest), and the next message carries `<earlier_cards>`. connect-service.ts: `happened` on every
result and a describer for its card. Tests: connect-check-real-call, earlier-cards (new); pins updated in
connect-lifecycle, connect-service, connect-continue.
