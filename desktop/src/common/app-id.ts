// The desktop app's id (electron-builder's appId) and the Windows AppUserModelID the running app gives itself.
// Windows shows a toast only when the app's AppUserModelID matches a Start menu shortcut that carries the same id.
// The NSIS installer writes appId into the Start menu and desktop shortcuts (System.AppUserModel.ID). Electron's own
// default id is "electron.app.<app name>", so without app.setAppUserModelId(DESKTOP_APP_ID) Windows drops every
// toast without an error: Electron's 'show' fires, nothing appears, and Windows never lists the app under Settings ›
// System › Notifications (QA TC-342, 0.4.0 and 0.5.5).
// A Microsoft Store (MSIX) build gets its id from the package identity: setting another one there breaks its toasts.
// Pure: unit-tested in tests/unit/e-notify.test.ts; used by desktop/electron-builder.config.ts and main/main.ts.

/** electron-builder's appId. Keep it fixed: Windows identifies the installed app by it (the NSIS uninstall entry and
 * its GUID, the shortcuts' AppUserModelID), so a change installs a second app and the old shortcuts lose toasts. */
export const DESKTOP_APP_ID = 'com.treesoop.mycel'

/** The AppUserModelID to set at start (app.setAppUserModelId), or null: only on Windows, never in a store build.
 * `copy`: a copy that is not the installed app (a development run, or a test copy with its own data folder,
 * MYCEL_DESKTOP_USER_DATA): its own id. Electron points the Start menu shortcut of the app's name and the toast
 * activator of the app's id at whatever program runs with them, so a test copy with the installed app's id took the
 * installed app's Start menu entry and its notifications' buttons over, and left them pointing at a deleted folder
 * (Windows QA 2026-12-04). */
export function windowsAppUserModelId(p: { platform: string; windowsStore?: boolean; copy?: boolean }): string | null {
  if (p.platform !== 'win32' || p.windowsStore === true) return null
  return p.copy ? `${DESKTOP_APP_ID}.copy` : DESKTOP_APP_ID
}

/** Windows: the installed app's toast activator (the COM class Windows starts for a press on a notification's button;
 * the Start menu shortcut carries it as System.AppUserModel.ToastActivatorCLSID). The one Electron gave the installed
 * app until 0.37 (seen on installed machines), set explicitly since. An installation id: keep it. (Here, not in
 * shared/src/product.ts: only the desktop app uses it, and product.ts is part of the Chrome extension's inputs.) */
export const INSTALLED_TOAST_ACTIVATOR_CLSID = '{BADDA63E-D2A8-485D-91BA-295C9FB5AA95}'

/** a copy's toast activator: never the installed app's */
export const COPY_TOAST_ACTIVATOR_CLSID = '{6E2A51C7-0F3B-4D8E-9A64-2C5B7E19D3F0}'

/** Windows: the app's name (Electron names the Start menu shortcut it keeps for notifications after it) and its toast
 * activator, the installed app's or a copy's; null off Windows and in a store build. */
export function windowsIdentity(p: { platform: string; windowsStore?: boolean; copy: boolean; displayName: string; installedClsid: string }): { aumid: string; name: string; clsid: string } | null {
  const aumid = windowsAppUserModelId(p)
  if (!aumid) return null
  return p.copy ? { aumid, name: `${p.displayName} (copy)`, clsid: COPY_TOAST_ACTIVATOR_CLSID } : { aumid, name: p.displayName, clsid: p.installedClsid }
}
