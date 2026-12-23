# MCP connector sign-in: any path on a loopback redirect

- Date (UTC): 2026-12-23 02:27
- Branch: `fix/mcp-loopback-redirect-paths`
- Status: done
- Where: server/src/connectors/remote-mcp (the connector's OAuth). Why: apps that sign in on the computer use other
  loopback paths than `/callback` (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a bug fix, more MCP apps can sign in; no API, data or setting changes

## Goal

`policy.ts` takes a loopback redirect only at the path `/callback`, so `mcp-remote` (`http://localhost:<port>/oauth/callback`),
Gemini CLI / Antigravity (`http://localhost:<port>/oauth/callback`), MCP Inspector (`/oauth/callback`) and VS Code
(`http://127.0.0.1/`) stop at `400 invalid_redirect_uri` when they connect to Trina AX as an MCP server.

## Scope

In: a loopback redirect (`http://localhost`, `http://127.0.0.1`, `http://[::1]`) may have any plain path; at authorize the
path must be the registered one exactly and only the port may differ (RFC 8252 7.3, 8.3). The token exchange still needs
the exact redirect_uri used at authorize. Strict form: the URI must be in canonical form (its parsed href equals the
string), no `%`, `\`, `?`, `#`, userinfo, empty or dot segments.
Out: Claude's and ChatGPT's hosted callbacks stay exact; no other https redirect; no private-use schemes (Cursor's
`cursor://`); dropping disallowed entries at registration (VS Code also registers `https://vscode.dev/redirect`).

## Steps

1. policy.ts: a new `loopback()` check and `redirectMatches` comparing hostname and path.
2. tests/unit/remote-mcp-policy.test.ts and a service-level test in remote-mcp-oauth: accept and reject cases.
3. Decision file, changes/ note, the comment in web/src/lib/connectors.ts.

## Decisions

docs/decisions/20261223-mcp-loopback-redirect-paths.md. Changes the loopback part of the Codex/ChatGPT connector client
note in docs/DECISIONS.md (2026-11-07).

## Risks

Security: a loosened redirect check leaks codes. Kept: loopback host literals only, http only for loopback, exact path,
PKCE S256 required, exact redirect at token time. No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/remote-mcp-*.test.ts`, tests/security.

## Result

policy.ts takes `http://` to `localhost`, `127.0.0.1` or `[::1]`, any port, any plain canonical path; authorize needs the
registered host and path (port free); token exchange unchanged (exact). Differs from the plan: `remote-mcp-http.test.ts`
expected Codex's `/callback/<id>` to be refused; it is taken now (by design). VS Code still fails at registration
(its list includes `https://vscode.dev/redirect`), left for a separate decision. PR: see the branch's PR into dev.
