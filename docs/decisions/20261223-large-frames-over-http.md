# A WebSocket frame too large for the relay goes over HTTPS

- Date: 2026-12-23
- Status: accepted
- Supersedes: none
- Branch: fix/chrome-relay-frame-cap (review of #1563)
- Plan: [docs/AGENTS/plan/20261223-1013-chrome-relay-frame-cap.md](../AGENTS/plan/20261223-1013-chrome-relay-frame-cap.md)

- **Ask:** On a team reached through the relay, a message from a browser to the team server is cut at 4 MB: the relay's
  `maxPayload` is `max(RELAY_CLIENT_WS_CAP, 1 MiB)` and the same cap bounds what may wait per socket for the team
  server; past it the relay closes the socket with 1009. A direct connection takes Bun's 16 MB. A `browser.result` may
  carry 20 items, images up to 20 MB of base64 and text up to 2 MB (up to 6 MB in UTF-8 for Korean text), so on a
  Trina Cloud team a large screenshot batch or a long page's text closed the extension's socket and the browser tool
  failed. The app's `/api/ws` (the desktop app's browser pane, local apps' answers) had the same limit.
- **Rule:** A client frame larger than `FRAME_POST_BYTES` (1 000 000 UTF-8 bytes, shared/src/api/frame-post.ts) goes by
  POST instead of the socket, and the server handles it as if it came on that socket:
  - The extension: `POST /api/chrome/frames` with `Authorization: Bearer <link token>` (as `/api/chrome/uploads`), only
    to a server whose `hello` said `postFrames: true`, only while that link's socket is open. The token is checked
    before the body is read; a bad token is 401 and counts against the address; no open socket is 404. CORS only for
    the extension's own ids, POST, with a bearer token, never with cookies; no CSRF header (no cookie is read).
  - The app: `POST /api/ws/frames` with the session and `x-mycel-window` of a window whose socket of this same sign-in
    is open (else 404). The web app serves from the same server, so it needs no feature check.
  - A POST the server did not take goes on the open socket as before (a team on its own address takes 16 MB there); the
    app keeps it in its outbox while the socket is down and posts it after the reconnect. The extension drops it only
    after 401 (the link ended).
  - Limit: 25 MB, as POST /api/browser/results.
- **Why:** The relay streams a request body with flow control and no cap of its own (it carries 100 MB uploads), so the
  fix needs no relay deploy. Raising the relay's per-message cap would need one, and every relayed socket could then
  hold 16 MB or more on a small relay host. Chunking the frames on the socket would need a reassembly state and its own
  flow control against the relay's backlog cap; HTTP has both already.
- **Left out:** An extension before 0.20.5 keeps the 4 MB limit on a relayed team until the store updates it. Smaller
  screenshots (they are JPEG at quality 70 already).
- **Tests:** tests/unit/i-relay.test.ts (a 6 MB result through the in-process relay: the socket closes 1009, the POST
  answers the call and the socket stays open; 401, 400, 404; CORS), chrome-ext-link.test.ts, web realtime.test.ts.
- **Version impact:** patch (a bug fix; a new optional hello field and two endpoints). Extension 0.20.5.
