# Local Claude Code: per-turn checkpoints, the Changes card, its diff and Undo

- Date (UTC): 2026-12-08 14:10
- Branch: `feat/local-claude-checkpoints`
- Status: done
- Where: `desktop/` (capture, diff, restore in the linked folder), `server/` (the Changes step, Undone, the CLI's
  cut-back), `shared/` (wire types), `web/` (the card, the diff view, Undo). Why: step 5 of
  [20261208-0603-dev-mode-local-claude.md](20261208-0603-dev-mode-local-claude.md); a developer must see what a turn
  changed and take it back (see docs/REPOSITORY-RULES.md)
- Version impact: minor, because it adds a feature to the Local Claude Code engine (off by default)

## Goal

After a Local Claude Code turn the chat shows "Changes · N files +X −Y" with the files, **View diff** (read from the
desktop app, never from the server) and **Undo** (the folder goes back to how it was before the turn, and the CLI's
conversation is cut back so the next turn does not believe the change is still there).

## Scope

In:
- Desktop, in the linked folder: before the CLI starts and after it ends, the working tree (tracked and untracked, by
  `.gitignore`) is written to a commit under `refs/mycel/checkpoints/<chatId>/<n>` with a temporary `GIT_INDEX_FILE`
  (`add -A`, `write-tree`, `commit-tree`, `update-ref`). The person's index, HEAD, branch and stash are never touched.
  10 s time box; too many untracked files, a folder that is not a git repository, nested repositories (left out), the
  home folder or app data (refused as the terminal refuses them).
- The diff stat between the two (M/A/D/R, +N −N) goes to the server (`POST /api/dev-agent/turns/:turnId/changes`, the
  owner's running or just-ended turn), which keeps only paths and counts as a "Changes" step.
- View diff through the page↔desktop bridge (`DesktopBridge.checkpoints`), only for the chat's own linked folder and
  the person signed in; unified, per file, collapsible, cut with "Show more".
- Undo: restore-safety check (files changed since the last checkpoint → list them, "Undo anyway"), restore with a
  temporary index (`read-tree`, `checkout-index`) plus removal of files the turn created; undoing an older turn undoes
  every later one. The server marks those Changes steps Undone and cuts the CLI session back
  (`--resume <id> --resume-session-at <last message before the turn> --fork-session`, checked on CLI 2.1.339; an older
  CLI or no point to cut at: a fresh session with a note in the first message).
- Cleanup: keep the last 50 checkpoints per chat; delete the folder's checkpoint refs when it is unlinked.
- i18n in all six locales, dark and light, phone width.

Out:
- Restoring commits, branches or the staging area a turn changed with its own `git` commands (Undo restores files).
- Ignored files a turn created (not captured, so not removed).
- Deleting refs when a chat is deleted (the desktop app is not told; pruning keeps them bounded).

## Steps

1. Plan and decision `docs/decisions/20261208-local-claude-checkpoints.md`.
2. `desktop/src/common/checkpoints.ts` (git recipe, no Electron), `desktop/src/main/dev-checkpoints.ts` (the run's
   hooks and the bridge), a few lines in `main/dev-agent.ts`, `main/main.ts`, `preload/app.ts`, `main/terminal.ts`.
3. `shared/src/api/dev-checkpoints.ts` (wire), `Step.changes`, `DevAgentRunArgs.rewind`.
4. `server/src/chat/dev-checkpoints.ts`, `server/src/routes/dev-checkpoints.ts`, a few lines in `chat/turn.ts`.
5. `web/src/components/chat/DevChanges.tsx` (card, diff view, Undo), i18n, `changes/local-claude-checkpoints.md`.
6. Tests: desktop unit on a temp repo, server route tests, desktop fake-`claude` test, web e2e, screenshots.

## Decisions

New: `docs/decisions/20261208-local-claude-checkpoints.md`. Follows
[20261208-dev-mode-local-claude.md](../../decisions/20261208-dev-mode-local-claude.md). The recipe follows T3 Code (MIT)
as a reference; no code, names or ref names are copied.

## Risks

- Data loss on Undo: refused when files changed since the last checkpoint unless the person says "Undo anyway";
  nested repositories and ignored files are never touched; only paths git reports between two of our commits.
- Big folders: 10 s time box and an untracked-file cap; skipped with a reason in the step.
- The cut-back flag is not in `claude --help`; tested on 2.1.339, gated by version, fresh session otherwise.
- No migration (Step JSON and a `chat_card_approvals` row). Highest on `dev`: `708`.

## Tests

- `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`.
- Desktop unit (temp repo): index/HEAD/stash untouched, untracked and ignored, binary, non-repo, diff stat, restore
  (created and deleted files), restore-safety refusal, pruning, timeout. Desktop fake `claude` that edits a file.
- Server: the changes route and its auth (owner, running or just-ended), Undone and the cut-back.
- Web e2e on the local-claude mock: the card, View diff, Undo. Screenshots (dark).

## Result

Built as planned, in new files (`desktop/src/common/checkpoints.ts`, `desktop/src/main/dev-checkpoints.ts`,
`shared/src/api/dev-checkpoints.ts`, `server/src/chat/dev-checkpoints.ts`, `server/src/routes/dev-checkpoints.ts`,
`web/src/components/chat/DevChanges.tsx`) with a few lines in the runner, `main.ts`, `preload/app.ts`, `terminal.ts`
(the `unlinked` hook), `turn.ts` and `Messages.tsx`. Differences and details:

- The summary is its own POST (`/api/dev-agent/turns/:turnId/changes`), sent after the "after" capture and before the
  run's end; a turn that just ended (Stop) still takes it for 5 minutes (409 while its answer is being written).
- Capture copies the person's index file into a temporary one (stat cache only) and stages `.` of the linked folder;
  undo writes files back with `read-tree` + `checkout-index -f` on a temporary index and removes files the checkpoint
  lacks, so the person's index is never written (not `git restore --staged`). After an Undo the restored folder is
  captured again, so a second Undo compares with it.
- Cut-back: CLI 2.1.339 has a hidden `--resume-session-at <message>` (needs `--resume`); with `--fork-session` it was
  checked by hand on 2.1.339 (a two-turn session cut back to the first answer remembered only the first turn). The
  server keeps each turn's session, the session it resumed and its last assistant message (`chat_card_approvals` kind
  `devagent_cli`) and, after an Undo, a mark (`devagent_rewind`) the next turn turns into `DevAgentRunArgs.rewind`.
  No message to cut at, or a CLI older than 2.1.339: a fresh session with a note before the message.
