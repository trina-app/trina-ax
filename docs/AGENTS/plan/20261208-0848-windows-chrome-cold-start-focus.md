# Windows: a browser the app starts for the AI does not take the foreground

- Date (UTC): 2026-12-08 08:48
- Branch: `fix/windows-chrome-cold-start-focus`
- Status: done
- Where: desktop/src/common/chrome-profiles.ts (how the app starts the browser). Why: the foreground is lost when
  Chrome starts, not when the app tries to take it back (docs/REPOSITORY-RULES.md: desktop code in desktop/)
- Version impact: patch (a fix in the desktop app, no new setting or interface)

## Goal

On Windows, when the AI needs a linked browser profile and Chrome is not running, the desktop app starts Chrome on the
profile (docs/decisions/20261207-windows-cold-start-wake.md). Measured on signed 0.46.0 (real LG gram, Windows 11,
Chrome 158): Chrome's start-up "New Tab" window takes the foreground about 1 s after chrome.exe starts, and the app's
focus-back (`keepFocus`: a short always-on-top, show, focus) only flashes the taskbar button. Windows' foreground lock
refuses it: Chrome was started by the foreground process (the app), so it may take the foreground; the app, no longer
the foreground process, may not take it back. The person must click the app again after every cold start.

After this change, the person stays in the app with keyboard focus while Chrome starts; a person who switched to another
app (Notepad) stays there, and Chrome does not jump in front of them either.

## Root cause and the fix chosen

Measured on the laptop before writing code (Chrome 158.0.8127.108, Profile 3, windows read in the signed-in session):

| how Chrome starts | result |
|---|---|
| `--no-startup-window` | chrome.exe exits within 1 s (no window, nothing keeps it running): not usable |
| `windowsHide` (SW_HIDE, what Node's spawn gives today) | ignored: a normal New Tab window |
| `cmd /c start "" /min` (SW_SHOWMINNOACTIVE) | the first window starts **minimised** (Chrome reads STARTUPINFO for its first window) |
| then the wake page as a plain second start | Chrome **restores** that minimised window to put the wake tab in it |
| then the wake page with `--new-window` | the wake page gets its own window, sees the profile's other window and closes itself at once; the first window stays minimised |

So, best first (the task's option 1, "stop the cold start from stealing focus"):

1. Windows, browser not running: start it through `cmd.exe /d /s /c start "" /min "<browser>" <args>`, so its first
   window opens minimised and not active. The app keeps the foreground; nothing has to be taken back. Only with
   arguments cmd cannot misread (no `"`, `%`, `!`, `^`, control characters: the profile folder is already limited to
   letters, digits, space, `.`, `_`, `-`; the browser path comes from the install folders), each one quoted; any other
   argument falls back to the direct start of today.
2. Windows: the wake page `pair.html#wake` opens with `--new-window`. Its own window closes itself (the profile has
   another window) or minimises itself (it is alone), so no window of the person's stays in front, and Windows gives
   the activation back to the window under it (the app).
3. The focus-back (`keepFocus`) stays as it is, as the safety net; it does nothing when the app kept its focus.

Not chosen: making focus-back stronger on Windows (minimize/restore, a synthetic Alt key, AttachThreadInput from a
PowerShell helper). It fights the foreground lock after the fact, PowerShell with Add-Type takes seconds on this laptop,
and a synthetic key press could land in another app if the person moved. Not losing the foreground is simpler and keeps
the "don't steal from Notepad" rule by itself.

macOS and Linux: unchanged (macOS takes its focus back with `app.focus({ steal })`; nothing there measured a problem).

## Scope

In: desktop/src/common/chrome-profiles.ts (`openProfile`, `execBrowser`, a pure helper that builds the cmd line),
unit tests, a decision file, a changes file.
Out: an extension release; a session restore that opens several windows on a cold start (only the first window is
minimised: the focus-back still covers the rest).

## Steps

1. Plan (this file).
2. `windowsMinimizedStart(file, args, env)`: the cmd.exe command line, or null when an argument is not safe.
3. `Exec` gets an option `{ minimized }`; `execBrowser` uses the helper on Windows.
4. `openProfile`: a cold start on Windows asks for `minimized`; the wake URL on Windows gets `--new-window`.
5. Unit tests: tests/unit/e-desktop-chrome-profiles.test.ts, chrome-profile-open tests.
6. Decision file, changes file; typecheck, check:prepush, unit tests.
7. Real run on the Windows laptop: 3 cold starts + 1 run with Notepad; foreground logged every 250 ms.

## Decisions

docs/decisions/20261208-windows-chrome-cold-start-focus.md

## Result

Real runs on the LG gram (Windows 11, Chrome 158.0.8127.108, Profile 3, extension 0.13.4), the signed 0.46.0 app with
this branch's `dist/`, qa.trina.app as qa-member, the foreground logged every 250 ms by a logger with no window:

| run | chrome.exe | online | answer | foreground |
|---|---|---|---|---|
| 1 | +4.5 s | +7.2 s | +9.9 s | Trina, keyboard included, the whole run |
| 2 | +4.0 s | +6.1 s | +10.2 s | Trina, the whole run |
| 3 | +3.7 s | +5.5 s | +8.6 s | Trina, the whole run |
| Notepad (switch at +1.6 s, before chrome.exe) | +3.3 s | +5.1 s | +9.5 s | Notepad, the whole run: neither Trina nor Chrome came in front |
| control: released 0.46.0 | +4.1 s | +7.7 s | +12.8 s | Chrome "New Tab" 0.6 s after chrome.exe, kept it |

Chrome's start-up window stayed minimised in the taskbar; the wake window never showed in a 250 ms sample.
