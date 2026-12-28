# A seal next to text in a page-filling Hangul form lands where the note says

- Date (UTC): 2026-12-21 02:19
- Branch: `fix/hwp-stamp-placement`
- Status: done
- Where: server/src/files (edit_hwp's image change). Why: the picture placement lives there (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a bug fix in edit_hwp, no new feature or setting

## Goal

A person asked Trina to put a company seal next to "대표이사 ○ ○ ○ ㊞" in a 주주명부 .hwp. edit_hwp said the
picture was at ㊞, the preview drew it at the table's bottom-right corner, and moving it changed nothing; Trina gave up
and told the person to drag it in Hangul. A picture placed next to a text must land there in Hangul and in the preview,
so the AI can check it on the preview.

Root cause (reproduced with a made-up 주주명부 and the pinned renderer): the page is one table, so no body paragraph
starts on it. edit_hwp then anchored the picture in the cell paragraph but wrote its place from the paper. An object a
cell holds is placed from the cell (and kept inside it): the renderer drew the seal 124 px (33 mm) to the right, pushed
into the cell's corner, and every move was clamped back there. The file was wrong, not only the preview.

## Scope

In:
- A page that is one table (the table starts on the page): anchor the picture in the body paragraph that holds the
  table, its control right before the table's (records in control order; .hwp layout cache lines after it moved by 8
  WCHARs; .hwpx that paragraph's layout cache dropped), placed from the paper as on other pages. Nothing in the table
  moves.
- A table that goes on from the page before (no body paragraph starts on the page): the cell is the anchor, so the
  picture is placed from its own paragraph (vertical and horizontal) and kept inside the cell (made smaller if larger),
  and the note says so.
- Unit tests, including the renderer: the picture is drawn where the note says, on ㊞, and no text moves (.hwp with and
  without Hangul's layout, .hwpx).

Out:
- ㊞ (and ※, ☎, ㉿) drawn as a box in the preview: the pinned Noto Sans KR has no such glyphs. rhwp takes a second font
  from its font folder (checked locally), so the fix is a second pinned font in the HWP Preview plugin: a new plugin
  version, its pins (`scripts/plugins/release-hwp.ts`) and published files. That is the release owner's; a follow-up.

## Steps

1. Reproduce with a made-up form and the pinned renderer (done).
2. hwp-changes.ts placeImage: the table-paragraph anchor, then the cell anchor with inCell (hwp-picture.ts).
3. hwp-edit.ts / hwpx-edit.ts pictureAt: a picture before a table; horizontal place from the paragraph.
4. Tests, typecheck, check:prepush.

## Decisions

none (the earlier rule "never a paragraph that holds a table" was about a control added after the table; it stays).

## Risks

Only edit_hwp's image change. No migration, no UI text, no new dependency, no plugin change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/hwp-picture.test.ts tests/unit/hwp-edit.test.ts
tests/unit/hwpx-edit.test.ts tests/unit/hwpx-float.test.ts tests/unit/places-hwp-picture.test.ts`.

## Result

Built as planned. The new renderer test fails on the old code (the seal drawn 124 px off the note) and passes now for
.hwp with and without Hangul's stored layout and for .hwpx. The earlier test "a page that is one table: the picture is
in the cell" now checks the table-paragraph anchor instead. Not checked in real Hangul or Hancom Docs: the Hancom Docs
web page did not load in the browser used for checks (2026-12-21); the place from the paragraph and the anchor before
the table have one meaning in Hangul, so they do not depend on how Hangul treats a paper place inside a cell.
The ㊞ glyph stays a follow-up (Scope, Out).