- Diff highlighting reuses highlight.js (already loaded lazily for code blocks), line by line.
- Step.changes' schema lives in `entities.ts` (the Chrome extension bundles it), so the extension's version is bumped
  (0.13.8) with no change to what it does.
- Not done: deleting refs when a chat is deleted (the app is not told; the 50 cap bounds them).

Review fixes (2026-12-08):
- Undo touches only the undone turns' own paths, refuses on edits outside them (between turns, since the last, another
  chat), never removes a file that was on disk before its turn (the kept list per checkpoint) or is ignored, never a
  folder; "Undo anyway" asks again on the desktop app's own dialog.
- git hardening from #1269 (common/git-safe.ts): absolute git, no GIT_*, hooks/fsmonitor/filters/external diff off.
  The temporary index starts empty (a copy of the person's index trusted its stat cache for a same-size edit).
- Size caps (20 MB per untracked file, 200 MB in all), add's exit 1 is a skip, leftovers of a killed capture go,
  captures serialized per folder, one run or Undo per folder, refs namespaced by folder.
- The cut-back flag is checked with the CLI first; the mark is used up only by a turn that went through (a failed one
  turns it into a fresh session with the note); a stopped turn records its last message.
- Re-review: Undo plans first then applies (removals before write-backs: case-only renames), exact-case names, literal
  pathspecs; busy and the lock per repository (folders inside one another); tracked ignored files captured (the
  temporary index starts from HEAD); big files a turn changed listed as not undone; "Undo anyway" names what it deletes.
- Final re-check: a tracked file renamed by case and edited comes back under its old name; a retry after a partial
  Undo converges (paths already as before are done); submodules a turn moved or edited inside are listed as not undone.
