# Escape on the run card is not lost when the card moves

- Date (UTC): 2026-12-07 03:11
- Branch: `fix/flaky-escape-queued-card`
- Status: done
- Where: desktop (main/terminal.ts, main/app-window.ts, main/main.ts, preload/ui.ts, ui/terminal.ts). Why: the run card
  lives in the desktop app (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a bug fix in the run card with no new feature

## Goal

The desktop e2e test `terminal-ai.spec.ts` "queued questions; Escape is Don't run" fails now and then on the macOS
runner (dev runs of d266b3bbc2 and ef841392c7, once on the 0.42.0 main PR). Both times the first Escape was not taken
and the call waited 60 s for an answer.

Cause: when a second question queues behind the one on the card, the card gets a line ("1 more question") and grows.
The window places it again, and every move restarts the one-second moment (docs/decisions/20261206-terminal-pane-removed.md):
the buttons go off and a press is not taken for a second. Escape went through the same check, so an Escape on a question
the person had been looking at for many seconds was dropped without a sign when the card had just grown. The test waits
1.1 s after it sees the new line, but the restart comes after that line is drawn (the card's size goes to the main
process, which places the card and sends the moment back); on a slow runner it came more than 0.1 s later.

## Scope

In: Escape (Don't run, the safe answer) is taken once the same question has been on the screen for a second since it
came up, however often the card moved since. A new question, a card that was hidden (another page than a chat) and a
window that is shown or restored again, or a reloaded card page still start the second again. The pointer's
buttons keep the restart on every move (review B2). The e2e test needs no new waits.
Out: changing how the card moves or how long a button is off.

## Steps

1. main/terminal.ts: the head question keeps `seenAt` (the first placement since it came up or was hidden) next to
   `shownAt`; `markShown(id, { fresh })` sets it; `dismiss(id, shown)` answers no when the head matches and `seenAt` is
   a second old.
2. app-window.ts: a window shown or restored and a reloaded card page mark the question fresh (a focus cannot come from a key).
3. main.ts + preload: `ui:term-escape`. ui/terminal.ts: Escape sends it (not gated by the buttons' lock).
4. Unit test in tests/unit/e-terminal-tabs.test.ts; run the e2e spec 30 times with one worker.

## Decisions

None. Escape was already "Don't run" (docs/decisions/20261206-terminal-pane-removed.md).

## Risks

Escape only ever answers no, so taking it during a move's restart cannot run anything. A new question still needs a
second on the screen before Escape counts (a key meant for the question before cannot dismiss it).

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/e-terminal*.test.ts, desktop e2e terminal-ai.spec.ts × 30.

## Result

Built as planned: `TerminalHost.dismiss` with `seenAt` over `ui:term-escape`. A window focus does not reset `seenAt`,
because a focus cannot come from a key. Shown, restored and a reloaded card page do reset it. With a 300 ms delay
added to the card's re-layout, the old code failed the spec at the first Escape (408, as on CI) and the fix passed.
The spec passed 30 times in a row with one worker. PR: https://github.com/trina-app/trina-ax/pull/1202
