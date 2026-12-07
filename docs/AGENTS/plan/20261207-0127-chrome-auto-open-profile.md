# A closed browser profile opens by itself when the AI needs it; the extension's connection stops flapping

- Date (UTC): 2026-12-07 01:27
- Branch: `feat/chrome-auto-open-profile`
- Status: done
- Where: server/src/chrome, server/src/chat, server/src/connectors/remote-mcp, desktop/src (main, preload, common),
  web/src/lib, chrome-extension/src, shared/src. Why: the browser profile path runs through all of them (the server
  picks the profile, the person's desktop app opens it, the extension connects).
- Version impact: minor (a new behaviour: the AI opens a linked profile itself; extension minor for its wake page).

## Goal

When the AI needs a linked Chrome, Edge or Brave profile that is not open, and that profile is on a computer whose
desktop app is open, the app opens the profile itself, the call waits until its extension connects, and the call goes
on. No question to the person, no confirm dialog. The window it opens stays out of the way (the extension minimises it,
the app takes focus back). Mac, Windows and Linux alike.

Fix in the same work: a profile that was just opened connected and dropped again and again (owner's Mac, 2026-12-07,
three re-authentications in three minutes while the AI got "offline"), and an extension that never applied a
downloaded update while Chrome stayed open.

## Scope

In:
- Extension `link.ts`: one connection attempt at a time (connect() was not single-flight: the worker's top-level call
  and an alarm or onStartup/onInstalled both passed the "no socket yet" check across `await loadLink()` and opened two
  sockets with one token; the server replaced the first (4409), and the replaced socket's onclose cleared the survivor's
  ping timer and marked it offline, so no pings went, the worker slept and the socket died: the next wake raced again).
  A socket's close only touches state while it is the current socket. A 4401 after a relink (the server drops the old
  socket when the token is renewed) does not forget the new token.
- Extension `worker.ts`: `runtime.onUpdateAvailable` reloads when no task runs (the 20 s ping keeps the worker awake,
  so Chrome's "apply when idle" never came).
- Extension `pair.html#wake`: the page the app opens to wake a profile minimises its window (or closes itself when the
  profile has another window).
- Shared: `chrome.computer` ask `open` (browser, dir, page) and outcome `opened`.
- Desktop: `chromeProfiles.open` (bridge + IPC + ChromeProfilesHost.open): opens the profile (wake page when the
  extension knows it, else a plain window; a browser that is not running starts on the profile), then focuses the app
  window again if it had focus.
- Web: answers `open` through the bridge (`unsupported` from an older app).
- Server: `ChromeComputers.open` asks the desktop window of the profile's computer (its app key's computer id) and
  waits for the link to come online; one attempt per link at a time, rate-limited. `pickProfile` refusals name the
  profile to wake; the chat's browser tools and the MCP apps' browser tools wake it and pick again. The chat's ready
  check reads the live connection, not the turn's start.

Out: the Settings "열기" button keeps its relink path. No new UI, no prompt.

## Steps

1. Plan (this file).
2. Extension fixes + unit tests; reproduce the double connect with a temp Chromium profile and the dev server.
3. Shared ask, desktop open, web answer, server wake + tests.
4. changes/, decision file, extension version bump, checks.

## Decisions

`docs/decisions/20261207-browser-profile-opens-itself.md`. Builds on 20261130-browser-relink-and-phone.md and
20261129-mcp-connect-browser-profile.md.

## Risks

- Opening a browser window on the person's computer without a click: only their own linked profile, only for their
  own browser call, only on the computer that holds it, at most once a minute per profile.
- Focus: Chrome takes focus when it opens a window; the extension minimises it and the app focuses itself again.
- No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, unit tests for chrome-ext, chrome links/profiles/computer, desktop
chrome-profiles, web chromeAppLink.

## Result

Built as planned. Reproduced the flapping on the dev server with a temp Chromium profile and the unpacked extension:
with 0.12.16 every cold start opened two sockets (open, closed 4409, open) and the surviving one sent 0 pings in 65 s;
with 0.13.0 one socket per start and 3 pings in 65 s. Added after the plan: a relink closes the old socket as
replaced (4409), not revoked, and the extension keeps a newer token it finds on any close; an app too old for `open`
is named as such to the AI. Review of #1196: the update reload waits until no run had a call in ten minutes; each
caller of a shared opening stops on its own signal at once; a profile is listed as opening by itself only while a
desktop app 0.43.0+ of its computer is open. The open path wait is 15 s for the app + 20 s for the extension (Codex's 60 s tool
timeout). Not run for real on Windows or Linux (unit tests cover the argument lists per platform); the minimised
window was not checked in headless Chromium (the close-itself path was).
