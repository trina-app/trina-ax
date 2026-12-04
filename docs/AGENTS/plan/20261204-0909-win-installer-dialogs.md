# Windows Chrome installer: its windows show (the Done and progress dialogs were invisible)

- Date (UTC): 2026-12-04 09:09
- Branch: `fix/win-installer-dialogs`
- Status: done
- Where: chrome-extension/local (the trina-chrome program). Why: found in the Windows end-to-end run of the released
  chrome-v0.12.5 on the QA PC
- Version impact: patch, the installer's windows show again. Chrome extension 0.12.5 → 0.12.6, shipped as 0.12.7 (dev had 0.12.6 from #1019 by the time the batch merged): the program ships
  with the extension's release, and a published version is never replaced

## Goal

On Windows, the signed `Trina-AX-Chrome-Setup-0.12.5.exe` installed everything, but its "Done" dialog never appeared.
The person saw an empty console window and nothing else, and the setup process waited forever. The uninstall from
Settings › Apps (`uninstall --gui`) did the same.

Root cause, checked on the PC: `windowsDialogs()` starts PowerShell with Node's `windowsHide: true`. That sets
STARTF_USESHOWWINDOW with SW_HIDE, and Windows applies it to the process's first ShowWindow call, which is the
WinForms dialog. Its window exists, but its visibility is false. The same form started with `windowsHide: false` was
visible. With `windowsHide: true` and the form shown and hidden once before `ShowDialog()`, it was also visible, and
there was no console flash.

## Scope

In: WIN_FORM shows and hides the form once, transparent, before `ShowDialog()`. This covers the progress dialog,
every question and the Done dialog, in setup and in uninstall. A unit test keeps that order.
Also in (added 2026-12-04 after the first push): no console window. The exe becomes a GUI-subsystem program on its
bytes (build.ts), attaches to a terminal it was typed in, and the uninstall's after-exit delete runs in a hidden
console. setup.log and the uninstall name each Claude app settings file really written. Decision
[20261204-win-installer-gui-subsystem](../../decisions/20261204-win-installer-gui-subsystem.md).

## Steps

1. Plan (this file).
2. setup.ts WIN_FORM: prime the first ShowWindow.
3. Unit test; `chrome:check` (bump if it asks); typecheck; check:prepush.
4. PR into dev, not enqueued.

## Decisions

[20261204-win-installer-gui-subsystem](../../decisions/20261204-win-installer-gui-subsystem.md).

## Risks

Windows-only script text; Mac and Linux untouched.

## Tests

`bun test tests/unit/chrome-local*.test.ts`, `bun run typecheck`, `bun run check:prepush`. On the QA PC, the
`windowsHide: true` spawn showed the form with this change and hid it without the change.

## Result

Built as planned. The Done and progress dialogs, every question, and the uninstall's dialog all go through WIN_FORM.
Then the console window (root: Bun 1.3.12 keeps it open after FreeConsole), the after-exit delete's ping windows,
and the Claude app path in the log. The CI smoke step reads the GUI program's output through a pipeline. Checked on
the QA PC end to end. Extension 0.12.6. PR #1069.
