# Trina AX in Chrome connects to a team that is reached through the relay

- Date (UTC): 2026-12-23 02:30
- Branch: `fix/chrome-ws-relay`
- Status: done
- Where: server/src/relay-client. Why: the relay client is the team server's side of relayed connections (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch — a bug fix; no protocol, frame or setting changes

## Goal

A team reached through the relay (every Trina Cloud team, a self-hosted team with a relay address) could not keep a
Trina AX in Chrome connection: pairing worked (HTTP), but the extension stayed "Offline. Trying to reconnect..." and
browser tool calls failed with "extension isn't connected". A team on its own address (direct HTTPS) worked.

Cause: the relay client handed **every** relayed WebSocket to the realtime hub (the app's `/api/ws`), whatever its
path. `/api/chrome/ws` never reached `chrome/links.ts`: the hub answered 101 with the extension's subprotocol, then
refused it as a page window (no `windowId`: 4400), and the extension (which treats 4400 as "try again") retried for
ever without ever seeing `hello`.

After the fix a relayed WebSocket takes the same route as a direct one, so the extension connects through the relay.

## Scope

In:
- The relay client asks the app (`ctx.appFetch`) to route a relayed WebSocket, with a stand-in for Bun's
  `server.upgrade`: the route that matches the path answers (its own checks, subprotocol and refusals, as on a direct
  connection) and its open/message/close handlers drive the relay stream. Every WebSocket route works through the relay
  the same way, today and later.
- `/api/ws` attaches through `ctx.services.realtime` (the same hub in production) so both paths share one seam.
- The extension closes a socket that answers no `hello` within 15 s after its auth frame and tries again, so a
  silent proxy can never leave it waiting for good.

Out: a new popup state for "the team server did not answer" (the existing "Offline. Trying to reconnect" stays).

## Steps

1. `RelayClientOptions.routeWs` replaces `attachWs`: answer a Response to refuse (its status goes to the browser),
   or a subprotocol and an `attach(ws)`.
2. `server/src/relay-client/upgrade.ts`: routeWs through the app with a virtual `server.upgrade`.
3. `routes/ws.ts` attaches through `ctx.services.realtime`.
4. Extension hello watchdog.
5. Tests: the real app behind an in-process relay: `/api/chrome/ws` answers `hello` to a live link's token and 4401
   to a bogus one; a page origin is refused 403; `/api/ws` still reaches the hub.

## Decisions

[docs/decisions/20261223-chrome-ws-relay.md](../../decisions/20261223-chrome-ws-relay.md) (replaces the relayed
WebSocket line of the F relay section in the archive).

## Risks

No migration. The relayed `/api/ws` now passes the app's middleware like relayed HTTP does (it did for direct
connections already). Phone, desktop and web pages use `/api/ws` through the relay on Trina Cloud: covered by the
existing relay tests.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/f-relay*.test.ts, chrome-link and chrome-ext-link tests.

## Result

As planned, without the extension timer and without moving \`/api/ws\` to \`ctx.services.realtime\` (tests stub that
service; the route keeps the chat runtime's hub, the same object in production). The new i-relay test fails on the old
code exactly as reported: 101 with \`mycel.chrome.v1\`, then close 4400 "bad connect parameters", no hello.

