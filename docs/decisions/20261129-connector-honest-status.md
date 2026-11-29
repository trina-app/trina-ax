# A connector says "not connected" only on clear evidence; a real call decides the rest

- Date: 2026-11-29
- Status: accepted
- Supersedes: none
- Branch: fix/connector-honest-status (the owner, AI PM connected from a chat)

- **Ask:** the owner added AI PM (an HTTP API with a personal access token) on a chat card, at its site's address
  `https://aipm.potenlab.dev/`. The step said "연결 안 됨", then the AI said it had checked it and named the account,
  then the page said the key was refused: "실제로는 연결도 안되었었네". The owner: the agent should check the key with a
  real call and judge; "overtuning은 안된다".
- **Why it happened:** (1) an HTTP API's check was one GET of the saved address, and its answer was taken as the
  verdict on the key: an unclear answer (a 5xx, a timeout) became `error`, a redirect or 404 became "connected". (2) The
  saved address was the site's first page (it sends to /login), not an API or MCP address. (3) Nothing in the AI's
  instructions tied "it works" to that connection's own call, so an account seen another way (a browser, a command, a
  memory) was reported as the connection working.
- **Rule:**
  - Only clear evidence reads as not connected: a 401 or 403 (a refused token or missing scope needs a new key; any
    other 403 at the check: the account may not use it), a DNS, TLS or blocked address, an MCP address that does not
    answer the handshake.
  - Anything unclear (`text.ts UNCLEAR_REASONS`: an unexpected HTTP status, a site's web page answering 2xx at an HTTP
    API's base without needing the key, no answer in time, an answer too large) is
    "아직 확인 못 했어요" / "Not checked yet", quiet, never "오류". Stored as status `error` with that reason (no
    migration); the API adds `unconfirmed: true`. Such an HTTP API stays offered to the AI.
  - After a chat card saves a key whose check was unclear, the card closes as saved (step "저장됨 · 확인 전") and the AI
    is told to confirm it at once with one harmless read call; its turn instructions say the same on its next use.
  - The latest real call sets the status: 2xx connected; 401 or 403 `invalid_token` needs a new key; anything else
    changes nothing.
  - An MCP address that is a site's own first page (no path) and redirects or does not answer as MCP: said plainly, it
    is not an MCP or API address, enter the one from the service's docs. No guessing of paths, nothing per service.
  - One rule for the AI: a connection works only after its own call succeeded in this chat; something seen another way
    is said with that way, never as the connection working.
  - The key field reads "{name} API 키(토큰)".
- **Left out (owner: no over-tuning):** endpoint discovery by trying paths, the service's own word for its key on the
  card, a stored check path per connection.
- **Tests:** `tests/unit/c-connector-honest-status.test.ts` on fakes that behave like AI PM (base 404/500/timeout,
  `/api/cli/me` 200 with the right PAT and 401 otherwise; its site's first page 307 to /login);
  `web/test/unit/connection-unconfirmed.test.tsx`.
- **Version impact:** patch (a connection's check and its words; one optional API field, no migration).
