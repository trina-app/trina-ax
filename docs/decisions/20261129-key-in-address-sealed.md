# A key inside a connection's address is sealed like any other key

- Date: 2026-11-29
- Status: accepted
- Supersedes: none (the chat's refusal of an address with a key, connect-service.ts "secret in input", for the address)
- Branch: fix/key-in-address-sealed (a connector lifecycle audit; split out of #808)

- **Ask:** some services give an address with the key in it (a path token, `?api_key=…`). Settings saved it in plain text
  in the address; the chat refused it, so such a service could not be connected from the chat at all.
- **Rule:**
  - On save (Settings and the chat card) the address is split: path segments that look like a key and key-named query
    values with a secret-looking value become `••••`; the key parts are sealed for that connection (their own AAD,
    `<connection>:address`, migration 369 `url_secret_enc`). The visible address keeps the marks: the UI, the AI, audit
    rows and logs never see the key. An address sent back as shown keeps its key; a new full address replaces it.
  - Each request (the check, MCP calls, an HTTP API's calls, the sign-in lookup) rebuilds the real address in memory on
    the way out. The key parts are hidden in what the service answers, like a stored key.
  - Saved rows: sealed once when the connections service starts (idempotent, logged by count and id only).
  - The chat: the AI writes the address with `••••` where the key goes (an address it got with the key is split the same
    way and never shown with it); the card asks the person to paste the service's full address into a sealed field, and
    the server takes it only when it is the card's address apart from its key parts.
  - A key in a host label or after "#" is refused: it cannot be sealed (a host name reaches name servers first).
  - Templates and requests still refuse a key in the address (each person adds their own).
- **Rollback:** an older server reads the address with its marks and the service refuses it; nothing leaks.
- **Version impact:** patch (a security fix; one migration, one optional card field).
