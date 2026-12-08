# Local Claude Code UI fixes: menus inside the window, Local Claude Code in a new chat, terminal-only sessions

- Date (UTC): 2026-12-08 11:15
- Branch: `fix/local-claude-ui-fixes`
- Status: done
- Where: web (composer), desktop (run card place, Local Claude Code folder, Claude Code session lists), shared. Why:
  four problems found while testing Local Claude Code (#1264) in the desktop app (see docs/REPOSITORY-RULES.md)
- Version impact: patch, fixes of existing screens; no new API or setting

## Goal

Testing the desktop app (a tall window, Home with an empty composer) showed:

1. The composer's AI menu (models and "How hard it thinks") always opens upward with a fixed height, so its top is cut
   off by the window's top when the box is high on the page.
2. The Auto pill's sheet ("How commands run") is the app's own card, placed like a run card: in a band near the
   bottom of the column. On Home the composer is high up, so the sheet floats far below the pill, over the "Continue
   from Claude Code" list.
3. Local Claude Code is not offered in a new chat (Home, a project's new chat), so a developer cannot start with it.
4. Home's "Continue from Claude Code" list (and the folder panel's) is flooded by sessions other programs started
   (Agent SDK runs, other apps), shown as "Not from the terminal".

## Scope

In:

1. Web: the composer's AI list and the "retry with another model" list measure the room above and below their button
   and open where they fit, capped to the room with their own scroll (a small shared helper `lib/popoverFit.ts`).
   MenuButton (the Local Claude Code mode pill, other menus) already fits itself in the window (menuSpot): checked, kept.
2. Desktop: the pill sends its own box with `autoMode({ at })`; the app places the mode sheet next to the pill (above
   it, else below it), whole inside the column (`common/run-card-place.ts` `anchoredRect`). Without a box (an older
   page, the one-time question) the place is as before. Not the same bug as (1): (1) is the page's list, (2) the
   app's card.
3. Web: `localEngineNew` offers Local Claude Code in a new chat's picker when the chat will be the person's own
   private chat (not shared in a team project, not a guest, not with every chat confidential) in a desktop app whose
   pane version runs it. Desktop: when the chat has no linked folder, Local Claude Code asks the folder question on the
   card first (the same question a run asks: recent folders, Choose folder, New folder) and links the answer to the
   chat, then starts; no answer still ends with the "no folder" message. Server gate unchanged (checked: a just-made
   private chat of the person, sent from the desktop window, passes `devAgentOff`; `newChatEngine` accepts the engine
   when it is on).
4. Desktop: the session lists (Home and the folder panel) list only sessions started in the CLI in a terminal; the web
   Home list also drops `source: 'other'` (an older app). A decision file records it.

Out: a page-side folder picker before send (the app's own folder question does this, and also for a chat whose folder
went missing); the web e2e of the desktop card (covered by unit tests of the place).

## Steps

1. `web/src/lib/popoverFit.ts` + Composer and Messages lists; unit test.
2. `desktop/src/common/run-card-place.ts` `anchoredRect`, app-window uses it for the pill's sheet; preload/bridge `at`;
   AutoModePill sends its box; unit tests.
3. `web/src/lib/localEngine.ts` `localEngineNew`, NewChatComposer; desktop `TerminalHost.chatFolderAsk`; unit tests.
4. Session filter in `desktop/src/common/claude-sessions.ts` and ClaudeSessionsHome; unit tests; decision file.
5. Web e2e at a short viewport: the AI list inside the viewport.
6. `changes/local-claude-ui-fixes.md`.

## Decisions

- `docs/decisions/20261208-claude-sessions-terminal-only.md`: the session lists show only sessions started in the CLI
  in a terminal (extends [20261208-claude-session-home](../../decisions/20261208-claude-session-home.md); the plan
  20261207-0954-continue-claude-session.md labelled them instead).

## Risks

- The mode sheet may now sit anywhere inside the column, not only in the band above the composer. It stays the top view,
  whole inside the column, and its question's moment starts when it is placed (as for the folder panel, which already
  goes under the page's chip box).
- The folder question during a Local Claude Code start waits inside the run call (4 minutes on the server; the dev
  token lives 15).
- No migration. Five languages: no new strings.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`; unit tests
`tests/unit/e-run-card-place.test.ts`, `tests/unit/e-desktop-dev-agent.test.ts`, `tests/unit/claude-session.test.ts`,
the new web tests; the web e2e touched (the machine is loaded: not the full suite).

## Result

Built as planned. (1) `web/src/lib/popoverFit.ts` places the composer's AI list and the retry list; MenuButton (the
Local Claude Code mode pill) already fitted itself. (2) The pill sends `autoMode({ at })`; the app places the sheet with
`anchoredRect`. (3) `localEngineNew` in NewChatComposer; the app asks for the folder first (`chatFolderAsk`); the server
gate needed no change (unit test added). (4) The desktop lists and Home drop sessions that are not the CLI's. Both
problems 1 and 2 were there before #1264. PR: see the branch's pull request.
