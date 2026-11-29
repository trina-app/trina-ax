# A wrong address is said as the address; a working key changes on the same card; a 403 asserts no cause

- Date: 2026-11-29
- Status: accepted
- Supersedes: the "ask the owner" words for any 403 in [docs/decisions/20261129-connector-honest-status.md](20261129-connector-honest-status.md)
  (the no_access wording only)
- Branch: fix/connect-address-honest (two owner cases with AI PM on potenlab, and a lifecycle audit)

- **Ask:** AI PM saved at its site's first page answered "PAT is for /api/* only" (403) and the card said the account was
  not allowed; asked to change a working key, the AI said nothing needed fixing. The owner: "얘 왜 토큰도 못바꾸지?"
- **Rule:**
  - A 401/403 whose answer names a path the saved address is not under, or a 403 at a site's first page, is
    `wrong_base` (only a 403: a 401 refuses the key itself; one path from the root, never "//" or "..", on the same host): "주소가 맞지 않는 것 같아요" with the path the service named (its own answer, not a guess); the AI fixes
    the address with connect_service. Any other 403 leads with what the service said and asserts no cause. A key
    connection never reads "sign in".
  - The person's own connection (or an admin's team connection) gets its card on request whatever its state:
    `replaceKey` for a new key (tried in memory first and written only once the service took it; a refused or unclear one
    writes nothing and the old key keeps working; an unclear one is saved only on the person's own "save anyway"),
    another account or more access. `another` adds one more connection of the same service. The AI never reads a key off
    a screen; it may offer to delete the old key at the service only on the person's own click or OK.
  - The host caution reads a name of short words joined ("AI PM" on aipm.example).
- **Left out:** sealing a key inside an address (its own PR).
- **Version impact:** minor.
