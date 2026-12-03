# "Mark as read" on room notifications in the Windows (and Linux) app

- Date (UTC): 2026-12-03
- Branch: `feat/win-notify-mark-read`
- Status: done
- Where: desktop/. Why: a Mac room notification has "Mark as read"; Windows and Linux had none, because Electron's
  buttons were macOS only when it was built. Electron 38+ (the app is on 44) shows button actions on Windows toasts
  and Linux notifications (parity plan [20261203-0700-windows-parity](20261203-0700-windows-parity.md), G7).
- Version impact: minor (desktop: a button on Windows and Linux).

## Scope

In: `markReadShown(platform)` (darwin, win32, linux) in common/notify.ts; app-window uses it. The rest of the path
(the instance's `action` event → bridge:read → the page calls the read API) is the Mac's, unchanged.
Out: a press on the button from Action Center after the notification object is gone (Electron's
`Notification.handleActivation`, Windows); the toast is closed on team switch already, so this is rare. Later if seen.

## Decisions

none (the 2026-11-19 Linux decision's "mark read is Mac-only" line is outdated by this).

## Risks

Low: the same token path the Mac uses; a Linux daemon without actions shows no button.

## Tests

`tests/unit/e-notify.test.ts`; desktop typecheck. Windows QA PC (Windows 11, official Electron 44.11.6, throwaway
temp folder and AppUserModelId, removed after; no notification-settings entry left): a notification with the
"Mark as read" button is shown (`show`, no `failed`), like the plain one. Pressing it needs a person at the PC.

## Result

As planned.
