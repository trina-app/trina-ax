// One `electron` mock for the unit tests that load desktop/src/main modules.
//
// Why one: Bun keeps a module mock for the whole test process, and a shard runs many files in one process. When a later
// file calls mock.module('electron', …) again, modules that already imported electron are linked again against the new
// mock. A mock that lacks a name another file's module imports then fails that file with "Export named 'X' not found in
// module 'electron'" (unit shard 5, 2026-12-04: e-desktop-console-signin-omit before e-desktop-tray). So every mock
// carries every value name desktop/src/main imports from electron, and a test overrides only what it needs.
export function electronMock(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: {},
    autoUpdater: {},
    BaseWindow: {},
    BrowserWindow: class {},
    clipboard: {},
    ClipboardItem: class {},
    dialog: {},
    ipcMain: { on: () => {}, handle: () => {}, removeHandler: () => {} },
    Menu: {},
    nativeImage: {},
    nativeTheme: {},
    net: {},
    Notification: class {},
    powerMonitor: {},
    protocol: {},
    safeStorage: {
      isEncryptionAvailable: () => false,
      getSelectedStorageBackend: () => 'unknown',
      encryptString: (s: string) => Buffer.from(s),
      decryptString: (b: Buffer) => b.toString(),
    },
    session: {},
    shell: {},
    Tray: class {},
    WebContentsView: class {},
    ...overrides,
  }
}
