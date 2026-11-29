# A connector says "not connected" only on clear evidence; a real call decides the rest

- Date: 2026-11-29
- Status: accepted
- Supersedes: none
- Branch: fix/connector-honest-status (the owner, AI PM connected from a chat)

- **Ask:** the owner added AI PM (an HTTP API with a personal access token) on a chat card. Right after the key the step
  said "연결 안 됨"; moments later the AI read the account through the same connection. "키를 넣으면, 그걸 가지고
  에이전트가 확인을 좀 해주고 되든 안되든 판단을 해야할 거 같은데? 무턱대고 안된다고 하니깐 빡치잖아". The card also
  asked for an "API 키" while AI PM calls it a PAT.
- **Why it happened:** an HTTP API's check was one GET of the saved base address, which no API documents as an
  endpoint. Its answer was taken as the verdict on the key: a 5xx, a timeout or a network hiccup became `error` (card
  "연결하지 못했어요", step "연결 안 됨"), while a 3xx or 404 there became "connected", a guess too. The AI's first
  real call (api_request of `/api/cli/me`) answered 2xx, and `used()` turned it connected.
- **Rule:**
  - Clear evidence only shows "not connected" (or "needs a new key"): a 401; a 403 (a refused token or missing scope:
    a new key or sign-in; any other 403: the account may not use it, as before); a DNS, TLS or blocked address; for an
    MCP server, an address that does not answer the MCP handshake (the handshake is that protocol's real call).
  - Anything else is unclear (`text.ts UNCLEAR_REASONS`: an unexpected HTTP status, no answer in time, an answer too
    large) and shows "아직 확인 못 했어요" / "Not checked yet", quiet, never "오류", "Needs attention" or a line on Admin's
    home. It is stored as status `error` with that reason (no migration) and the API adds `unconfirmed: true`.
  - An HTTP API whose check was unclear stays offered to the AI. Right after the card saves its key, the card closes as
    saved (step "저장됨 · 확인 전"), and the AI is told to confirm it at once with one harmless read call (a who-am-I,
    profile or small list endpoint) and say what it showed; the turn's instructions say the same on its next use.
  - The latest real call sets the status: a 2xx makes it connected; a 401 or a 403 that names the token invalid makes it
    need a new key (api_request now reads that 403 too); anything else changes nothing. Any other 403 on one call may be
    that path's permission, not the key's, so it changes nothing.
  - A key is asked for in the service's own word: connect_service takes `keyName` ("PAT") and `keyHelp` (one line on
    where to get it); without them the card says "{name} API 키(토큰)". The AI never says a key or connection does not
    work before a real call was refused.
- **Left out:** a stored "check path" per connection (needs a migration and an edit field); the AI's real call covers
  it. An MCP server's empty tool list stays "connected" with its note (it is not shown as a failure).
- **Tests:** `tests/unit/c-connector-honest-status.test.ts`, on a fake service that behaves like AI PM (its base answers
  404 or 500, `/api/cli/me` answers 200 with the right PAT and 401 otherwise).
- **Version impact:** patch (a connection's check and its words; one optional API field, no migration).
