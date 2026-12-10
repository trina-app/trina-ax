# The AI's tab title mark is always "[Trina] ", never with a profile name

- Date: 2026-12-10
- Status: accepted
- Supersedes: the profile-name part of [the title mark plan](../AGENTS/plan/20261209-0806-chrome-trina-title-prefix.md)
- Branch: fix/chrome-title-mark-plain (the owner)

- **Ask:** the owner (2026-12-10): "[Trina|<profile name>] " in front of the AI's tab titles is too long. Use "[Trina] "
  only, always.
- **Rule:** the Chrome extension puts `[<brand>] ` (brand: the first word of `PRODUCT.shortName`) in front of the title
  of every tab the AI acts on and of the wake window. It never adds a profile name, a team link label or an account,
  however many profiles the person has. The rest of the 2026-12-09 plan stays: when the mark goes on and comes off, the
  isolated-world page script, a panel run's 11-minute lease, and that the AI and the server never read the mark.
- **Old marks:** `stripMark` (`MARK_SOURCE`) still removes the `[<brand>|<name>] ` form 0.15.0–0.16.9 put on, so tabs
  still open with it and titles in Chrome's history reach the AI and the server without it. The page script strips it
  too, so such a tab gets one plain mark the next time the AI acts on it.
- **Why:** the mark is there so the AI's windows are easy to spot in Chrome's Window menu; the brand alone does that,
  and the name made every title long.
- **Left out:** the code that picked the name (team link label, standalone name, profile name, account, the
  only-profile check) and the worker message the wake window asked for it are removed, not kept unused.
- **Tests:** `tests/unit/chrome-ext-title-mark.test.ts` (fixed mark, old form stripped from titles, tool results and
  history), `tests/e2e/chrome-title-mark.test.ts` (a linked profile with a label gets "[Trina] " in real Chromium).
- **Version impact:** patch, extension 0.16.9 → 0.16.10 (dev; last released 0.16.2): a shorter title prefix, no new feature, no format change.
