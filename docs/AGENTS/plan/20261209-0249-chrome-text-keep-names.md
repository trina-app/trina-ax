# Chrome extension pages: product names never split across lines

- Date (UTC): 2026-12-09 02:49
- Branch: `fix/chrome-text-keep-names`
- Status: done
- Where: chrome-extension/src/i18n.ts (the pages' one text lookup), panel.ts (the starter it sends). Why: only text the
  extension's own pages draw changes (docs/REPOSITORY-RULES.md)
- Version impact: none for the extension number: 0.14.0 (dev) is not tagged yet, so this ships in it (no
  `chrome:bump`); app none

## Goal

The welcome tab walk (release gate) showed Korean lines breaking inside product names at their spaces: "Claude | Code",
"Trina | AX", "Claude Code · | Codex" (a line starting with "Codex와" after a dangling "·" is fine, but "·" starting a
line or a name torn in two is not). `word-break: keep-all` does not help: these breaks are at spaces.

## Scope

In:
- CSS: the popup and side panel bodies already have `word-break: keep-all; overflow-wrap: anywhere` (popup.css,
  panel.css body); buttons and paragraphs inherit them. Nothing to add.
- `t()` in i18n.ts (every extension page's words, both the browser-language and the team-language path): the spaces
  inside the product's name (`PRODUCT.displayName`) and "Claude Code" become U+00A0, and the space before " · " too,
  so "·" never starts a line.
- The side panel's starter questions are `t()` words that are sent as the chat message: they go with plain spaces.
- Not touched: `_locales` (built by `chromeMessages`, also the store's name and description), the store listing,
  anything sent to the server or a helper.
- Unit test: `t()` keeps the names joined in all 6 languages; existing tests that compare words with normal spaces
  normalise NBSP.

Out: other wrap rules, word changes.

## Steps

1. i18n.ts `keepNames` in `t()`; `plainSpaces` for the starter send in panel.ts.
2. Unit test; update e2e assertions that compare innerText.
3. typecheck, unit + e2e chrome-welcome-tab, check:prepush; screenshots of team-ko-narrow, team-ko-normal, ask-ko-normal.
