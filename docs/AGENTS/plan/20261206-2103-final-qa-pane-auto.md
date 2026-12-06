# Fixes from the final QA of the terminal-pane removal and Auto mode

- Date (UTC): 2026-12-06 21:03
- Branch: `fix/final-qa-pane-auto`
- Status: done
- Where: desktop (run card, folder panel, rules), server (terminal_run step), shared (step words, Step type), web
  (step output, Auto mode pill). Why: the bugs the final QA of dev bb1b04b65c found on Windows, Mac and Linux.
- Version impact: patch. Bug fixes of features not released yet; `Step.runCall` and `DesktopFolderChip.auto` are new
  optional fields that older apps and pages ignore.

## Goal

The run's step shows its output again, a discard redirect never takes Always away, a chat keeps the folder it was given
and its panel has Change and Unlink at once, the card says "shared chat" only when others see it, the composer's pill
says this computer's real Auto mode, and the run card behaves when the person leaves the chat.

## Scope

In:

1. Step output (Windows FAIL-1, Linux F3): the sync counts' own " · " made the step's command "0개 올림 · Get-Date", so
   the output lookup found no run. The server writes the counts and the AI's words without " · "; a label from before
   is read right (`localizeStep`); the step keeps the relay's call id (`Step.runCall`), which the web app uses for the
   output, and the line lookup compares lines the way the step shows them.
2. `git log 2>$null` set the received-code flag (Windows FAIL-2): Auto mode's strict reading (`movesCodeStrict`) takes
   every discard redirect off first (`2>$null`, `>$null`, `*>$null`, `| Out-Null`, `2>/dev/null`, `>/dev/null`,
   `&>/dev/null`, `2>&1`), and `||` is not a pipe. Tests for both shells.
3. A chat with no title yet linked a folder but its panel had no Change / Unlink (Mac): the panel takes "a chat to link
   to" from the project being known, not from its name being non-empty.
4. A chat forgot its folder (Windows N3): the folder picked was another project's linked folder, which is never linked
   twice, and the run used it once without a word. Such folders are no longer offered as choices, and a pick of one says
   so on the card and asks again.
5. A project chat only its asker sees was called "shared chat" on the card (Windows N4): the call names a shared chat
   only when someone else sees it.
6. The pill said 자동 while this computer was 매번 묻기 (Windows N1): in the desktop app the pill shows the app's own
   mode (the chip carries it). The one-time card's 그대로 두기 never sets the person's value on (checked: it saves
   매번 묻기 or nothing). A message sent while the sheet's choice is being saved waits for it.
7. Linux F1 (Choose another folder / Change did not link): not reproduced with the picker stubbed; covered by e2e.
8. Linux F2: "New folder" names the folder from the chat's or project's title, cleaned, about 30 characters, no "…";
   with none, "새 작업 폴더 1", "… 2".
9. Linux F4/F5a: the run card waits hidden while the page shows no chat and comes back with one; it is placed again
   when the composer's box moves to another place (a move restarts the question's moment, as before).
10. Linux F5b: a run nobody answered in time (or declined) says so beside its step ("답 없음" / "거절됨").

Out: N2 (an old folder's flag asking in a changed-to folder), N5, N6.

## Steps

1. Plan, then the fixes per item, unit tests, desktop e2e.
2. `bun run typecheck`, `bun run check:prepush`, unit tests of the touched areas, desktop e2e with one worker.

## Decisions

None new. Follows docs/decisions/20261206-terminal-pane-removed.md, 20261206-terminal-discard-redirects.md and
20261206-terminal-auto-mode.md.

## Risks

- The card hides off a chat page: a question for another chat still shows on any chat (with its "asked in another chat"
  line); the Auto mode sheet shows anywhere.
- The card moves with the composer when it moves far: its moment restarts, so a press cannot land by accident.

## Tests

- Unit: `tests/unit/e-terminal-auto.test.ts` (discards), `tests/unit/step-labels-shell.test.ts`,
  `tests/unit/b-terminal-shared.test.ts` (sync label, runCall), `tests/unit/e-run-card.test.ts` (folder names).
- Desktop e2e: `terminal.spec.ts` (untitled chat panel), `terminal-ai.spec.ts` (overlap re-ask, card hidden off a chat).

## Result

All items above fixed except item 7, which did not reproduce with the system picker stubbed (e2e covers both pickers).
