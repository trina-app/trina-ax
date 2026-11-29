# A connector's status follows real calls: "not connected" only on clear evidence

- Date (UTC): 2026-11-29 02:47
- Branch: `fix/connector-honest-status`
- Status: in progress
- Where: server/src/integrations/connections (check, api_request, view), server/src/chat/connect-service.ts (the chat
  card), shared (card and tool schemas), web (connector page, rows, chat card). Why: owner's real session with AI PM
  (docs/REPOSITORY-RULES.md)
- Version impact: patch (a connection's check and its words are fixed; one optional API field, no migration)

## Goal

The owner added AI PM (an HTTP API with a personal access token, PAT) on a chat card. Right after the key, the step said
"연결 안 됨"; moments later the AI read the account through the same connection. The owner: the key should be checked
by the agent with a real call, and only then should Trina say whether it works. The card also asked for an "API 키"
while the service calls it a PAT.

Root cause: an HTTP API's check is one GET of the saved base address (service.ts check), which is not an endpoint any
API documents. Its answer was read as the verdict on the key: anything but 2xx–4xx (a 5xx, a timeout, a network hiccup)
became `error`, the card said "연결하지 못했어요" and the step "연결 안 됨"; a 3xx/404 at the base became "connected"
(also a guess). The AI's api_request of a real endpoint (`/api/cli/me`) then answered 2xx and `used()` set it to
connected, so the page flipped.

## Scope

In:
1. Clear evidence only for "not connected": 401, 403 (the token refused; `no_access` stays an error), DNS/TLS/blocked
   address. Everything ambiguous (an unexpected HTTP status at the base, 3xx, 404, 5xx, 429, a timeout) is a neutral
   state, "아직 확인 못 했어요" (`unconfirmed`, derived from status `error` + an unclear reason: no migration).
2. Right after the card saves a key whose check was unclear: the card closes as saved (not "failed"), the step says
   "저장됨 · 확인 전", and the AI is told to confirm it at once with one harmless read call (a who-am-I, profile or
   small list endpoint) and say the result. The turn's instructions say the same for an unconfirmed HTTP connection on
   its next use.
3. The real call decides: 2xx → connected; 401 or a token-refusing 403 → needs a new key; anything else leaves it as it
   was. A 403 on api_request is read like the check's (today only 401 is).
4. Wording: connect_service takes `keyName` (the service's own word: PAT, token) and `keyHelp` (one line on where to get
   it); the card's label uses it, else "{name} API 키(토큰)". The tool tells the AI never to say it failed before trying.
5. Settings / Admin: the page and the rows show the neutral state with Check again, never "오류"; Admin's home does not
   list it as a problem.

Out: a stored per-connection check path (needs a migration and a UI); MCP's protocol answers (not_mcp, redirect) stay
errors: an MCP handshake is the real call there, not a guess.

## Steps

1. Server: `UNCLEAR_REASONS` in text.ts; HTTP check (2xx connected, 401/403 as now, other statuses `http_status:N`);
   view() sets `unconfirmed`; api_request 403; turn instructions line.
2. connect-service: outcome `unconfirmed` (card closes, AI told to verify), `keyName`/`keyHelp` on the card.
3. Shared: `Integration.unconfirmed`, `TurnConnectResult.state 'unconfirmed'`, card fields, ConnectServiceInput.
4. Web: ConnectionPage status + note, connectionRowStatus `unconfirmed`, ConnectCard label/help/outcome, admin home;
   six languages.
5. Tests on a mock that behaves like AI PM (base answers 404/500, `/api/cli/me` 200 with the right PAT, 401 otherwise).

## Decisions

docs/decisions/20261129-connector-honest-status.md.

## Risks

No migration (status stays `connected|needs_auth|error`). An older client ignores `unconfirmed` and shows "Error" as
before. An HTTP connection whose base answered 404 used to read "connected" and now reads "not confirmed yet" until its
first real call. Six languages for every new string.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, unit + security tests for connections and
connect_service, web unit tests; Bun 1.3.12.

## Result

(filled in at the end)
