# A linked browser profile is Connected or Not connected, for people and for the AI

- Date: 2026-12-07
- Status: accepted
- Supersedes: none. Amends [20261207-browser-profile-opens-itself](20261207-browser-profile-opens-itself.md) (the
  prompt's "opens by itself" line and the Settings row's "Closed" wording of #1216) and
  [20261130-browser-relink-and-phone](20261130-browser-relink-and-phone.md) ("Not reachable")
- Branch: feat/browser-two-states (the owner, 12-07)

- **Ask:** the owner: "If the app opens a closed profile by itself, why show open/closed at all? Just show 연결됨 /
  연결 안 됨." The in-app AI had shown them a table "켜져 있음 / 꺼져 있음" and asked them to open Chrome.
- **Rule:**
  - A linked profile is **Connected** when it is online, or when it is closed and a desktop app 0.43.0 or later
    (`DESKTOP_ABILITIES.openProfile`) of the computer that holds it is open: that app opens it by itself when the AI
    needs it. Otherwise it is **Not connected**, with one reason: that computer's app is not open (`no_app`), only an
    older app is (`old_app`), or the link does not know its computer (`unknown`: linked from the extension's icon).
  - One rule on the server (`chrome/computer.ts` `reach`), used by the opening itself (`wake`), the Settings list
    (`GET /api/chrome/links`: `available`, `notConnected`) and the AI's profile list. The web page outside the app shows
    the same truth as the app.
  - Settings › AI browser: "Connected" / "연결됨", or "Not connected · last used …" / "연결 안 됨 · 마지막 사용 …" with one
    line on what to do (open the app on that computer; update it; open that browser profile once). Inside the app, this
    computer's profile whose extension is gone is Not connected with Add again whatever the server says (only the app
    sees it). No "Closed", no new button.
  - The AI (prompt list, `CHROME_ASKED_RULE`, `list_browser_profiles`, a refused call): "connected" or "not connected"
    with the one thing to tell the user. A connected profile is never called closed or off, and the AI never asks the
    person to open Chrome for it. A profile that cannot open is not woken (no pointless ask to the app).
- **Why:** whether a profile's window is open is an internal detail since the app opens it. Two states match what the
  person can act on.
- **Not:** the server cannot see an extension removed from a profile, so outside the app such a profile reads Connected
  until a call fails.
- **History search (feat/browser-followups):** follows the same rule. A connected profile that is closed opens by
  itself (the profile it names, or with none named and none online the only one on this computer that opens by
  itself), then it is searched; one that cannot open gives the AI its not-connected reason. With several that open,
  the AI names one. A desktop app opens a profile from the window `reach` counted (0.43.0 or later), never from an
  older window that happens to be listed first.
- **Tests:** web/test/unit/chrome-link.test.tsx, tests/unit/chrome-profile-open.test.ts,
  tests/unit/remote-mcp-browser.test.ts, tests/unit/chrome-computer.test.ts.
- **Version impact:** patch (an existing state's meaning and wording; one optional field on an existing response).
