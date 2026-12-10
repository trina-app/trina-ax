# A calmer chrome: one popup shadow, a short open motion, 14px rows in 32px, a softer chat rhythm, less at rest

- Date: 2026-12-09
- Status: accepted
- Supersedes: the computer's row and section-header sizes of "Panels: Slack-sized type" and "Panels: three levels you
  can tell apart" in [docs/DECISIONS.md](../DECISIONS.md) (rows 15px in 30px, headers 15px/600 in ink), and the 30px
  rows of [20261121-trina-history-like-rooms](20261121-trina-history-like-rooms.md); phones are unchanged
- Branch: feat/ui-polish-t3-chrome (plan: [docs/AGENTS/plan/20261209-0416-ui-polish-t3-chrome.md](../AGENTS/plan/20261209-0416-ui-polish-t3-chrome.md); the owner, UI/UX focus of 2026-12-09)

- **Ask:** the app should feel as calm as the best developer chat apps, without making Korean text smaller. A visual
  audit compared the chrome with a well-made open-source chat client and ranked ten changes; this takes the cheap ones
  (popup shadow, motion, rows, chat rhythm, density, three small extras).
- **Rule, popups:** every menu, the AI picker, tooltips, toasts, dialogs, settings and search use one shadow,
  `--c-shadow-pop` (`shadow-pop`), and a soft edge, `--c-line-soft` (the ink at 10%, `border-line-soft`). Light:
  `0 16px 40px -18px rgb(0 0 0/22%), 0 0 0 1px rgb(0 0 0/6%)`; dark: `0 18px 44px -18px rgb(0 0 0/80%), 0 0 0 1px
  rgb(255 255 255/8%)`. Tailwind's `shadow-lg` (10% black) did not show on the dark canvas.
- **Rule, motion:** a popup opens over 150ms from opacity 0 and scale .98 on `cubic-bezier(.32,.72,0,1)`
  (`animate-pop-in`); a scrim fades in over 150ms (`animate-scrim-in`); a toast rises 8px and fades in over 200ms
  (`animate-toast-in`). Phones' sheets only fade with their scrim. Closing is instant: an exit animation needs the popup
  kept in the page after it closes, which is not cheap and makes every "it is gone" check wait. The animation uses the
  `scale` property, not `transform`, so a popup that places itself with a transform keeps it; a menu that measures itself
  to fit the window measures its unscaled box (`unscaledRect`, lib/popoverFit.ts). Reduced motion turns it all off (the
  global rule in index.css, plus no animation at all for these three); no test-only switch: specs that measure a popup
  right after a click run with reduced motion, as the repo's specs already do.
- **Rule, rows (computers):** a list row is 14px (`--text-row`, was 15px) in 32px (`--spacing-row`, was 30px) with 2px
  between the rows of a list panel; a section's header is a 13px/500 label in c-muted (was 15px/600 in ink); the open
  row is 500 (was 600), an unread one stays 600; a list panel's title is 15px/600 (was 18px). Phones keep their own
  sizes and the 44px touch minimum.
- **Rule, the chat:** an answer stays 16px; its line is 26px (was 28px) on a computer, in the ink at 92%; paragraphs
  12px apart; answer headings h1 20, h2 18, h3 16, all 600, 20px above and 8px below. 20px between turns (was 24px),
  12px from a question to its answer. The person's bubble has an 18px radius (was 24px), 10×14px padding, and in light a
  colour of its own (`--c-bubble` #efe9df, 1.17:1 on the canvas, was 1.08:1; c-faint on it 4.8:1).
- **Rule, less at rest:** a section header's tools (filter, "+", "⋯") and the fixed rows' shortcut keys show only while
  the pointer is on them or the keyboard is in them; they stay in the tab order (only see-through at rest) and are always
  shown on touch screens and phones, while a menu of theirs is open and while the filter is on. An empty section of mine
  shows its header only on a computer with a mouse (its "⋯" has the same Add); its "how to fill it" line shows while the
  keyboard is in the section, so Tab still reaches its button. Not on hover: the line pushed every section under it down
  as the pointer moved over the list (a drag from a row below missed its row). The kind
  sections (채널, 1:1 대화) and an empty section of mine stay listed: their header is where a dragged row is dropped and
  where "+" and "⋯" live, so hiding them would leave no way to them. The one empty-panel hint stays.
- **Rule, small extras:** a computer's menu draws a hairline before its first danger item (Delete), as the phone's sheet
  did; tooltips are no longer inverted: the surface with ink text, 12px/500, the popup edge and shadow, shown after
  500ms (was 300ms) and at once on keyboard focus; search's `text-text` (no such token) is `text-ink`.
- **Left for later:** settings group cards, a 화면 page, theme cards, a chat width setting, greys made from the ink's
  opacity, a softer composer.
- **Tests:** list-pieces, type-scale-source, markdown-render, activity-one-selected, deck-progress and tooltip unit tests
  take the new values; the sidebar-sections and history-sections e2e specs check that the empty line is hidden and shows with keyboard
  focus. Specs that measure a popup or read its colours right after a click run with reduced motion (presence,
  phone-targets, and single tests in file-menu, folder-access, google-apps, integration-templates), as other specs do;
  under reduced motion a popup has no animation at all (a 0.01ms one still drew its transparent first frame), and a menu
  never transitions its place (`md:transition-none` in menuBoxCls).
- **Version impact:** minor (a visible UI change; no API, settings or data change).
