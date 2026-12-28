# MCP sign-in registration keeps the return addresses it takes and drops the rest (VS Code)

- Date (UTC): 2026-12-23 03:32
- Branch: `fix/mcp-dcr-drop-unsupported-redirects`
- Status: done
- Where: `server/src/connectors/remote-mcp/`. Why: the MCP connector's OAuth registration lives there (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch: a fix, VS Code can sign in; no API, data or setting changes

## Goal

VS Code cannot connect to Trina AX as an MCP server. Its dynamic client registration
(`fetchDynamicRegistration`, microsoft/vscode `src/vs/base/common/oauth.ts`) always sends four return addresses:
`https://insiders.vscode.dev/redirect`, `https://vscode.dev/redirect`, `http://127.0.0.1/` and
`http://127.0.0.1:33418/`. `register()` refuses the whole request when any entry is not allowed, so the two vscode.dev
addresses make it answer `invalid_redirect_uri`, although the two loopback ones are fine (#1562).

## Scope

In: RFC 7591 3.2.1 lets the server replace or drop requested metadata. Registration keeps the entries the policy takes,
drops the others and returns the registered list in `redirect_uris`. A list with no allowed entry is still refused
with `invalid_redirect_uri`; a malformed list (not an array, empty, over 10 entries, an entry that is not a string or is
over 2048 characters) is still refused as a whole. Authorize with a dropped address is refused (it was never
registered).
Out: no rule changes for hosted callbacks: `https://vscode.dev/redirect` and `https://insiders.vscode.dev/redirect` stay
refused (VS Code's desktop app signs in through its loopback server first; vscode.dev and remote windows use the URL
handler flow, which needs them: a separate decision for the owner). No CIMD.

## Steps

1. `oauth.ts register()`: shape checks first, then filter with `redirectAllowed`, de-duplicate, refuse when empty.
2. Tests: `tests/unit/remote-mcp-oauth.test.ts` or `remote-mcp-http.test.ts` (mixed list over HTTP: 201 and only the
   allowed ones returned, nothing dropped reflected), `tests/security/` (mixed list, dropped address refused at
   authorize, all-bad list refused, VS Code's exact list register → authorize → consent → token → an MCP call).
3. Docs: `docs/INTEGRATIONS.md` (client list), new decision `docs/decisions/20261223-mcp-dcr-drop-unsupported-redirects.md`
   and its pointer in `20261223-mcp-loopback-redirect-paths.md` "Left out", `docs/CONNECTIONS.md` row (VS Code),
   `changes/mcp-dcr-drop-unsupported-redirects.md`.

## Decisions

New: `docs/decisions/20261223-mcp-dcr-drop-unsupported-redirects.md`. Changes the "Left out" part of
`docs/decisions/20261223-mcp-loopback-redirect-paths.md`.

## Risks

Security: dropping must never widen what is registered: each kept entry passes the same `redirectAllowed` as before,
the dropped ones are not stored, and authorize still matches only stored entries. A client that relied on a refusal to
learn that one of its addresses is not taken now gets a client without it; the response lists what was registered,
which RFC 7591 3.2.1 says the client must use. No other client of ours registers here (checked: only tests call
`register`). No migration, no UI, no i18n.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/remote-mcp-*.test.ts`,
`bun test tests/security/remote-mcp-*.test.ts`.

## Result

Built as planned. `register()` checks the list's shape (array, 1-10 entries, strings of at most 2048 characters) as a
whole, then keeps the entries `redirectAllowed` takes and drops the rest; none kept is `invalid_redirect_uri`, checked
before a full client table makes room. VS Code's exact registration now gets a client with `http://127.0.0.1/` and
`http://127.0.0.1:33418/`; its desktop loopback sign-in works end to end (security test). vscode.dev stays refused,
so VS Code's URL-handler way (remote or browser windows) still does not sign in: left for the owner.
`docs/CONNECTIONS.md` row also names VS Code. Decision:
`docs/decisions/20261223-mcp-dcr-drop-unsupported-redirects.md`.
