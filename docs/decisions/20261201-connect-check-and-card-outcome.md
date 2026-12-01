# "Wrong address" only when the address's calls can never reach the path; the AI always learns a card's outcome

- Date: 2026-12-01
- Status: accepted
- Supersedes: narrows [20261129-connect-for-non-developers.md](20261129-connect-for-non-developers.md) ("wrong address"
  for an HTTP API) and adds to [20261129-connector-honest-status.md](20261129-connector-honest-status.md)
- Branch: fix/connect-check-wrong-base (the owner's run on 0.31.0)

- **Ask:** the owner added a key-based HTTP API from a chat's connect card. The card said "연결하지 못했어요: 주소가 맞지
  않는 것 같아요. 서비스는 이 키를 /api/* 경로에서 쓴다고 답했어요", and a later real call with the same saved
  connection worked. The AI raised the card twice and both times got "interrupted / no result", although the person had
  filled the card in and the connection was made.
- **Why it happened:**
  - The check is one GET of the saved base address. A 403 there whose words named a path the base was not under
    ("PAT is for /api/* only" at `https://host/`) was stored as `wrong_base`. But api_request builds every call under the
    base, so `/api/...` is reachable from `https://host/`: the base was only not an endpoint. A bare 403 at "/" was
    `wrong_base` too, though many APIs answer 403 at any path they do not route.
  - A card waits inside its tool call. When the answer ended while the card was open (Stop, an error, the stall guard,
    a restart), the call's result never reached the engine, so the resumed session showed the call as interrupted, and
    nothing told the next answer what the card did. The connection itself is made the moment the person presses Connect.
- **Rule:**
  - An HTTP API's base 403 is `wrong_base` only when the path the service names is out of reach of calls under the base
    (the base `/v2`, the key "for /api/v1/*"). A named path below the base, or a bare 403 at the first page, is
    `http_status:403`: "saved, not checked yet", and the AI's first real call decides. A refused token (401, 403
    invalid_token) is checked first and stays "needs a new key"; `insufficient_scope` and a plain 403 at the API's own
    base keep their reasons. An MCP address is called exactly, so its rule is unchanged.
  - Every card raised inside a call is kept until that call's result reaches the engine. One whose result never did is
    kept for the same person's next message in that chat, which carries `<earlier_cards>`: each card and what it came
    to. A connect card's outcome is read from its connection then (verified, saved but not verified, refused with code
    X, wrong address, dismissed, closed unfinished); any other card's from how it closed (answered with X and whether the
    call then did its work is not known, timed out, closed unanswered). Taken once.
  - connect_service results carry `happened`: one fact the AI can repeat (key saved and verified by a real call; saved
    but not verified; refused with code X; dismissed; closed with no answer), never "connected" for a key only saved and
    never "rejected" for a check that got no clear answer.
- **Left out:** the `<earlier_cards>` list lives in the server's memory; a restart loses it (that answer then says the
  restart interrupted it). No new table.
- **Tests:** `tests/unit/connect-check-real-call.test.ts` (held-out fake services: a base 404, a 403 naming a path below,
  a JSON list of allowed paths, a bare 403 at "/", a service under another path, a wrong key, no API access),
  `tests/unit/earlier-cards.test.ts` (a connect card filled in then Stop; a connect card finished normally; a delete card
  open at Stop; the words), and the updated pins in connect-lifecycle, connect-service and connect-continue.
- **Version impact:** patch (bug fixes; no API or schema change).
