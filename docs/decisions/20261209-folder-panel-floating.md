# The folder panel floats at the top right of the chat, as T3 Code's thread details card, as tall as its content

- Date: 2026-12-09
- Status: superseded by [20261209-remove-local-claude-code](20261209-remove-local-claude-code.md)
- Supersedes: "Rule, the place" and "Rule, the look" of [20261208-folder-side-panel](20261208-folder-side-panel.md)
  (its sections, Git, the folder rules, the moment and Open in Finder stay)
- Branch: fix/folder-panel-floating (plan: [docs/AGENTS/plan/20261209-0134-folder-panel-floating.md](../AGENTS/plan/20261209-0134-folder-panel-floating.md))

- **Ask:** the owner (2026-12-09): "sidebar nya ko ga mirip t3, harusnya kan ngambang gitu bukan sidebar full di kanan,
  dan stylenya juga minim banget di t3 bagus" (it does not look like T3 Code: it should float, not be a full-height
  sidebar on the right, and T3's style is far more minimal).
- **Rule, the place:** the panel's own view (`folder-panel.html`) floats over the team page at the top right of the
  page's column, as T3 Code's thread details card (read from its source at commit 6fdafcb2,
  `apps/web/src/components/chat/ThreadDetailsCard.tsx` and `threadDetailsCardLayout.ts`): 280 px wide, 12 px from the
  right edge, 12 px under the chat's header (the chip's bottom, taken only within the top 160 px; 56 px when it came
  from the app menu). Its view is exactly as big as the card: the card is as tall as its content (its page says its
  height) and scrolls past the room it has. The page keeps the whole column; nothing gets narrower. Its bottom stays
  12 px above the composer when the composer reaches under it (the composer's top only within the run card's band),
  and above that band when no composer box is known, so it never covers the composer or Send. No scrim.
- **Rule, open and close:** the chip toggles it and shows it is open; Escape and ✕ close it. It comes in from 98 % and
  transparent in 150 ms (T3's popup; none with reduced motion). A column of 980 px or more keeps it open when the
  keyboard leaves it (T3's inline card); a narrower column closes it when the keyboard goes to the team page (T3's popover), never while the window lost the keys (Change's folder dialog, another app) or while the panel asks its first-link question (review of #1282). The moment of its buttons
  starts again when its top left or width moves, not when only its height follows its content.
- **Rule, the look:** T3 Code's card (`ThreadDetailsSection.tsx`, `threadDetailsPanelStyles.ts`), in the app's own
  tokens and icons, no T3 names or logos: a 16 px round card with a hairline border and no drop shadow; the head is the
  folder's name in 12 px and a 24 px ✕, with no rule under it; sections of 8 px padding split by hairlines, 11 px
  muted headings in a 32 px line, 32 px rows of a 16 px icon, a 13 px label and muted meta on the right, a faint hover.
- **Why:** a floating card that is only as big as what it shows reads as T3 Code's and leaves the chat its width; the
  full-height column was mostly empty card.
- **Left out:** moving the page's chat lane out from under the card (T3 Code does; our page is another app, so on a
  narrow window the card covers the right edge of the answer until it is closed); dragging; keeping it open across
  restarts.
- **Tests:** `tests/unit/e-run-card.test.ts` (floatPanelRect), `desktop/e2e/folder-side-panel.spec.ts`.
- **Version impact:** patch, the same panel and sections in another place with a smaller look; no protocol change.
