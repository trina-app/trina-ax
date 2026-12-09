# The folder panel floats at the top right of the chat, as T3 Code's thread details card, and is as small as its content

- Date (UTC): 2026-12-09 01:34
- Branch: `fix/folder-panel-floating`
- Status: done
- Where: desktop/src (main process places the panel's view, ui/ draws it). Why: the panel is the desktop app's own view
  (docs/REPOSITORY-RULES.md, desktop shell)
- Version impact: patch, the same panel with the same sections in another place and a smaller look; no protocol change

## Goal

The owner (2026-12-09): the folder panel opened from the chat's folder chip is a full-height column on the right that
makes the chat narrower, with big headings, large rows and much empty card. T3 Code's thread details card floats. Make
the panel float like it and look as minimal.

## Scope

In: where the panel's view goes (a floating card at the top right of the page's column, 280 px wide, 12 px from the
top of the chat area and the right edge, as tall as its content, capped above the composer); the page keeps its whole
width; no scrim; its look (no big title row, T3's section and row sizes); a short open animation; the tests that check
its place.
Out: moving the team page's chat lane out from under the card (T3 Code does; our page is another app); dragging,
remembering open across restarts.

## Steps

1. Read T3 Code's `ThreadDetailsCard`, `threadDetailsCardLayout`, `ThreadDetailsSection`, `threadDetailsPanelStyles`
   and the popover (MIT; NOTICE already names it).
2. `common/run-card-place.ts`: `floatPanelRect` (place from the column, the chip and the composer, height from the
   page's want) replaces `sidePanelLayout`.
3. `main/app-window.ts`: the panel's view floats over the page (the page keeps the column); its page reports its
   height (`ui:term-panel-size`, panel view only); its moment restarts only when its top left or width moves.
4. `ui/terminal.ts`, `ui/ui.css`: no scrim; the card fills its view; compact head; T3 sizes.
5. Tests: `tests/unit/e-run-card.test.ts`, `desktop/e2e/folder-side-panel.spec.ts`.
6. Decision file superseding "the place" and "the look" of `20261208-folder-side-panel.md`; changes note.

## Decisions

`docs/decisions/20261209-folder-panel-floating.md` (supersedes the place and look rules of
`docs/decisions/20261208-folder-side-panel.md`).

## Risks

A floating card covers the right edge of the chat on narrow windows (T3 Code does the same in its popover mode). The
composer and Send stay clear: the card's bottom stops above the composer's band. Button timing and the panel's
security rules do not change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `tests/unit/e-run-card.test.ts`,
`tests/unit/e-git-summary.test.ts`, `desktop/e2e/folder-side-panel.spec.ts`.

## Result

Built as planned. T3 Code's commit 29426f3f was not in a shallow clone of its main; the source was read at 6fdafcb2
(NOTICE names both). Beyond the plan: with no composer box known, the card's bottom also stays above the composer's
usual band (the e2e picture of a narrow window showed it over the composer otherwise); `desktop/e2e/terminal.spec.ts`'s
fake composer was narrowed so it does not reach under the card. PR: see the branch's pull request.
