# Picking a folder that overlaps another chat's linked folder says which folder and what to do

- Date (UTC): 2026-12-21 01:58
- Branch: `fix/desktop-folder-pick`
- Status: done
- Where: desktop (main/terminal.ts, ui/terminal.ts, common/i18n.ts). Why: the folder link lives in the desktop app
  (docs/REPOSITORY-RULES.md)
- Version impact: patch — a fix to the wording and a way out when a picked folder is refused; nothing new to learn

## Goal

A person picked the Desktop folder for a new chat in the system picker and "nothing happened". Their computer already
had a folder inside Desktop (Desktop/Trina) linked to another chat. One folder never has two folder syncs, so a folder
that is another chat's folder, is inside it or holds it is refused (docs/decisions/20261202-folder-sync.md; the folder
sync of a chat with no project, 20261205-folder-sync-solo.md). The refusal only showed a generic muted line ("This
folder overlaps a folder linked to another project …"), in 0.53 on the same folder question again, so it read as no
answer at all: it did not say which folder is in the way, nor how to get past it.

After this change the folder panel says which folder is in the way, in plain words, and how to go on: choose another
folder, or open the chat that uses that folder and unlink it there (a quiet "Open the chat" link when the other folder
belongs to a chat with no project).

## Scope

In:
- `TerminalHost` keeps the folder that blocked the last pick (and the chat it belongs to when that is a chat with no
  project); the folder panel's sync line names it (`sync.offOverlap` with `{folder}`), in all six languages.
- A folder linked before the check (an older app) that overlaps says the same.
- A quiet "Open the chat" link next to Choose folder when the other folder belongs to a chat (not a project).
- Same on Mac, Windows and Linux (the check and the words do not depend on the system).

Out:
- Linking an overlapping folder anyway (two syncs on one folder stay refused, by design).
- The 0.53 folder question card: removed on dev by #1514 (a chat with no folder runs in the home folder).

## Steps

1. Keep `{ key, folder, chat? }` for the refused pick; `syncView()` returns `overlap` (short path) and `overlapChat`.
2. `TermSyncView` gets `overlap?` and `overlapChat?`; the panel's line uses `sync.offOverlap` with `{folder}` and shows
   "Open the chat" when `overlapChat` is set.
3. Unit test in `tests/unit/e-folder-sync-edges.test.ts` ("what can be linked"): the Desktop case (a folder holding
   another chat's folder) is refused, the view names the folder and the chat; the words carry `{folder}` in every language.
4. `changes/desktop-folder-pick.md`.

## Decisions

None (the overlap rule stays; this only says it better).

## Risks

- i18n: one changed sentence in six languages; `bun run check:i18n`.
- No migration, no server change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/e-folder-sync-edges.test.ts`, the desktop e2e that
covers the folder panel (`folder-new-link.spec.ts`) and a new one for this case (`folder-overlap.spec.ts`).

## Result

Built as planned. The cause was found from the reporting computer's own link list: Desktop/Trina was linked to another
chat with no project, so Desktop was refused as overlapping, and the refusal named nothing. Also changed: the sync
line's Choose folder button is not shown for a refused first pick (the panel's own Link button just above opens the
same picker). New desktop e2e `desktop/e2e/folder-overlap.spec.ts` walks the case in the real app (temporary HOME).
