# A window belongs to the sign-in that opened it

- Date (UTC): 2026-12-01 10:02
- Branch: `fix/window-session-binding`
- Status: done
- Where: server (realtime hub, call relays, chats/integrations/browser/local-apps routes). Why: the window id is a
  client claim today, so one sign-in of a person can act as another sign-in's window (security review of the "devices
  first-class" plan, R2).
- Version impact: patch — a security fix with no new feature and no contract change for honest clients.

## Goal

Stage 1 of "devices first-class" (invisible to people). A window id (`x-mycel-window`, `/api/ws?windowId=`, the
long-poll `windowId`) is bound to the session that first used it. Another session of the same person can no longer:

1. start a turn "in" that window through the header (`routes/chats.ts windowOf`), so its browser / desktop calls go
   there;
2. long-poll that window's calls (`/api/browser/calls`, `/api/local-apps/calls`) or count as that window being alive;
3. take over the window's WebSocket (`hub.attach` closed the existing socket with 4409);
4. answer a call sent to that window: local-app results came back with no `from` and were accepted from any window or
   poller of the person.

Normal single-window and multi-window use (desktop app windows, web tabs, duplicated tabs, phone, Chrome side panel)
stays the same.

## Scope

In:
- `Hub`: an owner table per person, window id -> session id. `claimWindow(user, window, session)` binds an unowned id,
  keeps the owner's own, and refuses another live session's. A binding ends when its session ends (logout, revoke,
  expiry, password change, disabled: `disconnectSession` / `disconnectUser` / expiry sweep), when the bound session is
  no longer in `sessions` (checked only on a conflict), or after 12 h with no socket and no use. Capped per person.
- `hub.attach`: a window id owned by another live session is refused with 4409 (the page then takes a new id, as for a
  duplicated tab). The same session keeps today's "newer connection replaces the older" behaviour.
- Poll routes: claim the window for the polling session, else 403 with a clear message.
- Result routes: the result carries its window (`x-mycel-window`), which must be owned by this session; the relay
  accepts a result or ack only from the exact window the call went to (`from === windowId`), for desktop windows as for
  Chrome. `LocalRelay` passes the socket's window.
- `windowOf` (chats) and `desktopWindow` (integrations): the header's window must be owned by this session; a window
  of another sign-in is refused with a clear 403.
- Hub replay acks (`browser.ack`) only for entries sent to that window.

Out (later stages): device keys and proofs (R1), the remote switch, the in-use bar, scope rules (R3-R12). Stage 3
("device facts per turn") builds on this.

## Steps

1. Plan (this file).
2. Hub owner table + attach refusal + release on session end + sweep.
3. Call relay: strict `from`; local relay passes its window; routes pass the header window.
4. Routes: poll claim, result window, `windowOf`, `desktopWindow`.
5. Security regression tests for each of the four holes and the normal paths; update tests that relied on the old
   behaviour.
6. Decision file, changes note, independent security review, PR into `dev`, queue.

## Decisions

- `docs/decisions/20261201-window-session-binding.md`: a window id is owned by the session that first used it.

## Risks

- A page that signs out and in again in the same tab keeps its window id: the old session is gone (deleted row,
  sockets closed), so the new one may take the id. Covered by a test.
- A server restart forgets owners (memory only): windows reconnect and claim their ids again; the first claim wins.
- No migration, no UI, no contract shape change (only a 403 and a 4409 in a case honest clients never hit).

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit` for realtime/relay/chrome/local apps, `tests/security`.

## Result

Built as planned in #899. The window helpers live in `server/src/http/window-owner.ts` (shared by chats, integrations,
browser and local-apps routes). The independent security review found one more path: a late card answer started the
next turn in the window of the waiting questions (`readyAnswers().window`) without checking the caller owns it; that turn
now uses it only when this sign-in owns it, else the request's own window. Left as nice-to-haves: the Chrome side panel
does not renew its window key on 4409 (its key is random per panel, so a collision needs another sign-in to know it).
