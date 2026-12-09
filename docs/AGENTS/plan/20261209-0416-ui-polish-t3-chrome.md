# Calmer chrome: one popup shadow, open motion, 32px rows, a softer chat rhythm

- Date (UTC): 2026-12-09 04:16
- Branch: `feat/ui-polish-t3-chrome`
- Status: done
- Where: web/ (index.css, theme.edition.css and the menu, tooltip, toast, dialog, sidebar and chat components). Why:
  only how the web app (and the desktop app, which shows the same web UI) looks (docs/REPOSITORY-RULES.md)
- Version impact: minor. A visible UI change, no API, settings or data change (docs/RELEASE-CI.md "Version numbers")

## Goal

The chrome around the chat feels dense and abrupt: popups have an almost invisible shadow in dark mode and appear with
no motion, sidebar rows mix 14 and 15px text and three weights, every empty section shows a hint, and the chat uses a
loose 24px rhythm with a pill-shaped user bubble that disappears in light mode. This PR makes the chrome calmer without
making Korean text smaller: answer text stays 16px.

## Scope

In (the visual audit's items 1, 2, 4, 5, 6 and three cheap extras):

1. One popup shadow (`--shadow-pop`) and a soft popup border (ink at about 10%) on menus, the AI picker popover,
   tooltips, toasts and dialogs; light and dark values in index.css and theme.edition.css.
2. Open motion: popups, menus, the picker, dialogs, settings and search fade in and scale .98 → 1 over 150ms
   (`cubic-bezier(.32,.72,0,1)`); the scrim fades in 150ms; toasts slide up 8px over 200ms. Reduced motion turns it off,
   and the e2e tests turn it off.
3. Sidebar rows: 32px (was 30), 14px text, section headings 13px/500 muted (was 15px/600), active row 500 (was 600),
   2px between rows, panel title 15px/600 (was 18px).
4. Chat rhythm: answer 16/26 (was 16/28) at ink 92%, paragraphs 12px apart, headings h1 20 / h2 18 / h3 16, 20px
   between turns (was 24) and 12px from a question to its answer, user bubble radius 18px (was 24) with 10×14px padding,
   a darker light-mode bubble (at least 1.15:1 against the canvas).
5. Less at rest: the section filter and ⋯ buttons and the shortcut hints show on hover or keyboard focus (always on
   touch); empty sections are hidden, with one hint only when the whole panel is empty.
6. Extras: a separator before danger menu items on computers too; tooltips on the raised surface with ink text, 12px/500,
   a 500ms delay (at once on keyboard focus); the `text-text` class in SearchDialog.tsx replaced by the real token.

Out (later PRs): settings group cards, a 화면 page, theme cards, chat width, opacity-based greys, composer softening.
Local Claude Code paths and composer/ModelPicker internals are left alone (another PR removes Local Claude Code); only
the picker popover's shadow, border and motion classes change.

## Steps

1. Tokens in index.css and theme.edition.css: `--shadow-pop`, `--c-line-soft`, `--ease-out-soft`, durations, keyframes.
2. Apply them to MenuButton and the other menus, ModelPicker's popover, Tooltip, toasts, Modal, SettingsDialog and
   SearchDialog.
3. Sidebar row tokens, List.tsx, PanelFrame.tsx, TrinaPanel.tsx, SidebarSections.tsx and TrinaList.tsx.
4. Markdown.tsx, chat/Messages.tsx, pages/Chat.tsx and the prose rules.
5. Update the unit and e2e tests that assert the old sizes (only their expected values).
6. Before and after screenshots at 1440×900 in dark and light from the mock server, for the owner's review.

## Decisions

`docs/decisions/20261209-ui-polish-t3-chrome.md`: the chrome rhythm (shadow, motion, rows, chat rhythm, density).

## Risks

- e2e tests click right after a popup opens: the motion is turned off in the test build so they stay stable.
- Contrast: the a11y and field-contrast tests must stay green; the tooltip and the light bubble change colours.
- Text size (90–140%): every new size is in rem.
- Phone: the 44px touch minimum and the phone overrides stay as they are; hover-only tools stay visible on touch.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`, the full web unit suite, the
web e2e specs for the sidebar, chat, menus, picker, settings and search.

## Result

Built as planned, with these differences:

- Closing is instant (no 100ms close): an exit animation needs the popup kept in the page after it closes.
- Empty sections: on a computer with a mouse an empty section of mine is its header alone, and its "how to fill it" line
  shows only with keyboard focus in the section. On hover it pushed every section under it down while the pointer moved.
  The kind sections (채널, 1:1 대화) and empty sections of mine stay listed: their header holds "+", "⋯" and the drop.
- No test-only switch. Under reduced motion a popup has no animation at all (a 0.01ms one still drew its transparent
  first frame), and the few specs that measure a popup right after a click ask for reduced motion, as other specs do.
  Menus never transition their place (`md:transition-none` in menuBoxCls).
- Settings rows (SettingRow uses the list row size) are 14px on computers too.

Before/after screenshots (1440×900, dark and light, mock server) are attached to the PR for the owner's review.
