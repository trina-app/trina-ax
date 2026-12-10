# A browser the app starts for the AI also gets the wake page, and the app takes its focus back on Windows too

- Date: 2026-12-07
- Status: accepted
- Supersedes: none. Amends [20261207-browser-profile-opens-itself](20261207-browser-profile-opens-itself.md) ("a
  browser that is not running starts on the profile and nothing more")
- Branch: fix/windows-cold-start-wake (real run on Windows 11, Chrome 158, desktop 0.43.0, extension 0.13.2,
  2026-12-07: Chrome fully quit, the profile came online after 30 s and the answer took 57 s; macOS 8.6 s, Linux 5.4 s;
  Chrome's "New Tab" window kept the foreground)

- **Ask:** a closed browser opens as fast on Windows as on Mac and Linux, and its window does not stay in front of the
  app.
- **Rule:**
  - A browser that is not running starts on the profile (`--profile-directory`, an argument list, no shell, the same
    profile-folder check), and once it runs it gets the extension's wake page `pair.html#wake` the same way a running
    browser does: a second start of the browser with the profile and the page, which hands them over. Every OS. The
    page's message wakes the extension's worker at once (before: its start-up timing or its 1-minute alarm), and the
    page closes itself or minimises its window as before. An older extension (no wake page) still gets nothing after
    the browser's own first window.
  - The page is not on the first command line: Chrome blocks an extension page it opens before the profile's
    extensions have loaded (ERR_BLOCKED_BY_CLIENT, seen on a cold start).
  - The app's window takes its focus back, only when it had it at the open: a running browser 1.5 s after the open, and
    when the opened profile's extension says hello to the app (the profile is up), within 30 s of the open. A browser
    that had to start shows its first window late (Windows: about 7 s after chrome.exe), so its first focus-back waits
    for the hello (at the latest 10 s after the open).
  - Not after the person went elsewhere: once a focus-back has run, a focus the window loses after it counts as the
    person's (another app), and nothing more is taken back. Likewise when a focus-back finds the window focused.
  - Windows lets a program take the foreground only in some cases; else its window only flashes in the taskbar. The
    window is restored when minimised, put on top for a moment (`setAlwaysOnTop(true)`, `show`, `focus`,
    `setAlwaysOnTop(false)` in a `finally`), and focused. macOS keeps `app.focus({ steal: true })`, Linux `focus()`. Nothing when the
    window has focus already.
- **Not:** the cold start's own first window (a "New Tab", or the person's restored tabs) stays; the wake tab in it
  closes itself. Closing blank new tabs from the wake page would need an extension release.
- **Tests:** `tests/unit/e-desktop-chrome-profiles.test.ts` (the cold-start commands on win32, darwin and linux, the
  focus-back on hello), `tests/unit/e-desktop-focus-back.test.ts`. A real Windows run checks the timing and the
  foreground.
- **Later:** [20261208-windows-chrome-cold-start-focus](20261208-windows-chrome-cold-start-focus.md): on Windows the
  started browser opens minimised and the wake page gets its own window, so the app keeps the foreground.
- **Version impact:** patch (a fix in the desktop app).
