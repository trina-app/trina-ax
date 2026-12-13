# The Windows installer's and app's icon: a dark ring and stray pixels at small sizes

- Date (UTC): 2026-12-13 04:17
- Branch: `fix/windows-icon-ico`
- Status: in progress
- Where: `editions/trina/branding/logo/make.py`, `desktop/build-resources/`, `desktop/electron-builder.config.ts`,
  `scripts/release/windows-inputs.ts`, `tests/unit/`. Why: the icon files are made by the brand script and packed by
  electron-builder (docs/REPOSITORY-RULES.md)
- Version impact: patch, a fix to the Windows icon file; nothing else changes

## Goal

The owner downloaded the 0.50.0 Windows installer and its file icon looked broken. The installer, the installed
`Trina AX.exe` and the uninstaller should show the light tile logo cleanly at every size Explorer draws.

## Cause

Like the Mac `.icns` (#1446), the Windows `.ico` is converted by electron-builder 26's `icons@1.1.0` tool from
`build-resources/icon.png`. Its icon has seven entries (16…256), every one a PNG, scaled down with a filter that rings:
pixels outside the tile get alpha 1…5 with white or black colour. Windows builds the icon's mask from those PNGs, and
its small-size paths draw them as a dark ring and coloured specks around the tile (rendered on the Windows QA PC with
PrivateExtractIcons/DrawIconEx and the shell's image factory). There is no 20/40/96 px entry, so Explorer scales.

## Scope

In: make.py renders each size from `desktop/scripts/trina-icon.svg` with rsvg (no ringing) and writes
`desktop/build-resources/icon.ico` itself: 16, 20, 24, 32, 40, 48, 64, 96, 128 px as 32-bit BMP with an AND mask, 256
px as PNG (the classic layout every Windows path reads). `win.icon` and NSIS `installerIcon`, `uninstallerIcon`,
`installerHeaderIcon` name it. The Windows fingerprint counts it. A unit test decodes every entry.
Out: the Microsoft Store tiles (their own PNGs).

## Steps

1. make.py: `win_ico()`.
2. electron-builder.config.ts: the four icon settings.
3. windows-inputs.ts: `desktop/build-resources/icon.ico` among the raw files.
4. tests/unit/desktop-win-ico.test.ts: entry list, every entry decodes (BMP with mask or PNG) to its size, matches
   icon.png scaled down, no stray pixels outside the tile.
5. changes/windows-icon-ico.md.

## Decisions

none

## Risks

NSIS reads the same .ico for installer and uninstaller (same sizes, which it wants). The Windows app is rebuilt by
the next release (its fingerprint changes).

## Tests

`bun run typecheck`, `bun run check:prepush`, the new test, windows-cadence and brand tests; render the new .ico on the
Windows QA PC the same way as the old one.

## Result

(filled in at the end)
