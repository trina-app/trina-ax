# UI polish round 2: the composer, greys by the ink's opacity, the folder chip

- Date (UTC): 2026-12-11 02:25
- Branch: `feat/ui-polish-composer`
- Status: done
- Where: `web/` (tokens in `web/src/index.css` and `web/src/theme.edition.css`, the message box, the AI picker, the
  chat header, the dialog). Why: the owner's UI/UX focus; round 1 (PR #1299,
  [docs/decisions/20261209-ui-polish-t3-chrome.md](../../decisions/20261209-ui-polish-t3-chrome.md)) left these over.
- Version impact: minor, a visible UI change; no API, settings or data change.

## Goal

The message box and the text around it feel as calm as the best developer chat apps, without making Korean text
smaller or harder to read. Grey text keeps the warm tint of the ink on every surface.

## Scope

In:
1. Text greys from the ink's opacity: `--c-muted` the ink at 72 %, `--c-faint` at the lowest level that keeps 4.5:1
   on every ground (canvas, surface, subtle, hover, bubble, aside) in all four looks, and two levels that are never text
   a person must read: `--c-decor` (55 %: dots, separators) and `--c-placeholder` (45 %: the message box's hint only).
   The contrast tests compute these over each ground.
2. The message box: radius 24 → 20px; edge the ink at 14 % at rest, 28 % focused, and a 2px accent ring (≥ 3:1) with
   keyboard focus; dark shadow `0 14px 32px -18px` at 70 %; the row's controls (attach, the AI picker, the mic, chips)
   32px with an 8px radius; the AI picker's panel 576 → 480px.
3. The folder chip in the chat header (desktop app): a quiet 32px chip with an 8px radius, a clear hover, the name cut
   with "…" and in full in its tooltip.
4. Cheap extras, each checked against dev first: dialog header 20px padding and no rule; the chat header's rule only
   once the chat is scrolled; one scrim (black 40 % light, 60 % dark).

Out: settings pages, the 화면 page, theme cards, chat width (another branch); glass; T3's names and colours.

## Steps

1. Tokens and contrast tests (tokens.ts reads `color-mix` levels).
2. Composer frame, controls, picker width.
3. Folder chip.
4. Dialog header, chat header rule, scrim.
5. Decision, `changes/` note, DESIGN-SYSTEM.md.
6. Checks, unit tests, e2e specs, before/after screenshots.

## Decisions

New: `docs/decisions/20261211-ui-polish-composer.md`. Changes the composer frame of
[20261126-composer-shell](../../decisions/20261126-composer-shell.md) (the 3:1 field edge at rest).

## Risks

Contrast: 55 % of the ink falls under 4.5:1 in light, so it is not used for readable text. The folder chip shows only
the folder's name: the desktop app never gives the page a local path (20261206-chat-folder-first), so its tooltip shows
the full name, not a path. e2e specs that read border colours or radii.

## Tests

`bun run typecheck`, `check:prepush`, `check:docs`, `check:i18n`, the full web unit tests, the composer, picker, chat
and a11y e2e specs against origin/dev.

## Result

Built as planned, with three changes:
- `--c-faint` is the ink at 64 %, not 55 %: 55 % is 3.7–4.1:1 in light, under the 4.5:1 that dates and counts need.
  55 % became `--c-decor` (the typing dots), 45 % `--c-placeholder` (the message box's hint only).
- The message box's 2px accent ring is drawn in index.css (`[data-composer-frame]`) and only after the keyboard moved
  focus there (`data-input="keyboard"`): with `:focus-visible` it showed on every chat the page opened with focus in the
  box.
- The folder chip's tooltip has the full name, not a path: the desktop app never gives the page a local path.
The settings dialog's scrim was already black 40 % / 60 % and is in the other branch's files, so it is left as it is.
