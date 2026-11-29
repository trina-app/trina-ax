# Chrome profiles: steps say where they ran, no debugger left behind, a calm Connect screen

- Date (UTC): 2026-11-29 00:12
- Branch: `fix/browser-profile-run-cleanup`
- Status: done
- Where: server/src/chat (step label), chrome-extension/src (runs, debugger, popup), web Settings › Browser. Why: released-app
  QA of 0.22.0 with extension 0.3.2 (docs/REPOSITORY-RULES.md)
- Version impact: patch (fixes in the server, the web page and the extension; extension 0.3.3 → 0.3.4)

## Goal

Four findings of the released-app QA of 0.22.0 (two Chrome profiles linked, Korean team):

1. A browser step whose call ended early (its card waits after the answer, a refusal after the profile was picked)
   showed only "페이지 열기 · https://example.com", not where it ran.
2. After Stop in the popup, Chrome's "started debugging this browser" bar stayed; an idle about:blank window in another
   profile kept the bar with no task running.
3. The popup showed "The browser did not allow access to that address" while Chrome's prompt was still coming up, in
   English for a Korean team.
4. Settings › Browser listed profiles linked from the extension icon under "Not connected yet".

## Steps

1. Step label: the browser tool puts "· '<profile>' 프로필" / "· 앱 브라우저" on its step on every way out once the
   profile is picked (one patch per call, as before).
2. Extension: a call stopped or timed out attaches to nothing more and a run that ended opens no window; an attach that
   fails half way lets go at once; letting go (about:blank, detach) waits 2 s at most, so Stop always closes the task's
   window even when Chrome hangs on a system prompt; any debugger of this extension on a tab of no live run is let go
   (every minute, at a run's end, at the worker's start); a scripted page keeps its guard 3 minutes between calls, not
   for the run's whole life.
3. Popup: no "not allowed" while its own prompt is open (the worker hears `asking`); the Connect screen speaks the
   language the last team told this profile (kept after Disconnect), else the team page's in front, else Chrome's.
4. Settings › Browser: investigated. The listed profiles were the throwaway ones, linked from the icon as "Chrome on
   Mac" / "Chrome on Mac 2" with no account: the browser never tells which folder an icon link is, so a link has no
   record tying it to a profile. When a link matches no listed profile, one plain line says so and that Connect there
   renews the same link (one row, sites kept). "Install" for an extension loaded with another id is right: only the
   store build can pair through the app.
5. Tests: server step label (tests/unit/chrome-link.test.ts), extension let-go and popup status
   (tests/unit/chrome-ext-stop.test.ts, chrome-ext-popup-status.test.ts), web line (web/test/unit/chrome-link.test.tsx).
   Hand test of 1–3 with Chrome for Testing and throwaway profiles.

## Result

- Steps 1–4 done as planned; extension 0.3.4 (0.3.3 never shipped: its protocol file goes, as chrome:bump decided).
- Checks: typecheck, check:prepush, tests/unit/chrome-* and protocol (144 pass), web chrome-link + i18n.
- Review: a live run's tab the worker no longer knows (it started again) now goes to about:blank before its debugger is
  let go; the Settings line shows only for a link with no account in the browser of a profile left to connect.
- Hand test with Chrome for Testing: not finished. The Mac's file table was near its limit and Chrome for Testing
  crashed at launch (crashpad handshake, signal 6), so the Stop / prompt cases rest on the unit tests; worth a look on
  qa.trina.app with the store build once 0.3.4 is out.
