# The one-time Auto question: only before the first run card, in a chat, looking like the app

- Date (UTC): 2026-12-07 09:37
- Branch: `fix/auto-question-placement`
- Status: done
- Where: desktop/ (main/terminal.ts, main/app-window.ts, main/main.ts, ui/terminal.ts, ui/ui.css) and web/ (the
  pill's one-time call). Why: the desktop app owns the question and its card (#1200, #1172).
- Version impact: patch: a fix to a question the app already asks; no new feature.

## Goal

The owner, on launch day: "원래 이게 이렇게 애매한 위치에 뜨는거야?" and "저게 대화에서도 뜨고 하던데??". The one-time
question "자동 모드로 바꿀까요?" (PR #1200) showed on the empty chat page with no chat open, two thirds down, attached to
nothing, and inside chats at moments with no command, and its two option rows had a highlight as if their text were
selected. It must show at most once per app start, exactly before the first run card of a command, in the run card's
place above the composer of a chat on screen, and look like the app's other rows.

## Scope

In:
- Triggers. Trace every path that puts the question up and remove all but "the first run card". Known: the page's pill
  calls `terminalChat.autoMode({ first: true })` every time it mounts (app start, Home, opening or switching a chat),
  and `bridge:terminal-auto-mode` passed that `first` on. The app now refuses `first` from the page (old team servers
  still send it), and the web pill stops sending it.
- Placement. The question (and a run card queued behind it) shows only while a chat is on screen, as the run card does
  (final QA 12-07 F4); hidden, its own short wait does not run (it starts when it is first seen), and it ends with the
  run's own deadline (it carries the run's call id, so a cancelled call takes it away too).
- Look. The two rows become the choices (rows like the folder question's), the current mode with a check icon; the
  card's prose cannot be selected (a click on a row that looked like a choice selected its text: the highlight); focus
  rings on keyboard focus only.

Out: the pill's own sheet (opened by a tap on the pill) keeps working as it does.

## Steps

1. Desktop main: refuse `first` from the page; the one-time question only from aiRun, tied to the run's call.
2. app-window placeCard: the one-time question hides away from a chat like a run card; its wait starts when seen.
3. ui/terminal.ts + ui.css: choice rows, no stray selection, design tokens.
4. web AutoModePill: drop the mount effect.
5. Desktop e2e: empty page, opening a chat, a chat with no commands (scroll, switch), the first command (once, before
   the card), a second command and a second chat (no question). Screenshots ko/en, dark/light, 1440/900.
6. changes/auto-question-placement.md.

## Decisions

None new; follows docs/decisions/20261206-terminal-auto-mode.md and the plan of #1200.

## Risks

An old desktop app with a new web page: the pill no longer asks; the run path still does. A new desktop app with an old
page: the page's `first` call is refused, so the page gets null (no mode chosen), as when the question was asked before.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit for the terminal auto mode, desktop e2e (one worker).

## Result

Built as planned. Triggers found and what became of them:
- The web pill's mount effect `sheet({ first: true })` (web AutoModePill): ran on every composer mount (app start,
  Home, the empty page, opening or switching a chat, a re-render after `/api/me` refreshed). Removed.
- The bridge `bridge:terminal-auto-mode` passing the page's `first` on (desktop main.ts): now any `first` from the
  page gets null and no sheet, so old team servers that still send it do nothing.
- app-window placeCard let every `auto-mode` question show off a chat (the composer-less fallback place, two thirds
  down the empty page). The one-time question now follows the run card's rule (F4); only a sheet opened by a tap on
  the pill shows wherever the pill is.
- The one-time question's 30-second wait ran while it was hidden. It now starts when the card first shows it.
- The only trigger left: aiRun, in 매번 묻기, when a run needs a card and the person has not chosen (once per app
  start). The question carries the run's call id: a stopped call takes it away and the run returns `cancelled`.
- Composer box updates, focus or restore, reconnects and autoFacts loading never opened it (checked; they only place
  or re-place a question that is already there).

The highlight was the card's `::selection` colour (--accent-soft): the two mode lines were plain selectable text that
looked like choices, so a click selected them. The card's words are now `user-select: none` (the command line and paths
stay selectable) and the modes are rows to press (button rows like the folder question's), the mode now with a check
icon; the "그대로 두기 / 바꾸기" buttons went (the rows do it). The first focus is the mode now, without a ring until a key
is pressed.

Tests: desktop e2e `auto-question.spec.ts` (empty page, opening, scrolling and switching chats, the page asking, focus,
the first command once before its card above the composer, a second command and a second chat, a command while no chat
is on screen); unit tests for the hidden wait, the cancel and the bridge.
