# A relayed WebSocket takes the app route of its path, like a direct one

- Date: 2026-12-23
- Status: accepted
- Supersedes: the line "중계 경유 WebSocket과 실시간 허브의 이음매" of [F 중계](../DECISIONS.md#f-중계-relay-2026-10-21)
  (every relayed WebSocket went to `RealtimeHub.attach` through `relay-client/realtime-conn.ts`)
- Branch: fix/chrome-ws-relay (a teammate's report, 2026-12-22: a new Free hosted team, the extension "Offline. Trying
  to reconnect...")
- Plan: [docs/AGENTS/plan/20261223-0230-chrome-ws-relay.md](../AGENTS/plan/20261223-0230-chrome-ws-relay.md)

- **Ask:** Trina AX in Chrome paired with a team reached through the relay (a Trina Cloud team), then never came
  online, and the AI's browser tools said the extension was not connected. The same extension worked with a team on its
  own address.
- **Cause:** the relay client gave every relayed WebSocket to the realtime hub, whatever its path. The hub answered 101
  with the extension's subprotocol (`mycel.chrome.v1`), then closed it 4400 "bad connect parameters" (no `windowId`),
  and the extension, which takes 4400 as "try again", retried for ever without a `hello`. `/api/chrome/ws`
  (chrome/links.ts) was only reachable over a direct connection.
- **Rule:** the relay client asks the app (`ctx.appFetch`, via `relay`) to route a relayed WebSocket with a stand-in
  for Bun's `server.upgrade` (`relay-client/upgrade.ts`). The route that matches the path decides with its own checks
  (Origin, subprotocol, limits) and refuses with an HTTP status, which the browser sees as a failed handshake; a path
  with no WebSocket route is a 404. Its open / message / close handlers are driven by the relay stream; only keep-alive
  differs (the relay pings the browser). `RelayClientOptions.routeWs` replaces `attachWs`.
- **Why:** one routing table for direct and relayed WebSockets, so a WebSocket route added later works through the
  relay without a second list to keep in step.
- **Left out:** an extension timer for a socket that answers its auth frame with nothing: the extension did get a close
  code here, and a change to the extension needs a store release.
- **Tests:** tests/unit/i-relay.test.ts (hello for a live link, 4401 for an unknown token, a website origin refused,
  all through an in-process relay), tests/unit/f-relay-app.test.ts (`/api/ws` reaches the hub; an unknown path fails).
- **Version impact:** patch (a bug fix in the team server; no protocol change for the relay or the extension).
