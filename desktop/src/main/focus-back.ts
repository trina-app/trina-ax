// The app's window takes its focus back after the app opened a browser profile for the AI (docs/decisions/
// 20261207-browser-profile-opens-itself.md, 20261207-windows-cold-start-wake.md). No Electron import: the window and
// the app are anything with these calls (Electron's BrowserWindow and app fit; tests give fakes).

/** the window's calls the focus-back uses (Electron's BrowserWindow) */
export interface FocusWindow {
  isDestroyed(): boolean
  isFocused(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
  setAlwaysOnTop(flag: boolean): void
}
/** the app's call (Electron's app): `steal` takes the focus from another app on macOS */
export interface FocusApp { focus(o?: { steal: boolean }): void }

/**
 * Called before the browser opens: the returned function gives the window its focus back, only when it had it then and
 * has lost it since (called more than once: after the open and when the profile is up). macOS: `app.focus({ steal })`.
 * Windows lets a program take the foreground only in some cases, else its window just flashes in the taskbar: the
 * window goes on top for a moment (restored first when minimised), which brings it forward, and is focused there.
 * Linux: `focus()`.
 */
export function keepFocus(w: FocusWindow | null | undefined, app: FocusApp, platform: NodeJS.Platform | string): () => void {
  const had = !!w && !w.isDestroyed() && w.isFocused()
  return () => {
    if (!had || !w || w.isDestroyed() || w.isFocused()) return
    if (platform === 'darwin') {
      app.focus({ steal: true })
      w.focus()
      return
    }
    if (platform === 'win32') {
      if (w.isMinimized()) w.restore()
      w.setAlwaysOnTop(true)
      w.show()
      w.focus()
      w.setAlwaysOnTop(false)
      return
    }
    w.focus()
  }
}
