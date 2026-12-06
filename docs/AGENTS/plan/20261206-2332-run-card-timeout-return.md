# Run card: one deadline per request, "no answer" never reads "app closed", folder names

- Date (UTC): 2026-12-06 23:32
- Branch: `fix/run-card-timeout-return`
- Status: done
- Where: desktop (run card questions, folder question, folder picker), server (terminal step words, call relay),
  shared (Chat.titleNamed). Why: the re-check of PR #1184 on Windows and Linux.
- Version impact: patch. Bug fixes of features not released yet; `Chat.titleNamed` is a new optional field that older
  apps ignore (the Chrome extension builds from the shared API, so it goes 0.12.15 -> 0.12.16, patch).

## Goal

A run card nobody answers ends as "답이 없어서 실행하지 않았어요" about 3 minutes after the request, also when the person
left the chat and came back; the step never says "앱이 닫혀서 멈췄어요" while the app is running. "New folder" never
names a folder after the opening words of the prompt.

## Scope

In:

1. Item 10 (Windows and Linux FAIL): the app's wait for an answer runs from the request's first arrival in the app, for
   every question that request puts on the card (folder, sync, run): placing the card again, hiding it or moving it
   never extends it (only the one-second click lock restarts on a move). It also ends before the call's own deadline on
   the server (the call's `deadline`, in server time, with the clock offset the window measures). The server: a call
   that timed out while the person's window is still connected is "no answer" (step words and the "답 없음" mark), never
   "app closed", and the app is told to drop the call (`browser.cancel`), so a late press cannot run it. A run the app
   answered "no answer" says "답이 없어서 실행하지 않았어요" on its step.
2. Item 7 caveat (Linux GTK picker, typed path + Return): checked in a Linux container with the real GTK dialog (see
   Result). The picker's answer is cleaned the same way wherever it comes from: a trailing slash dropped, a file taken
   as its folder, a path that is not there refused.
3. Item 8 note: "New folder" uses the project's name; in a chat with no project, the chat's title only when the person
   named it (`title_source = 'user'`, sent as `Chat.titleNamed`); otherwise "새 작업 폴더 1" / "New work folder 1".

Out: anything else in the re-check report (all PASS).

## Steps

1. Plan, then the fixes, unit tests, desktop e2e.
2. `bun run typecheck`, `bun run check:prepush`, unit tests of the touched areas, desktop e2e with one worker.

## Decisions

None new. Follows docs/decisions/20261206-terminal-pane-removed.md and 20261201-terminal-always-allow.md.

## Risks

- A request whose sync took most of the 3 minutes leaves less time for its run question (the server's wait is the same
  for the whole request; before, the run question could outlive it and end as "app closed").
- The server's cancel on timeout also reaches the in-app browser; it already ignores a call it does not know.

## Tests

- Unit: `tests/unit/e-run-card.test.ts` (folder names, picked path cleaning), `tests/unit/e-run-card-deadline.test.ts`
  (the request's deadline across re-placing, the server deadline, a resent call),
  `tests/unit/b-terminal-shared.test.ts` (step words for a server timeout with the window alive, and the app's
  "no answer").
- Desktop e2e: the whole suite, one worker.

## Result

1. Item 10: the app's own wait never restarted on a move (it was set once per question), but each question of a
   request had its own 3 minutes and started after the sync, so a request could outlive the server's 4-minute wait; and
   an answer the app sent could be lost on the way (the step then said "app closed"). Now one wait per request from its
   first arrival, capped by the server's deadline less 20 s; and the server reads its own timeout with the window still
   connected as "no answer", cancels the call in the app, and the step says "답이 없어서 실행하지 않았어요".
2. Item 7 is real, not xdotool. Tried with Electron 44.11.6 and the in-process GTK3 chooser in a Linux container:
   typing a folder path in the location bar and pressing Return closes the dialog with `canceled: true` and no path
   (with or without a trailing slash, with or without a window manager); plain GTK3 with the same keys accepts, so the
   loss is in Chromium's handling of that response and cannot be fixed in the app short of replacing the dialog.
   Clicking Open works. With Open, GTK can return a file, a path that is not there, or (typed with a trailing slash)
   the folder's first subfolder; the app now takes a file's folder, makes a new typed folder under an existing one, and
   refuses anything else. The first-subfolder case cannot be told apart from a real pick.
3. Item 8: "New folder" uses the project's name, or a solo chat's title only when the person named it.
