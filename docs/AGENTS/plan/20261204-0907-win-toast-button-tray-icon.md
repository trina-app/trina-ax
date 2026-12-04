# Windows: the tray shows the Trina icon, a test copy keeps off the real shortcut, Mark as read from Action Center

- Date (UTC): 2026-12-04 09:07
- Branch: `fix/win-toast-button-tray-icon`
- Status: done
- Where: desktop (`desktop/src/main`, `desktop/src/common`). Why: the desktop app owns the tray, its notifications
  and its Windows identity (see docs/REPOSITORY-RULES.md)
- Version impact: patch (the tray icon and balloon words, and fixes; no new feature)

## Goal

Found in the Windows end-to-end run of 0.37.1 on 2026-12-04:

1. The notification-area (tray) icon and its first-close balloon show a generic window icon, not the Trina icon
   (`app.getFileIcon` of the exe gives a generic one). On Windows 11 the icon also sits under ^ by default, and the
   balloon does not say so.
2. A copy of the app run for tests (its own `MYCEL_DESKTOP_USER_DATA`) rewrote the REAL Start menu shortcut and the
   toast activator (`HKCU\Software\Classes\CLSID\{…}\LocalServer32`) to point at the copy. Electron does that for
   whatever runs with the product's AppUserModelID. When the copy was deleted, the Start menu entry and toast
   activation of the installed app pointed at nothing.
3. "Mark as read" pressed on a notification in Action Center after the Notification object is gone (garbage-collected,
   or another app run) does nothing: only the live object's 'action' event marks it read.

(The run first reported "Mark as read missing on Windows". That was the test's invalid read token; the button shows
with a valid one. This plan proves it with a screenshot.)

## Scope

In:
- **Tray icon:** the Trina icon (16, 24, 32 px from `build-resources/linux-icons`, made by the branding script) is
  copied into dist and loaded with `nativeImage`. Linux keeps the hicolor lookup first. The balloon says the icon may
  sit under ^.
- **Identity:** a fixed toast activator CLSID for the installed app (`desktop/src/common/app-id.ts`; not product.ts, which is a Chrome extension input), set early with
  `app.setToastActivatorCLSID`. A test copy (`MYCEL_DESKTOP_USER_DATA` set) or a development run uses its own
  AppUserModelID, app name and CLSID, so it never takes the installed app's Start menu shortcut or activator.
- **Activation:** `Notification.handleActivation` on Windows marks read for a "Mark as read" press that reaches no
  live object. Only a token this run issued is read: an id given to the notification, kept in memory with a bound.

Out: persisting tokens across app runs (a press after a restart opens the app only).

## Steps

1. This plan.
2. Tray icon and words; identity; activation.
3. Unit tests.
4. On the Windows QA PC, the dev bundle on Electron 44.11.6 as a test copy:
   - the tray icon;
   - the toast WITH "Mark as read", pressed for real, reaching the fake server's read endpoint;
   - the real Start menu shortcut and activator unchanged.
5. Changes note, checks.

## Decisions

`docs/decisions/20261204-win-app-identity-tray-icon.md`

## Risks

The AppUserModelID of the installed app is unchanged (toasts keep working). A test copy's notifications appear under its
own name in Windows' settings.

## Tests

`tests/unit/e-desktop-tray.test.ts`, `tests/unit/e-notify.test.ts`, typecheck, check:i18n, check:prepush; the real
run on the QA PC.

## Result

Built as planned, plus one finding: a balloon with a custom icon is dropped by Windows 11, so the balloon takes the
tray's icon. On the QA PC (dev bundle on Electron 44.11.6 as a copy with a TEST Start menu shortcut for its own id):
- the toast showed "Mark as read", and a real click reached the fake server's read endpoint;
- the tray icon and the balloon are the Trina icon, with the new words;
- the installed app's Start menu shortcut, activator and trina-ax:// handler were unchanged before and after.

The test shortcut, the copy's activator key, its notification-settings key and the work folder were removed afterwards.
A press from Action Center after the object is gone is covered by unit tests (Windows gives no way to force the object
away on demand).

Addendum (2026-12-04, coordinator): `SIGNINGS_PER_RELEASE` 6 → 7, because `resources\elevate.exe` is signed too (seen
on the signed 0.37.1 on the QA PC); docs/RELEASE-CI.md numbers and `tests/unit/windows-cadence.test.ts` follow.
