# A key inside a connection's address is sealed like any other key

- Date (UTC): see the file name
- Branch: `fix/key-in-address-sealed` (off origin/dev; split out of #808)
- Status: done
- Where: shared/src/secrets.ts (split an address into its visible part and its key parts), server/src/integrations/
  connections (store, service: save, check, calls, hider, a one-time pass over existing rows), server/src/chat/
  connect-service.ts (the chat card), shared (card and connect body fields), web (chat card), server/migrations 369.
  Why: an audit of the connector lifecycle (docs/REPOSITORY-RULES.md)
- Version impact: patch (a security fix; one migration, one optional card field and connect field)

## Goal

Some services give an address with the key inside it: a query value (`…/mcp?api_key=sk_…`) or a path token
(`…/api/mcp/s/<token>/mcp`). Settings saves such an address as typed, so the key sits in plain text in the `url` column,
in Settings, in audit details and wherever the address is shown or read. The chat refuses such an address outright
(connect-service.ts "secret in input"), so the service cannot be connected from the chat at all.

## Rule

- On save (Settings create and update, the chat card): the address is split. Every query value whose name reads as a key
  (or is `key`) with a secret-looking value, and every path segment that looks like a key (shared keyPart: an id, a
  generated run, a long mixed value, long hex), is replaced by `••••`. The visible address keeps the marks; the key
  parts are sealed for that connection (their own AAD `<connection>:address`) in a new column, `url_secret_enc`.
- Per request (check, MCP calls, HTTP API calls): the address is rebuilt from the sealed parts in memory, only on the
  way out. The AI, logs, audit and the UI see only the address with marks. The parts are hidden in what the service
  answers (the hider), like a stored key.
- Existing rows: a one-time pass at start seals the key parts of any saved address that has them (migration 369 adds the
  columns; the sealing needs the key box, so it runs in code, idempotent, logged by id only).
- The chat: an address the AI fills in that holds a key is never stored or shown with it. The card shows the address with
  marks and asks the person to paste the service's full address (with its key) into a sealed field, like a key; the
  server checks that it is the same address apart from the key parts, then saves it split.
- A host label that is a key is still refused (rare; it reaches name servers before any request).
- Templates and requests (shared addresses) keep refusing a key in the address: each person adds their own.

## Tests

shared split unit; save and update in Settings (masked url stored, the key never in the row, audit, view, logs), the
check and a call reach the real address; the hider; the one-time pass for an old row; the chat card (sealed full
address, a different address refused, the AI result without the key); tests/security; typecheck, check:i18n,
check:prepush under Bun 1.3.12.

## Result

Built as planned. The address key columns are bookkeeping for the safe-ops policy epoch (like secret_enc; the address
itself stays policy). Rollback: an older server reads the address with its marks and the service refuses it; nothing
leaks. Tests: tests/unit/c-address-keys.test.ts (7), the chat card web unit, connect-service and safe-ops epoch updated.
