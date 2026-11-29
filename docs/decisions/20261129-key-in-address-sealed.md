# A key inside a connection's address is sealed like any other key

- Date: 2026-11-29
- Status: accepted
- Supersedes: none (the chat's refusal of an address with a key, connect-service.ts "secret in input", for the address)
- Branch: fix/key-in-address-sealed (a connector lifecycle audit; split out of #808)

- **Ask:** some services give an address with the key in it (a path token, `?api_key=…`). Settings saved it in plain text
  in the address; the chat refused it, so such a service could not be connected from the chat at all.
- **Rule:**
  - On save (Settings and the chat card) the address is split: path segments that look like a key and key-named query
    values with a secret-looking value become `••••`, replaced in place as written (nothing else is re-encoded); the key parts are sealed for that connection (their own AAD,
    `<connection>:address`, migration 369 `url_secret_enc`). The visible address keeps the marks: the UI, the AI, audit
    rows and logs never see the key. An address sent back as shown keeps its key; a new full address replaces it.
  - Each request (the check, MCP calls, an HTTP API's calls, the sign-in lookup) rebuilds the real address in memory on
    the way out. The key parts are hidden in what the service answers, like a stored key.
  - Saved rows: sealed once when the connections service starts (idempotent, logged by count and id only).
  - The chat: the AI writes the address with `••••` where the key goes (an address it got with the key is split the same
    way and never shown with it); the card asks the person to paste the service's full address into a sealed field, and
    the server takes it only when it is the card's address apart from its key parts.
  - A host label with a known key pattern, or a key after "#", is refused: it cannot be sealed. A generated host (a
    function URL, app-<hash>, a UUID subdomain) is an address, not a key.
  - The sign-in lookup uses the address with its marks: the resource it names goes to the sign-in server and the
    browser, which never see the key part. An HTTP API's calls (the base's query copied in) get the key parts back.
  - Templates and requests still refuse a key in the address (each person adds their own).
- **Rollback (no reader level, as migration 338 / store.ts secretHere):** the sealed value names the marked address it
  belongs to (`boundUrl`), and the keys are used only while the saved address is exactly that. An older build still
  opens the database: it calls a marked address and that connection fails (nothing leaks), and an address it edits to
  another host or path never gets the key when the new build runs again. A call built on the address (an HTTP API's)
  gets only the base address's own marks filled, and api_request refuses the mark in a path or query the AI wrote.
- **Version impact:** patch (a security fix; one migration, one optional card field).
