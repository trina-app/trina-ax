# Windows: the tray shows the app icon, a copy of the app keeps its own identity, Mark as read works from Action Center

- Date: 2026-12-04
- Status: accepted
- Supersedes: none (the tray of [20261203-0700-windows-parity](../AGENTS/plan/20261203-0700-windows-parity.md) G0 and the
  Windows AppUserModelID of QA TC-342 are kept; this adds to them)
- Branch: fix/win-toast-button-tray-icon (Windows end-to-end run of 0.37.1, 2026-12-04)

- **Ask:** in the end-to-end run of 0.37.1 on the Windows QA PC:
  - the notification-area icon and its first-close balloon showed a generic window icon;
  - a copy of the app run for tests, with its own data folder, rewrote the installed app's Start menu shortcut and its
    toast activator (`HKCU\Software\Classes\CLSID\{…}\LocalServer32`) to point at the copy. Electron does this for any
    program that runs with the product's AppUserModelID. Once the copy was deleted, the installed app's Start menu entry
    and its notifications' buttons pointed at nothing (repaired on the PC by hand).

  "Mark as read missing on Windows" from the same run was a test error: an invalid read token. With a valid one the
  button shows and works.
- **Rule, the tray icon:** the app carries the app icon at 16, 24 and 32 px (`dist/tray/tray.png`, `@1.5x`, `@2x`, from
  `build-resources/linux-icons`) and the tray loads it. Linux still takes the installed hicolor icon first, and the
  program file's icon stays the last resort.
  - The balloon passes no icon of its own: it then shows the tray's icon. A custom balloon icon makes Windows 11 drop the
    balloon (tested on the QA PC).
  - The balloon's words say the icon may be under ^ on the taskbar, where Windows 11 puts new icons.
- **Rule, the identity:**
  - The installed app keeps the AppUserModelID `com.treesoop.mycel` and gets a fixed toast activator,
    `INSTALLED_TOAST_ACTIVATOR_CLSID` (`desktop/src/common/app-id.ts`) = `{BADDA63E-D2A8-485D-91BA-295C9FB5AA95}`, set at start with
    `app.setToastActivatorCLSID`. It is the one installed machines already carry in their Start menu shortcut (0.37.1).
  - A copy that is not the installed app (a development run, or any run with `MYCEL_DESKTOP_USER_DATA`) takes its own
    id `com.treesoop.mycel.copy`, the name "<app> (copy)" and its own activator. It can never point the installed app's
    shortcut or activator at itself.
  - A copy shows notifications only where a Start menu shortcut carries its id (a test shortcut). Windows drops toasts
    of an id no shortcut carries.
- **Rule, Mark as read from Action Center:**
  - A notification with "Mark as read" gets an id the app issued this run (`mycel-read-<32 hex>`). The app keeps at most
    100 of them in memory, with their read token and team.
  - `Notification.handleActivation` (Windows) marks it read when a press on its first button names such an id: a press
    that reaches no live Notification object, after it was collected. It reads only while the team is the same, and only
    once: the live object's own 'action' and the activation share it.
  - Anything else in the activation (another id, a click, another button, long arguments) does nothing. A press after
    the app restarted only opens the app.
- **Proof on the QA PC (Windows 11, Electron 44.11.6, this branch's dev bundle as a copy, with a TEST Start menu
  shortcut for the copy's id):**
  - a room notification with a valid token showed "Mark as read";
  - a real mouse click on it reached the fake team server's `POST /api/rooms/<id>/read` with `{"seq":42}`;
  - the tray icon and the balloon show the Trina icon, and the balloon has the new words;
  - the installed app's Start menu shortcut and `{BADDA63E…}\LocalServer32` still point at the installed program.
- **Tests:** `tests/unit/e-notify.test.ts` ("Windows identity", "Mark as read pressed from Action Center"),
  `tests/unit/e-desktop-tray.test.ts`.
- **Version impact:** patch.
- **Signing count (2026-12-04):** the signed 0.37.1 also carries a signed `resources\elevate.exe` (electron-builder's
  helper), so a Windows build signs six files; `SIGNINGS_PER_RELEASE` goes from 6 to 7 (six and one retry), which
  supersedes the "6" in [20261203-on-device-dictation-windows](20261203-on-device-dictation-windows.md). On the tier-1
  plan (20 a month) that leaves two signed Windows releases per 30 days; the guard is unchanged.
