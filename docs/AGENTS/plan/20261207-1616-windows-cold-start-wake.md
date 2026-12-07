# A closed browser that the app starts for the AI also opens the wake page, and the app takes focus back on Windows

- Date (UTC): 2026-12-07 16:16
- Branch: `fix/windows-cold-start-wake`
- Status: done
- Where: desktop/ (src/common/chrome-profiles.ts, src/main/chrome-profiles.ts, src/main/main.ts). Why: the desktop
  app opens the profile and gives focus back (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A bug fix in the desktop app with no new setting, API or data.

## Goal

A real run on Windows 11 (Chrome 158, desktop 0.43.0, extension 0.13.2, 2026-12-07): Chrome fully quit, the AI asked
for a linked profile, and the app started Chrome on it. The profile came online after 30 s and the answer took 57 s.
On macOS it came online in 8.6 s and on Linux in 5.4 s. Chrome's plain "New Tab" window also took the foreground and
kept it; the app never got focus back.

Cause, from the code: `ChromeProfilesHost.open` passes `coldUrl: false` to `openProfile`, so a browser that is not
running starts on the profile with no page after it. Nothing wakes the extension's worker except its own start-up
timing or its 1-minute alarm. The focus-back runs 1.5 s after `openProfile` returns, which on a cold start is about
2.5 s after the browser's lock file appears. On Windows the first window came about 7 s after chrome.exe, so the focus
went back before that window existed, and the window then took the foreground. On Windows `BrowserWindow.focus()` alone
is also subject to the foreground lock: the app's window may only flash in the taskbar.

## Scope

In:
- Cold start on every OS: start the browser on the profile, wait until it runs, then hand it the wake page
  (`chrome-extension://<id>/pair.html#wake`) the same way a running browser gets it. This is the path `openProfile`
  already has for a URL after a cold start, kept as two steps because Chrome blocks an extension page on the first
  command line before the profile's extensions have loaded (ERR_BLOCKED_BY_CLIENT). Same argument list, no shell, same
  profile-folder check.
- Focus: the app takes focus back (only when it had it) after the open, and once more when the profile's extension
  says hello to the app (the profile is up), within 30 s of the open. On Windows the window is put on top for a moment
  (`setAlwaysOnTop(true)`, `show`, `focus`, `setAlwaysOnTop(false)`), restored first if minimised; on Mac
  `app.focus({ steal: true })` as now; on Linux `focus()` as now. No call when the window already has focus.
- Unit tests: the cold-start commands on win32, darwin and linux include the wake URL after the profile flag; the
  focus-back on Windows uses the on-top call; the second focus-back on hello.

Out:
- The extension: a cold start's own "New Tab" window stays (the wake tab in it closes itself). Closing blank new tabs
  from the wake page would need an extension release.

## Steps

1. `openProfile`: an injectable running check (tests), no change in behaviour.
2. `ChromeProfilesHost.open`: no `coldUrl: false` when the wake page is asked for; keep the focus-back for the hello.
3. `desktop/src/main/focus-back.ts`: the per-OS focus-back, no Electron import; `main.ts` uses it.
4. Tests in `tests/unit/e-desktop-chrome-profiles.test.ts` and a new focus-back test.
5. Decision file, changes file.

## Decisions

`docs/decisions/20261207-windows-cold-start-wake.md`: amends
[20261207-browser-profile-opens-itself](../../decisions/20261207-browser-profile-opens-itself.md) ("a browser that is
not running starts on the profile and nothing more").

## Risks

- A second exec right after the first start: Chrome queues a handed-over command line until its start-up is done.
- Taking focus twice: only when the app had it at the open, and not after 30 s.
- No migrations, no i18n, no server change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/e-desktop-chrome-profiles.test.ts` and the new
focus-back test. A real Windows run is still needed for the timing and the foreground behaviour.

## Result

Built as planned: `open` no longer passes `coldUrl: false` when the wake page is asked for, so a cold start runs the
existing two-step path (start on the profile, then the page); `openProfile` takes an injectable running check; the
focus-back moved to `desktop/src/main/focus-back.ts` with the Windows on-top call, and runs once more on the opened
profile's hello within 30 s. Mac and Linux: the same as before, plus the wake page after a cold start. Still needs a real
Windows 11 run for the timing and the foreground. PR: see the branch's pull request into `dev`.
