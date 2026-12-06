# Desktop: one folder picker at a time; a Windows test copy is a desktop app, not a browser

- Date (UTC): 2026-12-06 08:36
- Branch: `fix/desktop-picker-and-routing`
- Status: done
- Where: desktop/src/main, shared/src/device.ts. Why: two leftovers (N8, N9) from the 0.40.0 Windows app QA (see docs/REPOSITORY-RULES.md)
- Version impact: patch, two bug fixes with no new feature or setting

## Goal

N9: pressing the terminal pane's folder button again while its folder picker is open stacked another picker. The button
does nothing while one is open.

N8: QA reported that a chat "sent the command to the Mac app of the same account". Checked on qa.trina.app (turns,
audit log): every terminal_run of the Windows chats went to the Windows window that sent the message; none reached
another computer. The AI only *said* "your MacBook Pro" because the server saw the Windows window as **Chrome on
Windows (web)**: the QA ran a test copy (`MYCEL_DESKTOP_USER_DATA`), whose app name is "Trina AX (copy)", so Electron's
User-Agent token is `TrinaAX(copy)/0.40.0` and `deviceOfUserAgent` did not take it for the desktop app. The device
section then told the AI "nothing here reaches this computer; the desktop app is open on 'MacBook Pro'" (another QA
session of the same test account), while the terminal tools were on and ran on Windows.

## Scope

In: the folder picker guard (main.ts `ui:term-folder`); the desktop app's User-Agent token read as any token without
spaces or slashes.
Out: the other pickers (Files, work folders): not reported; the same guard can follow if seen.

## Steps

1. `deviceOfUserAgent`: the app token before `Chrome/… Electron/` is any run of non-space, non-slash characters.
2. `ui:term-folder`: a flag while the picker is open; a second press brings the window forward and returns.
3. Tests: unit test for the copy's User-Agent; desktop e2e that presses the folder button three times with the picker
   held open and sees one picker.

## Decisions

none (docs/decisions/20261201-device-facts-phase0.md and 20261201-terminal-shared-heavy-jobs.md stay as they are).

## Risks

Device facts are display only, never an access decision. No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, the device unit tests, desktop e2e terminal.spec.ts (one worker).

## Result

Done as planned. Checked with Electron 44.11.6: an app named "Trina AX (copy)" sends
`TrinaAX(copy)/0.40.0 Chrome/… Electron/…`; the old pattern read it as Chrome, the new unit test fails before the fix
and passes after. The e2e saw three pickers for three presses before the guard and one after. N8 had no wrong-computer
delivery: on qa.trina.app every terminal_run of the Windows chats has the Windows window's id (turns.window_id) and an
audit row in that chat; the MacBook Pro windows were other QA sessions signed in as the same test account.
