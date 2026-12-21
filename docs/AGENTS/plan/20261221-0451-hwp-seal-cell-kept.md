# edit_hwp: a picture a table cell holds lands at its text in Hangul, at its size

- Date (UTC): 2026-12-21 04:51
- Branch: `fix/hwp-seal-cell-kept`
- Status: done
- Where: server/src/files (hwp-picture.ts, hwp-changes.ts, hwp-edit.ts, hwpx-edit.ts), tests. Why: follow-up to #1549
  ([plan](20261221-0219-hwp-stamp-placement.md)); its cell case was wrong in Hancom Docs.
- Version impact: patch: a bug fix in edit_hwp's picture placement, no new feature or setting.

## Goal

When a table goes on from the page before and no body paragraph starts on the page, edit_hwp anchors the picture in the
cell's paragraph (#1549). Hancom Docs drew that seal 3.5 mm wide at the table's top edge instead of on ㊞. The preview
(rhwp) drew it at ㊞. A seal put at ㊞ must be at ㊞, at the size asked, in Hangul too.

## Scope

In:
- Find out, in Hancom Docs web, how Hangul places a floating object a cell paragraph holds (relative-to, "keep in page
  area" flowWithText, holdAnchorAndSO), on a real two-page table.
- Write the in-cell picture so Hangul reckons it from its own cell paragraph, on that page; keep the asked size.
- The reviewer's notes on #1549: the anchor paragraph must start on this page (a cell that splits across pages); the
  horizontal reference when the line is narrower than the paragraph; whether the render test runs in CI.
- tests/lib/hwp.ts files that Hancom refuses: fix if cheap, else note why.

Out: the body-paragraph cases of #1549 (verified in Hancom), the ㊞ glyph in the preview font (plugin release).

## Steps

1. Variant files (test data only, uploaded as "[트리나 확인] …", deleted after) opened in Hancom Docs web.
2. Fix the writers and inCell(); the note says when the row grows.
3. Unit tests; the pinned-renderer test for a table on two pages.
4. Generate .hwp and .hwpx with edit_hwp from a Hancom-saved base and check them in Hancom Docs web.

## Decisions

none

## Risks

A seal taller than its row makes the row grow (Hangul keeps an object a cell holds inside the cell); the note says so.
No migrations, no UI text.

## Tests

hwp-picture, hwp-edit, hwpx-edit, hwpx-float, hwp, hwp-preview, hwp-engines, places-hwp-picture; typecheck,
check:prepush.

## Result

- Root cause, seen in Hancom Docs web with variant files: Hangul places a floating object that a cell paragraph holds from
  that paragraph, on that paragraph's page, only when the object is kept in the cell (HWPX `flowWithText="1"`, HWP
  attribute bit 13, "keep in the page area"). With it off (what #1549 wrote) Hangul places it from the paragraph that holds
  the table, on the table's first page: from the paper, the page or the paragraph alike, and `holdAnchorAndSO` does not
  change that. The 3.5 mm was ours: inCell() made the seal as small as the row.
- Fix: such a picture is written kept in the cell, from its paragraph both ways, at the size asked (narrower only to the
  paragraph's width), never above its paragraph's top. A seal taller than its row makes the row grow (Hangul and the
  preview both do); the note says so. The anchor is a paragraph of the cell that starts on this page.
- Reviewer notes on #1549: the anchor paragraph is now one that starts on this page (cellAnchor). The renderer's text
  line box is the paragraph's box whatever its alignment or indent (checked with a centred, indented paragraph), and
  Hancom drew the seal at ㊞ in a centred cell. The renderer test runs in CI: the unit shards run `prepare:hwp`.
- tests/lib/hwp.ts: Hancom Docs refused its files because the section definition lacked the footnote/endnote shapes
  and the three page border fills Hangul writes under it; added. Its text then opens one character per line in Hancom
  (the kit's DocInfo character and paragraph shapes are zeros): not fixed. Its tables also do not split across pages
  in the renderer (it reads them as a floating shape), so the new renderer test is .hwpx only.
