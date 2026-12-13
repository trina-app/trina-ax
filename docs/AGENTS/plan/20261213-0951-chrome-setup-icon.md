# The Windows "Trina AX in Chrome" setup exe: a blurry 16 px logo in File Explorer

- Date (UTC): 2026-12-13 09:51
- Branch: `fix/chrome-setup-icon`
- Status: in progress
- Where: `chrome-extension/local/build.ts`, `chrome-extension/local/package.ts`, `tests/unit/`. Why: the setup
  programs are built there (docs/REPOSITORY-RULES.md)
- Version impact: none for the app (patch for the Chrome extension's own version: its setup's icon changes)

## Goal

The owner's File Explorer (large icons) shows `Trina-AX-Chrome-Setup-0.16.18.exe` as a blurry, pixelated logo. It
should show the light tile app icon, crisp at every size, like the desktop app's installer.

## Cause

`bun build --compile --windows-icon` (on the Windows runner) writes our `.ico` as icon group 0 with icons 1..5, but
bun's own program already carries a named icon group of one 256 px entry pointing at icon 1. Bun overwrites icon 1
with our first entry, the 16 px PNG, and leaves its named group in place. Windows takes the first icon group, the
named one: "256 px" that is really the 16 px picture, so Explorer scales 16 px up. The .ico itself was also uneven: the
toolbar icons at 16/32/48/128 and a 512 px picture filed as 256.

## Scope

In:
- The setup takes `desktop/build-resources/icon.ico` (#1455: 16…256, BMP with mask, PNG at 256).
- After compiling, `windowsIconGroups()` points every icon group at the group made from that `.ico`. It fails the
  build if the group is missing or an entry's size does not match its picture.
- The Mac setup app takes `desktop/build-resources/icon.icns` (the macOS grid tile, iconutil) instead of resizing the
  full-bleed store square with sips.

Out: Linux packages (no icon of their own).

## Steps

1. build.ts: the .ico path, `windowsIconGroups()` after `windowsGuiSubsystem()` for the Windows exe.
2. package.ts: copy icon.icns.
3. Tests: the setup's .ico has all ten sizes; `windowsIconGroups()` on a small PE with bun's two groups.
4. `bun run chrome:bump patch`; changes/chrome-setup-icon.md.

## Decisions

none

## Risks

Only bytes of the resource directory's data entries change; signing comes after, in its own job.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run chrome:check`, chrome-local tests; apply the fix to the released
0.16.18 exe and look at it in Explorer on the Windows QA PC.

## Result

(filled in at the end)
