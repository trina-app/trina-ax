# Chrome side panel: the app's look, a clear AI picker, a better chat

- Date (UTC): 2026-12-01 06:59
- Branch: `feat/extension-panel-redesign`
- Status: done
- Where: `chrome-extension/` (panel, popup look). Why: the extension is its own surface (docs/REPOSITORY-RULES.md)
- Version impact: extension minor (a file attach and a labelled AI picker are new features of the panel); app none

## Goal

The owner found the side panel chat plain and its colour wrong ("왜 갑자기 초록색임?"), and did not understand the
header's bare engine dropdown. The panel should look like Trina AX (the web app's tokens, brand orange, warm neutrals,
light and dark from the system) and read like a good browser-assistant panel (reference: Aside's panel and composer).

## Scope

In:
- One token sheet `chrome-extension/src/theme.css` = web/src/theme.edition.css (light + dark by system); panel and popup
  use it. The green (#137333/#34a853, the extension's own Google-style palette) goes. A unit test keeps the two in step.
- Header: SVG icons, chat title; no engine select there.
- Composer: one box (page chip inside, text, a toolbar with attach "+", the AI picker, a round send/stop).
- AI picker: "답하는 AI: Trina AX ▾" opens a menu, each option with a one-line description; an option that cannot run
  here is disabled with the reason (needs the desktop app on a Mac); the choice is remembered (chrome.storage.local).
- Attach: screenshot of this tab, or a file from the computer (team AI only; the local engines take words only).
- Answers: plain (no bubble) with the web app's Markdown look (code blocks dark, tables, links); the person's message
  in a quiet bubble; steps fold into "작업 N단계" once the answer ends, like the web app.
- Empty state: the mark, one line, three starters about the page in front (sent with this page).
- Popup: the same tokens only (its connect flow is untouched).

Out: popup flow and words, the worker, the server, the store listing.

Removed: the header `<select>`, the separate "Screenshot" chip, the empty state's paragraph, unicode glyph icons.

## Steps

1. Preview harness: the unpacked extension in Chromium with a faked chrome/fetch (tests/e2e/chrome-panel-look.test.ts),
   before shots at 360/480, light/dark, ko/en.
2. theme.css + panel.css rewrite, popup.css tokens.
3. panel.ts: header, composer, picker, attach, steps fold, empty starters. Engine descriptions/availability.
4. Words in the six languages (en source).
5. Tests: unit (tokens, words), e2e look test (picker, steps fold, starters, no overflow at 360); after shots.
6. `bun run chrome:bump minor`, changes/ note, PR into dev, queue.

## Decisions

none (the panel follows docs/decisions/20261129-chrome-side-panel.md and 20261129-chrome-local-engines.md)

## Risks

Other agents change the popup's connect flow: only popup.css tokens change here. Extension version: a parallel bump
conflicts in shipped.json, solved at merge by bumping again.

## Tests

`bun run typecheck`, chrome-ext unit tests, the new e2e look test, the panel e2e, `bun run check:prepush`.

## Result

Built as planned. Reference: Aside's composer (one box, quiet pill controls under the words, a menu with a line per
choice). After review: a menu closes on click (not mousedown, which ate the click), focus returns to the control that
was redrawn, Escape returns to the opener, the menus are plain button groups (no menu role without arrow keys), switching
to a local engine drops attachments it cannot take, a file over 50 MB is named and not sent, a remembered AI that can
no longer run falls back to the team AI, a starter leaves the person's draft alone, the not-ready screen disables the
box. Extension 0.10.0. The real-server panel e2e (tests/e2e/chrome-panel.test.ts) fails the same way on origin/dev on
this Mac (the AI's clicks never reach the page): not this change.

