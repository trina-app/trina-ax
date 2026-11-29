# A connection's whole life from the chat: honest address words, change a key on the card, team fixes

- Date (UTC): see the file name
- Branch: `fix/connect-address-honest` (follow-up of #786 `feat/connect-for-non-developers`)
- Status: done
- Where: server/src/chat/connect-service.ts, server/src/integrations/connections (refusal, text, service, tools),
  shared (tool input, card field), web (chat card, connector delete). Why: two real owner cases on potenlab (AI PM) and
  an audit of the connector lifecycle (docs/REPOSITORY-RULES.md)
- Version impact: minor (new optional tool inputs `replaceKey` and `another`, one card field; no migration)

## Goal

1. AI PM saved at its site's first page as an HTTP API: the key card warned "not AI PM's site" (false), said "CLI 토큰
   (PAT)", and after the key: "로그인은 됐지만 … 사용을 허용하지 않아요(HTTP 403). 서비스의 답: PAT is for /api/* only".
   The service named the path its key is for: the address was wrong, not the account.
2. "토큰 바꿔봐바" for a working AI PM connection: the AI said there was nothing to fix and sent the person to Settings.

## Scope (all general, nothing per service)

- A 401/403 whose answer names a path the address is not under, or a 403 at a site's first page: `wrong_base`, said as
  "주소가 맞지 않는 것 같아요" with the service's path; the AI gets the path and fixes the address with connect_service.
- Any other 403: lead with what the service said, assert no cause (address, key's permissions or account); a key
  connection never reads "sign in" (`key_scope`). Unreachable: "지금 서비스가 응답하지 않아요, 잠시 뒤에 다시". "API 키" → "키".
- The host caution reads a name of short words joined ("AI PM" on aipm.example).
- connect_service `replaceKey` with the person's own connection (or its address): the same card whatever its state, for a
  new key (checked before it replaces the old one; a refused new key puts the old one back), another account or more
  access (sign in again). `another`: one more connection of the same service. A team connection that does not work, asked
  by an owner or admin: its card here (who may use it is kept). The AI's rule says so, and plain words on the card.
- The "Connected services" lines name who added a team connection. Deleting a key connection says to delete the key at
  the service too.

Out (split, its own PR): sealing a key that sits inside an address (Settings stores it in the address field today).

## Tests

tests/unit/connect-lifecycle.test.ts; connect-card web unit (host caution); c-integrations-403 words; typecheck,
check:i18n, check:prepush, the connect/integration/url-gate/browser/chrome units, tests/security, under Bun 1.3.12.
