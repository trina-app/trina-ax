# The AI reads the terminal as the person sees it: a headless screen per tab

- Date (UTC): 2026-12-03 17:08
- Branch: `fix/terminal-screen-model`
- Status: in progress
- Where: desktop (`desktop/src/main`, `desktop/src/common`). Why: the desktop app turns the tab's bytes into text
  for the AI (see docs/REPOSITORY-RULES.md)
- Version impact: patch (the text the AI reads from a terminal tab is now what the person sees; no new feature)

## Goal

Found in the signed-in Windows run of 2026-12-03: the text the AI reads from a Windows tab (terminal_run's result,
terminal_read) was garbled. PSReadLine's redraws came out doubled ("git statgit status"), and ConPTY's cursor moves
joined lines ("notes.txtPS …"). The cause: `plainLines` (common/terminal-guard.ts) strips escape sequences and only
follows CR and backspace. The same happens on any OS with a line editor redraw, a progress bar or a full-screen program.
The AI should read what the person sees in the dock.

## Scope

In:
- **One screen per tab:** a headless xterm (`@xterm/headless` 6.0.0, the same xterm 6.0.0 the dock draws with) per tab
  in the main process, fed incrementally with the same bytes. Its scrollback is bounded, and it is resized with the tab.
- **Reads:** terminal_run's result, terminal_read and terminal_stop's tail take the last lines of that screen (wrapped
  rows joined into their logical line). Only the lines asked for are read.
- **Full-screen programs:** when one is open (the alternate screen: less, vim, top), the AI gets that screen as the
  person sees it, marked as a full-screen program's screen. Afterwards it gets the normal screen and scrollback, as the
  person does.
- **The guards:** the echo check reads the raw stream and the screen. The raw tail stays, for the dock's replay.
  `plainLines` / `lastLines` go away.
- **Licence:** `@xterm/headless` (MIT) joins the desktop's release notices roots.

Out: the dock's own rendering (unchanged).

## Steps

1. This plan.
2. `main/term-screen.ts`, the wiring in `main/terminal.ts`, and the package and notices.
3. Fixtures: recorded byte streams from Windows ConPTY with PSReadLine (the QA PC), zsh and bash on macOS, and bash in
   a Linux container. No personal paths or names.
4. Unit tests on the fixtures, and on wraps, CR progress bars, clear screen and the alternate screen.
5. Measure 50k lines before and after (time, memory).
6. Real checks: the Electron + ConPTY harness on the Windows QA PC through the fake server, and the dev app on this Mac.
7. Decision file, changes note, checks.

## Decisions

`docs/decisions/<date>-terminal-screen-model.md`

## Risks

Memory per tab (a screen and its scrollback) and CPU on large outputs: measured; the scrollback is bounded.

## Tests

`tests/unit/e-term-screen.test.ts`, the terminal unit tests, `bun run typecheck`, `bun run check:prepush`, the desktop
e2e terminal spec on this Mac.

## Result

(filled in at the end)
