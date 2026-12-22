# HWP preview draws ㊞, ※, ☎ and other form symbols

- Date (UTC): 2026-12-22 00:08
- Branch: `fix/hwp-preview-symbol-font`
- Status: done
- Where: `resources/hwp/`, `scripts/plugins/`, `scripts/hwp-bundle.ts`, `server/src/plugins/drivers.ts`,
  `server/src/files/hwp-engine.ts`. Why: the HWP Preview plugin's renderer has one font (see docs/REPOSITORY-RULES.md)
- Version impact: patch. Core: a fix (core accepts a second pinned font; the official list pins the fixed plugin
  build). Plugin `app.trina.hwp-preview` 1.0.0 → 1.0.2: a fix, same permissions and licence.

## Goal

The HWP preview shows boxes instead of symbols common in Korean forms: ㊞ in "대표이사 ○○○ ㊞", ※, ☎, ㉿, ①,
「」『』【】, ℃, ㎡ and more. The renderer (rhwp) only has the pinned Noto Sans KR Regular, which has Hangul but few
symbols (it lacks 708 of the 995 KS X 1001 symbol characters). With a second font the preview draws them.

## Scope

In:
- A second pinned font, Noto Sans CJK KR Regular (notofonts/noto-cjk tag Sans2.004, OFL-1.1, unchanged). rhwp's
  fallback is by family name, and "Noto Sans CJK KR" is one it looks for; Nanum Gothic, Noto Sans JP and the Noto Sans
  KR subset OTF were tried and not used for missing glyphs (or clash with the first font's name).
- The font is downloaded by `bun run prepare:hwp` and checked against its SHA-256 (as the rhwp archives are), into an
  ignored file next to the committed font, so the 16 MB file is not in git.
- The font is optional in the core pins: a package must carry every required pinned font and may carry the optional
  one; any other font is still refused. So servers keep using the published 1.0.0 package (one font) after this core
  update, and take 1.0.2 when an admin updates it.
- Plugin 1.0.2: build, notices (THIRD_PARTY_NOTICES, SOURCE-OFFER, package NOTICE, components), official list pins.
- A render test: the pinned renderer draws ㊞ ※ ☎ ㉿ ① and the others as glyphs, not the missing-glyph box.

Out: publishing the 1.0.2 files on the release feed (owner/operator release step: `bun scripts/plugins/release-hwp.ts
--upload`). Opening brackets 「『【 from this font are drawn over the next character, because rhwp lays them out at
the width its own table gives HCR Batang; that is rhwp's layout, better than a box, and left for upstream.

## Steps

1. Pins: `resources/hwp/manifest.json` gets the second font with `url` and `optional: true`; `.gitignore` the file.
2. `scripts/hwp-bundle.ts` downloads and checks it; `drivers.ts` accepts required + optional pinned fonts;
   `hwp-engine.ts` loads an optional font only when the package has it; the plugin manager passes the package's fonts.
3. `build-hwp.ts`: version 1.0.2, component and NOTICE line; notices files; release-check forbids the new font name.
4. Tests; `bun scripts/plugins/release-hwp.ts` writes the 1.0.2 pins into `resources/plugins/catalog.json`.

## Decisions

None new. Follows "HWP Preview cleared" (docs/DECISIONS.md): fonts are pinned, unchanged, OFL.

## Risks

- Servers that already installed 1.0.0: still accepted (optional font). Older cores refuse a 1.0.2 package (two fonts),
  but they only install what their own list pins (1.0.0).
- Until the 1.0.2 files are uploaded, a server on this build cannot install the plugin from the list (download 404).
  Upload them before or right when this merges.
- Package size: about +13.6 MB per target (gzip).

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/hwp-*.test.ts`, `tests/unit/plugins-*.test.ts`.

## Result

Built as planned. `build-hwp.ts` also drops pins of another version before it reads the list (raising the entry's
version no longer breaks the build), and takes `oneFont` so tests build a package as 1.0.0 was packed. Packages:
27.4–29.1 MB per target (1.0.0: 14.4–15.9 MB). `tests/unit/hwp-symbol-font.test.ts` fails without the second font
(12 of 19 symbols drawn as boxes) and passes with it. The 1.0.2 files are not on the feed yet (Out).

Merge queue run 50938198136 found two things, fixed here:
- The packages were first built and uploaded as 1.0.1 with Bun 1.4.4. The gzip bytes depend on Bun's zlib, so CI
  (Bun 1.3.12, versions.json) rebuilt other bytes. Published files are never replaced, so the plugin is 1.0.2, built with
  Bun 1.3.12; 1.0.1 stays on the feed unused. `release-hwp.ts` now refuses to run under another Bun than versions.json's.
- On Linux the renderer draws nothing for a missing glyph (macOS draws a box), so the render test found no lines. It now
  finds lines by a Hangul anchor on each line and reads "missing" as what the renderer draws for an unassigned code
  point on that platform (a box or nothing).
