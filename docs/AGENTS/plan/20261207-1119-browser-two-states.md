# A linked browser profile is Connected or Not connected, for people and for the AI

- Date (UTC): 2026-12-07 11:19
- Branch: `feat/browser-two-states`
- Status: done
- Where: server (chrome/computer.ts, chrome/profiles.ts, routes/chrome.ts, chat/turn.ts, chat/prompt.ts,
  connectors/remote-mcp/browser.ts), shared (api/chrome.ts `ChromeLink`), web (Settings › AI browser). Why: one state
  rule for a linked profile, read by the Settings page and the AI (docs/REPOSITORY-RULES.md).
- Version impact: patch. The meaning and wording of an existing state; one optional read-only field on an existing
  response; no new feature, setting or button.

## Goal

The owner (2026-12-07): "If the app opens a closed profile by itself, why show open/closed at all? Just show 연결됨 /
연결 안 됨." Since #1196 the desktop app (0.43.0+) opens a closed linked profile when the AI needs it, so whether its
window is open is an internal detail. A linked profile has two states for people: Connected or Not connected (with one
line on what to do). The in-app AI told the owner a table "켜져 있음 / 꺼져 있음" and asked them to open Chrome: the
AI must see the same two states, list a closed-but-openable profile as usable, and get the one reason when it is not.

## Scope

In:
- Server: one rule `ChromeComputers.reach(userId, appProfile)`: `opens` (a desktop app 0.43.0+ of the computer that
  holds it is open), `no_app` (that computer's app is not open), `old_app` (only an older app is open there), `unknown`
  (the link does not know its computer). `opens()` reads it, so wake and the state cannot drift.
- `GET /api/chrome/links`: each link gets `available` (online, or closed and opens by itself) and, when not,
  `notConnected` (the reason). The web page outside the app shows the same truth.
- Settings › AI browser: Connected / 연결됨 when `available`; else Not connected / 연결 안 됨 (· last used …) with one
  hint by reason (extension removed in this computer's profile → add again; app not open → open the app on that
  computer; app too old → update it; computer unknown → open that browser profile). The "Closed" / "닫혀 있음" words of
  #1216 go. No new button.
- The AI: the prompt's profile list, `CHROME_ASKED_RULE`, the offline rule, the closed-profile refusal of
  `pickProfile`, `wakeNote` and MCP `list_browser_profiles` say connected / not connected with the reason; a profile
  that opens by itself is listed as connected. A profile that cannot open is not woken (no pointless ask).
- en, ko, ja, zh, es, id; docs/CONNECTIONS.md; the #1196 decision gets a cross-reference; a new decision file.

Out: history search of a closed profile (it still skips it, as before); the extension; the desktop app.

## Steps

1. Plan (this file).
2. Server rule + API field + AI wording; tests (chrome-profile-open, remote-mcp-browser, chrome-computer).
3. Web row + i18n; web/test/unit/chrome-link.test.tsx.
4. Docs: decision, CONNECTIONS.md, changes/browser-two-states.md (replaces changes/chrome-closed-profile-wording.md,
   which is not released yet and would now be wrong).

## Decisions

docs/decisions/20261207-browser-two-states.md (the owner's).

## Risks

The server cannot see whether the extension is still in a profile: outside the app a profile whose extension was
removed reads Connected until a call fails (inside the app the computer's profile list shows it). Six languages.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test web/test/unit/chrome-link.test.tsx`,
`bun test tests/unit/chrome-profile-open.test.ts tests/unit/remote-mcp-browser.test.ts tests/unit/chrome-computer.test.ts`.

## Result

Built as planned. Server: `ChromeComputers.reach` / `closedState` (one rule for wake, Settings and the AI);
`ChromeLink.available` + `notConnected`; `notConnectedFix` gives the AI the one thing to tell the user; a profile that
cannot open is refused with that reason and never woken; `list_browser_profiles` drops `open` for `state` +
`whatToDo`. Web: Connected / Not connected with one hint by reason; the `opensItself` prop and the "Closed" keys are
gone. Tests: chrome-link.test.tsx (41 pass); chrome-profile-open, remote-mcp-browser, chrome-computer,
chrome-history, chrome-qa-run3 (96 pass); typecheck; check:prepush.
