# On Windows a browser the app opens for the AI starts minimised and does not take the foreground

- Date: 2026-12-08
- Status: accepted
- Supersedes: none. Amends [20261207-windows-cold-start-wake](20261207-windows-cold-start-wake.md) (how the browser
  starts and where the wake page opens on Windows; the focus-back stays as the safety net)
- Branch: fix/windows-chrome-cold-start-focus (real runs of signed 0.46.0 on Windows 11, Chrome 158, 12-08: online at
  +5–6 s and the answer at +12–13 s, but Chrome's start-up "New Tab" window took the foreground about 1 s after
  chrome.exe started and the app's focus-back only flashed its taskbar button, in every cold-start run)

- **Ask:** after the app starts Chrome to open a closed profile for the AI, the person is still in the app, keyboard
  included. A person who went to another app stays there.
- **Root cause:** Windows lets a program started by the foreground program take the foreground; the app started Chrome
  while it was in front, so Chrome's first window took it, and the app, no longer in front, may not take it back
  (`SetForegroundWindow` is refused and the taskbar button flashes). The fix is to not lose it, not to fight the lock.
- **Rule (Windows):**
  - A browser that is not running starts with its first window minimised and not active: through
    `cmd.exe /d /s /c "start "" /min "<browser>" <arguments>"` (SW_SHOWMINNOACTIVE; Chrome, Edge and Brave use the
    start-up show state for their first window). Node's spawn can give only SW_HIDE, which Chrome ignores. Each
    argument is quoted, and only arguments cmd cannot misread go this way (no `"`, `%`, `!`, `^` or control character;
    the profile folder is already limited to letters, digits, space, `.`, `_`, `-`); anything else starts directly as
    before.
  - The wake page `pair.html#wake` opens with `--new-window`. In its own window it closes itself (the profile has the
    minimised window) or minimises itself (it is the profile's only window), and Windows activates the window under it
    again, the app. Without `--new-window` Chrome restores the minimised window to put the tab in it.
  - Only the AI's open does this. Connect, the pair page and the store page still come to the front.
  - The focus-back of 20261207-windows-cold-start-wake stays: it does nothing while the app has its focus.
- **Measured before choosing (Chrome 158, the windows read in the signed-in session):** `--no-startup-window` makes
  chrome.exe exit within a second (nothing keeps it running), so a start with no window is not possible; SW_HIDE is
  ignored; `start /min` gives a minimised first window; a plain wake start then restored it; `--new-window` left it
  minimised and the wake window closed within half a second.
- **Not:** a stronger focus-back on Windows (minimise and restore, a synthetic Alt key press, AttachThreadInput through
  a PowerShell helper): it fights the foreground lock after the fact, PowerShell with Add-Type takes seconds, and a
  synthetic key could land in the app the person moved to. macOS and Linux are unchanged (macOS takes its focus back
  with `app.focus({ steal })`). A session restore with several windows minimises only the first; the focus-back covers
  the rest.
- **Tests:** `tests/unit/e-desktop-chrome-profiles.test.ts` (the commands per OS, the cmd line and the arguments it
  refuses). A real Windows run checks the foreground every 250 ms.
- **Version impact:** patch (a fix in the desktop app).
