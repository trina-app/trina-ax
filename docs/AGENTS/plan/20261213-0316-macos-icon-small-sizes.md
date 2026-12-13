# The Mac app's icon at 16 and 32 px: noise instead of the logo

- Date (UTC): 2026-12-13 03:16
- Branch: `fix/macos-icon-small-sizes`
- Status: done
- Where: `editions/trina/branding/logo/make.py`, `desktop/build-resources/`, `desktop/electron-builder.config.ts`,
  `tests/unit/`. Why: the icon files are made by the brand script and packed by electron-builder (docs/REPOSITORY-RULES.md)
- Version impact: patch, a fix to the app's icon file; nothing else changes

## Goal

System Settings › Privacy & Security › Full Disk Access (and other lists that draw the app's 16 or 32 px
picture) shows "Trina AX" as a colourful striped square. It should show the light tile logo, as Terminal and other
apps do.

## Cause

The dmg's `icon.icns` is made by electron-builder 26 from `desktop/build-resources/icon.png` (its `icons@1.1.0` tool).
That tool writes PNG data into the `icp4` (16 px) and `icp5` (32 px) entries. macOS's IconServices reads those two
types as the old 24-bit RGB format, so the PNG bytes come out as noise. The @2x entries (`ic11`, `ic12`) and the large
ones are PNG types and look right, which is why the Dock and Finder are fine. Its `ic13`/`ic14` entries also hold
512/1024 px pictures where 256/512 belong.

## Scope

In: make.py renders the desktop icon at every size of an Apple `.iconset` and builds `desktop/build-resources/icon.icns`
with Apple's `iconutil` (16/32 px as `ic04`/`ic05` ARGB, the rest PNG); electron-builder's `mac.icon` names that file so
it no longer converts the PNG. A unit test decodes every entry of the committed `.icns` and compares it with the source
picture scaled down. Windows `.ico` and Linux PNGs are checked; they decode right and stay as they are.
Out: a Liquid Glass `.icon` (Icon Composer) file for macOS 26.

## Steps

1. make.py: write `icon.iconset` (10 PNGs from `desktop/scripts/trina-icon.svg`), run `iconutil -c icns`, delete the
   iconset.
2. electron-builder.config.ts: `mac.icon: 'build-resources/icon.icns'` (the Mac App Store and Developer ID configs
   inherit it).
3. tests/unit/desktop-mac-icns.test.ts: entry types allowed and complete, every entry decodes (PNG or ARGB RLE) to its
   size, and matches the 1024 px picture scaled down within a tolerance; the Windows/Linux icons keep decoding.
4. changes/macos-icon-small-sizes.md.

## Decisions

none

## Risks

make.py needs macOS (`iconutil`); the committed `.icns` is what builds use, so Linux CI does not run it. The Mac App
Store build takes the same icon.

## Tests

`bun run typecheck`, `bun run check:prepush`, the new unit test and `tests/unit/brand-light-icons.test.ts`; render the
new `.icns` through NSWorkspace at 16/32 pt at 1x and 2x.

## Result

As planned. The released 0.49.0 dmg's `icon.icns` is byte for byte what electron-builder 26.15.3 makes from `icon.png`
here: `icp4`/`icp5`/`icp6` with PNG data, `ic13`/`ic14` at 512/1024 px. Drawn through NSWorkspace (the IconServices
path System Settings uses), 16 pt and 32 pt at 1x came out as coloured noise; the @2x sizes were fine. The new file,
packed by `iconutil`, draws the logo at all four. The Windows `.ico` (PNG entries, 16…256 px) and the Linux PNGs decode
to the logo at every size, so they are unchanged. The test fails on the old file (wrong types) and on an ARGB entry
with its planes swapped (picture differs).
