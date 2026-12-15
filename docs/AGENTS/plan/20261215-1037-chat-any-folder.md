# A chat with no folder runs in the home folder, with no folder question

- Date (UTC): 2026-12-15
- Branch: `feat/chat-any-folder`
- Status: done
- Where: desktop app (`desktop/src/main/terminal.ts`, `desktop/src/ui/terminal.ts`, `desktop/src/common/terminal-rules.ts`),
  server prompt (`server/src/chat/prompt.ts`). Why: the owner's decision of 2026-12-15 (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new behaviour for every desktop user; no protocol or data change)

## Goal

The owner (2026-12-15, picked from options): "그냥 모든 폴더 볼 수 있게". A chat with no folder linked on this computer no
longer asks "Which folder should Trina work in?" before its first run or file copy. The run starts in the home folder,
and the AI may find and read files in any folder of the home folder, as Claude Code does.

## Scope

In:
- `runFolder`: the linked folder when there is one, else the home folder; the folder question, its card, its IPC, the
  folder suggestions (`main/folder-suggest.ts`) and "New folder" go away.
- A linked folder that is gone: runs start in the home folder; the folder panel keeps showing that the link is gone.
- Listing walks (`find`, `ls -R`, `du`, `rg --files`) that start at the home folder run with no click (names only);
  content walks (`grep -r`, `rg`) keep their secret scan.
- `terminal_files` in a chat with no folder: copies into / out of the home folder; never a secret place or a secret's
  file out of it (the free reads' deny list).
- The AI's instructions (`chat/prompt.ts`, `shared/src/terminal-tools.ts`): no "never search the home folder", no
  "the first run asks which folder".
- Decision file superseding `docs/decisions/20261206-chat-folder-first.md`; `changes/chat-any-folder.md`.

Out: linking from the folder button/panel (unchanged); the run card, Always allow and Auto mode (unchanged; no new
guard); folder sync (only a linked folder syncs; the home folder is never linked).

## Steps

1. runFolder and the folder question's code, UI, IPC, i18n, folder-suggest.ts.
2. terminal_files in the home folder.
3. Listing walks from the home folder in terminal-rules.ts.
4. prompt.ts and terminal-tools.ts text.
5. Tests: e-run-card, e-terminal-guard, e-folder-sync-flag, e-terminal-free-reads, the desktop e2e specs that used the
   folder question.

## Decisions

`docs/decisions/20261215-chat-any-folder.md` (supersedes `20261206-chat-folder-first.md`).

## Risks

Security: no new read reaches a secret place; a home-folder walk lists names only. Writes still ask. Mac, Windows and
Linux take the same path (the home folder by `os.homedir()`).

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, the desktop unit tests above,
the cheap desktop e2e spec `terminal-ai.spec.ts` if it runs here.

## Result

Built as planned in PR #1514. Also: `autoCheck` uses only a folder that is there (a gone folder's stale path was used),
and the unused `pickFolder` host option went with the folder question. Left out, as decided: Auto mode keeps its
`no-folder` floor in the home folder; PowerShell `-Recurse` stays asked on Windows.
