# Browser follow-ups: the right desktop window opens a profile, history search opens a connected profile

- Date (UTC): 2026-12-07 12:55
- Branch: `feat/browser-followups`
- Status: done
- Where: server/src/chrome (computer.ts, history.ts) and the two history callers (chat/browser-history.ts,
  connectors/remote-mcp/browser.ts). Why: two gaps left after #1234 (see docs/REPOSITORY-RULES.md)
- Version impact: patch (fixes an existing feature to match the accepted two-state rule; no API, setting or wording
  change for people)

## Goal

After #1234 a linked profile is Connected when it is online or when a desktop app 0.43.0+ of its computer is open
(`reach`). Two places did not follow that:

1. `wakeOnce` asked the first desktop window of the computer. With an older app window listed first, the first call
   was refused as "too old" although `reach` said Connected.
2. `search_browser_history` searched only online profiles and told the AI to have the person open a closed one, which
   contradicts docs/decisions/20261207-browser-two-states.md (a Connected profile never needs the person to open it).

## Scope

In:
- `wakeOnce` asks a window whose app version meets `DESKTOP_OPEN_VERSION` (the one `reach` counted); none: the first,
  as before (it answers unsupported and the AI hears "too old").
- History search gets an optional `wake` from its caller (the same `computers.wake` the browser calls use: its
  bounded open/connect waits, rate limit, audit, and the caller's stop signal). A named profile that is closed and
  connected is opened, then searched. With no profile named and none online: the only one on this computer that opens
  by itself is opened and searched; several: the AI names one; none: each one's not-connected reason. A profile that
  cannot open gives the AI its reason (`notConnectedFix`) or the wake outcome (`wakeNote`), as a browser call does.
  Stop while it opens ends the search with "Cancelled." at once.
- MCP history gets the profiles' `opens` / `notConnected` (`closedState`) like the MCP browser calls.

Out: no new prompt, card or setting; no change to the tool's description or to shared/src/api (no extension bump).

## Steps

1. computer.ts `wakeOnce`: pick the capable window.
2. history.ts: `HistoryRun.wake`; open closed connected targets; reasons for ones that cannot open.
3. Callers pass `wake` (chat: marks the profile online for the rest of the turn, like chat/tools.ts).
4. Note in docs/decisions/20261207-browser-two-states.md (its "History search still reads only profiles that are
   open now" line), `changes/browser-followups.md`.
5. Tests in tests/unit/chrome-profile-open.test.ts.

## Decisions

None new: this applies docs/decisions/20261207-browser-two-states.md to history search and amends that file's line
about history search.

## Risks

- Opening a browser window from a history search: only for a profile the person has connected, on their own computer,
  through the same rate-limited path as browser calls (at most 3 opens per profile in 10 minutes).
- No migration, no i18n strings, no UI.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-profile-open.test.ts`,
`tests/unit/chrome-history.test.ts`, `tests/unit/remote-mcp-browser.test.ts`, `tests/unit/chrome-computer.test.ts`.

## Result

Built as planned, on dev after #1234. `wakeOnce` asks the window `reach` counted; history search opens a connected
closed profile through the callers' `wake` (named, or the only one on this computer when none is named and none is
online) and gives a not-connected reason otherwise. Four new tests in tests/unit/chrome-profile-open.test.ts. PR: the
pull request of `feat/browser-followups` into dev.
