# Desktop terminal pane: two wording fixes from the Windows app QA

- Date (UTC): 2026-12-06 07:41
- Branch: `fix/desktop-pane-wording-1206`
- Status: done
- Where: desktop/ (the terminal pane's bar and the folder picker). Why: both lines are the desktop app's own words
- Version impact: patch (wording on the desktop app's terminal pane; no protocol, rule or data change)

## Goal

The Windows app QA of 0.40.0 (2026-12-06) found two wrong lines on the terminal pane:

1. A Run question after the team changed code in the folder says "'Always allow' can't be used this time" under every
   command, also for commands that never get an Always allow (on Windows today: every command). It reads as if Always
   allow exists at other times.
2. In a chat with no project, the folder picker's title says "Choose the folder to link to the project '…' on this
   computer" with an empty project name.

## Scope

In:
- main/terminal.ts records, on a received-code question, what the run would have been without the received code: it
  ran with no click (`allow`), it was asked with an Always allow (`offer`), or it was asked with no Always anyway
  (`ask`). Computed from the same `decide` result the bar uses; the rules files are not changed (PR #1141 changes when
  Windows offers Always).
- ui/terminal.ts: `offer` keeps today's line ("asked once … 'Always allow' can't be used this time"); `allow` says only
  "That code may run, so this run is asked once."; `ask` shows no extra line, the received-code line ("The team changed
  … since your last run.") says why. The same for the GitHub-mode wording.
- main/main.ts: the folder picker uses a new `term.pickChatFolder` ("… link to this chat …") for a chat with no project
  (or no name), in all 6 languages.

Out (need a product decision or are not wording): the short-lived combine-wait line (N3), one tab per AI run filling
the tab strip (N5), the tight chat area at the minimum window size (N6), Windows' own picker labels and folder names
made in the account's earlier language (N7), routing an API-made chat to another computer (N8), stacked pickers on
repeated clicks (N9). The "Electron" toast name (N4) came from a test copy: the installed app sets its AppUserModelID
to the installer's appId (common/app-id.ts), so nothing changes.

## Steps

1. Plan (this file).
2. `pulledWas` on the Ask and the pane state; the pane picks the line by it.
3. `term.whyPulledOnce` and `term.pickChatFolder` in en, ko, id, ja, es, zh.
4. Desktop e2e (folder-sync.spec.ts): the three cases on the received-code question.
5. `changes/desktop-pane-wording-1206.md`.

## Decisions

none new.

## Risks

None for safety: the Always button and the rules are unchanged; only the sentence under the question differs.

## Tests

`bun run typecheck`, `bun run check:prepush`, the desktop unit tests, desktop e2e `folder-sync.spec.ts`,
`terminal.spec.ts`, `terminal-ai.spec.ts` (one worker).
