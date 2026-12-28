# Large browser results reach a team that is reached through the relay

- Date (UTC): 2026-12-23 10:13
- Branch: `fix/chrome-relay-frame-cap`
- Status: done
- Where: server/src/chrome, server/src/realtime, server/src/routes, web/src/lib, chrome-extension/src. Why: the
  extension's and the app's sockets are component B's (docs/WORKPLAN.md); no relay change
- Version impact: patch — a bug fix; one new endpoint each for the extension and the app, a new optional `hello` field
  (an older extension or server goes on as before); extension 0.20.4 → 0.20.5

## Goal

On a team reached through the relay (every Trina Cloud team), a browser message from a browser to the team server is
cut at 4 MB (the relay's `maxPayload = max(RELAY_CLIENT_WS_CAP, 1 MB)`, and the same 4 MB bounds what may queue per
socket), while a direct connection takes Bun's 16 MB. A `browser.result` may carry 20 MB of images or 2 MB of text
(UTF-8: up to 6 MB for Korean text) and up to 20 items. Past 4 MB the relay closes the socket with 1009: the browser
tool fails ("not connected", or a timeout) and the extension reconnects. The same holds for the team app's `/api/ws`
(the desktop app's browser pane and local apps answer over it).

After the fix a large frame goes over HTTPS instead of the socket. The relay streams a request body with flow control
and no size cap of its own (it carries 100 MB uploads), so nothing changes on the relay and no relay deploy is needed.

## Scope

In:
- `POST /api/chrome/frames` (link token, like `/api/chrome/uploads`): one extension frame, handled as if it came on
  that link's live socket (only while that socket is open). `hello.postFrames: true` says the server takes it.
- `POST /api/ws/frames` (the person's session, `x-mycel-window` of a window this sign-in owns, with a live socket):
  one realtime client frame, handled as if it came on that window's socket.
- Extension (0.20.5): a frame over 1 MB (UTF-8) goes by POST when hello said `postFrames`, else (an older server) on
  the socket as before. A failed POST falls back to the socket (a direct team still takes 16 MB).
- Web app: a frame over 1 MB goes by POST; a failed POST keeps it in the outbox, flushed (by POST again) on reconnect.
- CORS + CSRF: the extension's POST from its own ids with a bearer token only (as the panel session and uploads).

Out: raising the relay's cap (needs a relay deploy and costs per-socket memory on the relay host). An older extension
(0.20.4 and before) on a relayed team keeps the 4 MB limit until it updates to 0.20.5.

## Steps

1. Chrome links: the frame handling after auth becomes one method; `postFrame(token, frame)` uses it.
2. Hub: `dispatch(s, frame)` split out of onMessage; `frameFromHttp(userId, windowId, frame)`.
3. Routes + contract (shared/src/api/chrome.ts, ws.ts), CSRF/CORS middleware.
4. Extension link.ts send(); `postFrames` on the link state. `bun run chrome:bump patch`.
5. Web realtime.ts send()/flush.
6. Tests: a >4 MB browser.result through the in-process relay (i-relay) arrives by POST; the socket stays open; an
   unknown token / no live socket is refused; the extension's send picks POST over 1 MB only with postFrames; web
   realtime posts big frames.

## Decisions

[docs/decisions/20261223-large-frames-over-http.md](../../decisions/20261223-large-frames-over-http.md)

## Risks

No migration. A new bearer endpoint for the extension: the link token is the only proof (as for uploads); every
failure is one answer and a bad token counts against the address. The frame endpoint never authenticates a socket
(no `auth` frame over HTTP).

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit relay tests (f-relay*, i-relay), chrome-* and chrome-link.

## Result

Built as planned. `shared/src/api/frame-post.ts` holds the size rule for both sockets; the chrome links' and the hub's
frame handling after auth is one method each, used by the socket and by the POST. The extension's frame endpoint reads
the body as a stream (`binary`) so the token is checked first. The new endpoints have permission matrix cases and are in
docs/features.ts and the generated HTTP API page. Extension 0.20.5 (`bun run chrome:bump patch`, protocol fixture
0.20.5.json, which also lists the new path). The relay is unchanged: no relay deploy.
