# The MCP connector's registration keeps the return addresses it takes and drops the others

- Date: 2026-12-23
- Status: accepted
- Supersedes: the "Left out" note on VS Code in [20261223-mcp-loopback-redirect-paths](20261223-mcp-loopback-redirect-paths.md)
- Branch: fix/mcp-dcr-drop-unsupported-redirects

- **Ask:** VS Code could not connect to Trina AX as an MCP server. Its dynamic client registration always lists
  `https://insiders.vscode.dev/redirect`, `https://vscode.dev/redirect`, `http://127.0.0.1/` and
  `http://127.0.0.1:33418/`, and `register()` refused a whole list with any address it does not take.
- **Old rule:** registration answered `invalid_redirect_uri` when any entry of `redirect_uris` was not an allowed
  return address.
- **Rule:** a malformed list is still refused as a whole (not an array, empty, more than 10 entries, an entry that is
  not a string or is longer than 2048 characters). A well-formed list keeps, in order and without duplicates, the
  entries `redirectAllowed` takes (the same rule as before: Claude's and ChatGPT's hosted callbacks exactly, loopback
  ones in canonical form) and drops the others, as RFC 7591 3.2.1 lets a server do. The answer's `redirect_uris` is
  the registered list only, so a dropped entry is never stored or reflected, and authorize matches only what was
  stored. A list with no allowed entry is still `invalid_redirect_uri`, and is checked before a full client table
  makes room, so it never evicts anyone.
- **Why:** nothing that was refused before is accepted at authorize now; the only change is that one unsupported
  address no longer blocks an app whose other addresses are fine. No client depends on the refusal: the other apps
  checked in [20261223-mcp-loopback-redirect-paths](20261223-mcp-loopback-redirect-paths.md) (Claude, ChatGPT, Claude
  Code, Codex, mcp-remote, Gemini CLI, MCP Inspector) register one address, which is kept or refused exactly as
  before, and nothing of ours registers here (only tests call `register`; our own outbound OAuth client in
  `server/src/integrations/connections/oauth.ts` talks to other servers).
- **VS Code (source checked 2026-12-23, microsoft/vscode `main` at 25119fd2):** `fetchDynamicRegistration`
  (`src/vs/base/common/oauth.ts`) sends the four addresses above and reads only `client_id` from the answer. The
  desktop app (not a remote window) tries its loopback server first (`src/vs/workbench/api/node/extHostAuthentication.ts`
  `_createWithLoopbackServer`), at `http://127.0.0.1:33418/` or a free port when that one is taken
  (`src/vs/workbench/api/node/loopbackServer.ts`), and exchanges the code with the same address: that works now. Only
  if the person cancels or that flow fails does it offer the URL handler flow (`src/vs/workbench/api/common/
  extHostAuthentication.ts` `_createWithUrlHandler`), which always uses `https://vscode.dev/redirect` and is refused at
  authorize. Where the extension host is remote (`initData.remote.isRemote`) or in a browser (vscode.dev), VS Code has
  only that flow, so those still cannot sign in.
- **Left out:** allowing `https://vscode.dev/redirect` and `https://insiders.vscode.dev/redirect` as hosted callbacks
  like Claude's and ChatGPT's (it would let remote windows and vscode.dev sign in; a question for the owner, since that
  page then forwards the code to the editor). Client ID metadata documents (CIMD).
- **Tests:** `tests/security/remote-mcp-dcr-drop-redirects.test.ts` (VS Code's exact registration over HTTP, then
  authorize at 33418 and at another port, consent, token and an MCP call; dropped addresses refused at authorize; a
  mixed list keeps only the allowed entries and reflects none of the rest; a list with nothing allowed and malformed
  lists refused), `tests/unit/remote-mcp-oauth.test.ts` (what is stored; a refused list adds no client),
  `tests/security/remote-mcp-loopback-redirect.test.ts` (a mixed list is kept, not refused).
- **Version impact:** patch: a fix, VS Code can sign in; no API, data or setting changes.
