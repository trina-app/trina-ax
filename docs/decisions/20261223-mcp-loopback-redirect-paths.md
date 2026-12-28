# The MCP connector's sign-in takes any plain path on a loopback address

- Date: 2026-12-23
- Status: accepted
- Supersedes: the loopback part of "Codex and ChatGPT as connector clients" in the archive (docs/DECISIONS.md, 2026-11-07)
- Branch: fix/mcp-loopback-redirect-paths (teammate report, 2026-12-22)

- **Ask:** `mcp-remote` (`http://localhost:<port>/oauth/callback`) and Antigravity's built-in OAuth stopped at
  `400 invalid_redirect_uri` when connecting to Trina AX as an MCP server: `server/src/connectors/remote-mcp/policy.ts`
  took a loopback return address only at the path `/callback`.
- **Old rule:** Claude's and ChatGPT's hosted callbacks exactly; otherwise `http://localhost` or `http://127.0.0.1`, any
  port, path exactly `/callback`, no userinfo, query or fragment. At authorize a loopback address matched a registered
  one with the same host (port free); the token exchange needed the exact address used at authorize.
- **Rule:** the hosted callbacks stay exact. A loopback return address is plain `http://` to `localhost`, `127.0.0.1`
  or `[::1]` (RFC 8252 7.3, 8.3; MCP authorization "redirect URIs must be localhost or https"), any port but 0, any plain path,
  and only in canonical form: the parsed URL's href is the string itself, so no other spelling of a host (`127.1`,
  `0x7f.0.0.1`, `2130706433`, `[0:0::1]`, `[::ffff:127.0.0.1]`, upper case), no `.`/`..` or empty segment (`//`), no
  `%`, `\`, `@`, whitespace, query or fragment, at most 512 characters of path. The path is checked segment by
  segment with a single character class per segment (no nested quantifier, so a crafted path cannot make the check
  backtrack: a 500-character path answers in well under a millisecond). The consent page shows a loopback return
  address whole (`redirectUri`), its path included, since the path is part of what was registered; a hosted one stays
  its origin. At authorize the address must be a
  registered one exactly, or a registered loopback one with the same host and the **same path** where only the port
  differs. The token exchange is unchanged: the exact address used at authorize. PKCE S256 stays required.
- **Why:** RFC 8252 lets a native app pick its own path and a free port; the protections that matter are a loopback
  literal host, an exact path and the exact address at token time. Hosts that only look like loopback
  (`localhost.evil.test`, `127.0.0.1.evil.test`, `sub.localhost`, `localhost.`) and https to loopback stay refused.
- **Clients checked in their source (2026-12-23):** mcp-remote `http://localhost:<port>/oauth/callback` (`127.0.0.1`
  on Windows, `[::1]` with `--host`); Gemini CLI `http://localhost:<port>/oauth/callback` (Antigravity's built-in OAuth
  fails with the same path; its source is closed); MCP Inspector `http://localhost:6274/oauth/callback` (web) and
  `http://127.0.0.1:6276/oauth/callback` (TUI); Codex `http://127.0.0.1:<port>/callback` (it adds `/<id>` when the
  server does not say it sends `iss`; ours does, and `/callback/<id>` is taken now too); Claude Code `http://localhost:<port>/callback` (worked before); VS Code
  registers `http://127.0.0.1/` and `http://127.0.0.1:33418/` beside `https://vscode.dev/redirect` and
  `https://insiders.vscode.dev/redirect`.
- **Left out:** VS Code's registration still fails as a whole, because it also lists the vscode.dev addresses and
  registration refuses a list with any address it does not take; dropping such entries at registration (RFC 7591
  3.2.1 lets a server do it) is a separate decision, made in
  [20261223-mcp-dcr-drop-unsupported-redirects](20261223-mcp-dcr-drop-unsupported-redirects.md). Cursor's `cursor://anysphere.cursor-mcp/oauth/callback` (a
  private-use scheme) stays refused; newer Cursor builds use `http://localhost:8787/callback`, which works. Client ID
  metadata documents (CIMD) are still not supported.
- **Tests:** `tests/unit/remote-mcp-policy.test.ts` (accept and reject cases),
  `tests/security/remote-mcp-loopback-redirect.test.ts` (register, authorize, consent and token exchange per app;
  another host, path or port refused; port 0; a 500-character crafted path answers under 50 ms; the consent page's
  address), `web/test/unit/connector-consent-browser.test.tsx` (the address shown), `tests/unit/remote-mcp-http.test.ts` (Codex's `/callback/<id>` registers now).
- **Version impact:** patch: a fix, more MCP apps can sign in; no API, data or setting changes.
