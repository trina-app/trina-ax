# A browser profile that opened but did not connect is Not connected, in Settings and for the AI

- Date (UTC): 2026-12-24 02:10
- Branch: `fix/chrome-connected-truth`
- Status: done
- Where: server/src/chrome/, server/src/routes/chrome.ts, web/src/components/settings/ChromeLink.tsx. Why: the two
  states of a linked profile are the server's (docs/decisions/20261207-browser-two-states.md); Settings only shows them.
- Version impact: patch: a wrong state and a vague message fixed; no new setting, no API removed (one more
  `notConnected` value). Extension 0.20.6 (`chrome:bump patch`): shared/src/api/chrome.ts is one of its inputs.

## Goal

The owner (12-24, potenlab team): the AI wanted the "Trina" Chrome profile, the desktop app opened its window twice, the
extension never connected and the AI said "not connected"; Settings › AI browser kept saying **Connected**. On the
server: the link last connected 12-19 23:15Z; the three opens of 12-24 01:57-01:59Z were all `timeout`, then `limited`.
Settings' Connected (`available`) means only "a desktop app of that computer is open and could open it"; it never
learns that opening it did not bring the extension back. Two sources of truth: a guess (Settings, the AI's profile
list) and the real attempt (the AI's call).

After the fix there is one: a link whose last open by the app ended without its extension connecting (and that has not
connected since) is Not connected everywhere, with its own reason and fix, until it connects again. The AI stops opening
the window again and again, says what to do, and `connect_browser_profile` connects such a profile again instead of
answering "already connected".

## Scope

In:
- `ChromeComputers.reach` (one rule for wake, Settings, the AI's lists): a new reason `no_connect` when the link's newest
  `chrome.profile_open` audit row is `timeout` and newer than its `last_seen_at` (the record of what happened; it
  survives a server restart; cleared by any connect, which touches `last_seen_at`). Every caller passes the link id.
- The AI: `notConnectedFix('no_connect')` and the timeout note say plainly that the window opened and the extension did
  not connect, not to open it again, and how to fix it (connect_browser_profile with that profile; or the user: the
  extension's icon in that profile › Connect, or Open next to it in Settings › AI browser).
- `connect_browser_profile` (chat and MCP): a linked profile in `no_connect` is connected again (the pair page; the
  server renews that same link), and waits for the renewal, instead of "already connected".
- Settings › AI browser: the hint for `no_connect` (all six languages); the Open button there already pairs it again.
- A server log line when an extension's socket is refused (unknown or ended link), so the next report shows it.

Out: what is wrong inside that profile's extension (we may not look at the owner's Chrome); the extension itself is not
changed.

## Steps

1. Plan (this file).
2. Shared enum + computer.ts reach/openFailed + connect re-pair; callers pass link ids.
3. profiles.ts texts; links.ts refusal log.
4. Web hint + i18n; CONNECTIONS.md; decision file; changes file.
5. Tests: tests/unit for reach/no_connect, Settings view, connect re-pair, the AI's texts.

## Decisions

New: `docs/decisions/20261224-browser-opened-not-connected.md` (amends 20261207-browser-two-states and
20261207-browser-profile-opens-itself).

## Risks

No migration (the audit log has the index on (target, action) since 711). An older web page reads an unknown
`notConnected` value as the generic hint (it falls through). The six languages.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, tests/unit chrome-*,
chrome-link, e-desktop-chrome-local.

## Result

Built as planned. `ChromeComputers.reach(user, appProfile, linkId)` returns `no_connect` from the audit log
(`openFailed`); every caller passes the link id (routes/chrome.ts view, chat/turn.ts, remote-mcp/browser.ts). The AI's
texts (`notConnectedFix('no_connect')`, `wakeNote('timeout' | 'limited')`) name connect_browser_profile, the icon's
Connect and Settings' Open; `connect` renews a `no_connect` profile's link and waits for the renewal. Settings hint
`settings.chrome.didNotConnectHint` in six languages. Log line `chrome link refused`. Decision
20261224-browser-opened-not-connected; CONNECTIONS.md row updated. Tests: tests/unit/chrome-opened-not-connected.test.ts
(new), chrome-profile-open.test.ts (the three-tries case is now one try), web/test/unit/chrome-link.test.tsx.
