# A window id belongs to the sign-in that first used it

- Date: 2026-12-01
- Status: accepted
- Supersedes: none
- Branch: fix/window-session-binding (Stage 1 of "devices first-class"; security review of the devices plan, R2; the owner approved)

- **Ask:** a window id (`x-mycel-window`, `/api/ws?windowId=`, the long-poll `windowId`) was a claim the page made.
  Any sign-in of the same person could name another sign-in's window: start a turn "in" it (its browser and local-app
  calls then went there), long-poll its calls, open a WebSocket with its id (which closed the real window with 4409),
  and answer a local-app call sent to it (local results carried no `from`). A stolen phone or web session could act as
  the person's desktop window.
- **Rule:** the realtime hub keeps, per person, window id -> the session that first used it (`Hub.claimWindow`). A
  WebSocket, a long-poll and a request with `x-mycel-window` claim the id for their session:
  - unowned: it becomes this session's;
  - this session's: nothing changes (a reconnect, a reload, a duplicated tab: the newer socket replaces the older one
    as before);
  - another session's that is still signed in (an open socket of it, or its row in `sessions` and not expired): refused.
    The WebSocket closes with 4409 and "This window id belongs to another sign-in" (the page takes a new id, as a
    duplicated tab does) and the existing window is not touched; an HTTP request gets 403 `forbidden` with the same
    words.
- **Answers:** a call (browser or local app) is answered and acked only by the window it went to: the WebSocket's own
  window, a linked Chrome's connection, or a long-poll POST that names its window in `x-mycel-window`, which that
  session owns. A result without a window, or from another window, tab, poller or sign-in of the person, is not the
  answer (404 on the POST, ignored on the socket). The hub's replay ack of a `browser.call` counts only from its window.
- **Letting go:** a session's window ids go when the session ends (logout, "sign out this device", password change,
  disabled, deleted, expired: `disconnectSession` / `disconnectUser` / the expiry check), when its row is no longer in
  `sessions` (checked only when another session claims the id), and 12 h after the window was last open or used. At
  most 500 ids per person are kept (the longest-unused one without an open socket goes first). Owners live in memory:
  after a server restart the windows claim their ids again as they reconnect.
- **Normal use unchanged:** one window, several windows of one sign-in (desktop app windows, web tabs), the Chrome side
  panel (its own bearer sign-in and id), the phone, and a tab that signs out and in again (the old sign-in is gone, so
  the new one takes the id).
- **Left for later stages:** device keys proven per connection (R1), the device's own remote switch and in-use bar, the
  scope rules for other devices (R3-R12). Stage 3 (device facts per turn) builds on this owner table.
- **Tests:** `tests/unit/window-session-binding.test.ts` (each of the four holes, and the normal paths),
  `tests/unit/c-local-relay.test.ts` (another window of the person does not answer), `tests/unit/b-realtime.test.ts`.
- **Version impact:** patch (a security fix; no contract shape change, honest clients never hit the new refusals).
