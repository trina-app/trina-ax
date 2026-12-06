# Folder sync: a conflict with a team-side edit holds the run and shows on the pane

- Date (UTC): 2026-12-06 08:05
- Branch: `fix/folder-sync-team-edit-combine`
- Status: done
- Where: server/src/sync, desktop/src/main/sync, desktop/src/main/terminal.ts, desktop/src/common. Why: Linux app QA
  of 0.40.0 on qa.trina.app (item 6 FAIL, LOW 1, LOW 2)
- Version impact: patch: fixes of the folder sync and the AI tab; an optional field in the changes list

## Goal

Item 6: a file changed on this computer and on the team (Files on the web, the API) when the AI starts a turn. The
turn-start sync makes the text conflict; the run's own sync a moment later sends nothing new, so its report had no
waiting files: the run was typed and the pane said "Synced just now" while the file waited for the combine. The
desktop learnt about a waiting combine only from the send that made it.

LOW 1: the AI tab of bash shows `builtin set +H` before every command. LOW 2: the received-code line joins paths so
they misread ("Chat attachments/clip.mov, hero.mov").

## Scope

In:
1. Server: the changes list (`GET /api/sync/:id/changes`) names the paths whose text conflict still waits in this chat
   (`waiting`, after the team-side commit closed what was combined or edited): the rows the AI's prompt counts.
2. Desktop engine: the waiting paths are kept in the folder's state (from every receive; a send-only sync keeps them),
   so every sync reports `combine` while one waits: the run is held ("combine first") and the pane shows the waiting
   line, never "Synced just now". With an older server: as before.
3. The pane's line before the first sync after an app start reads the kept state too.
4. History expansion off inside the AI tab's seal script (zsh and bash), so nothing is typed for it; typed only when
   the seal did not run (other shells, tests).
5. The received-code line names each file in quotes, as a locale list, "N more" past five, in all six languages.

Out: holding a run for conflicts of another chat (this chat's AI cannot combine them).

## Steps

1. Unit test, one computer plus a team-side edit (fails before the fix); then the server field and the engine.
2. Seal script and the typed line; the file list helper and strings.
3. typecheck, check:prepush, sync and terminal tests on Bun 1.3.12.

## Decisions

None new; docs/decisions/20261202-folder-sync.md "Moments" gets one sentence (every waiting combine of the chat holds
the run, not only one this sync made).

## Risks

No migration. The new field is optional (an older app ignores it; a newer app with an older server keeps the old way).

## Tests

`tests/unit/e-folder-sync-team-edit.test.ts` (new), the sync and terminal unit tests, typecheck, check:prepush.

## Result

Built as planned. Root cause of item 6: `r.combine` came only from the `conflicts` of the send that made the conflict;
the turn-start sync made it, and the run's own sync sent nothing new, so it reported "synced" and the run was typed.
The record on the server (`sync_pending`) was right all along (the AI's prompt read it). LOW 1: both zsh and bash echo
the typed setup line in a pty (checked in a test before the fix); now nothing is typed in a sealed tab. Strings: ja and
zh use the ICU plural form for "N more" (check:i18n).
