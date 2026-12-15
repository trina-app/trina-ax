# A chat with no folder runs in the home folder: no folder question, and the AI may look in any folder

- Date: 2026-12-15
- Status: accepted
- Supersedes: [20261206-chat-folder-first](20261206-chat-folder-first.md); for listing walks, the "a walk that starts
  at the home folder … asks as before" line of [20261210-free-reads-like-claude-code](20261210-free-reads-like-claude-code.md)
- Branch: feat/chat-any-folder (the owner Dion, 2026-12-15; plan
  [20261215-1037-chat-any-folder](../AGENTS/plan/20261215-1037-chat-any-folder.md))

- **Ask (the owner, picked from options):** "그냥 모든 폴더 볼 수 있게".
- **Rule, where a run starts:** in the chat's linked folder on this computer; with none, or one that is gone (moved,
  deleted, a drive unplugged), in the home folder. No card comes first: the folder question ("Which folder should this
  chat work in?"), its suggested folders (`main/folder-suggest.ts`), "Choose another folder" and "New folder" are gone.
  Nothing is linked by a run: a folder is linked only from the chat's folder button (the folder panel's Choose, Change,
  Unlink), and a linked folder stays the start folder. A gone folder: the panel keeps saying the link is gone; runs
  start in the home folder until it is linked again.
- **Rule, finding files:** a walk that only lists names (`find`, `ls -R`, `du`, `rg --files`) runs with no card from the
  home folder too, and from a folder that holds a secret place (it opens no file). A walk that starts in a secret place,
  above the home folder or outside it still asks. A walk that reads what it finds (`grep -r`, `rg`) keeps the secret scan
  of 20261210-free-reads-like-claude-code (it never runs with no click from the home folder itself). rg lists only with
  `--files` as a real flag (not the value of `-e`/`--regexp`, not after `--`) and only listing flags beside it (globs,
  types, depth, hidden, `-u`, null, sorting): a search-mode flag (`--json`, `-l`, `-c`, `-e`, …) makes rg read again,
  so it asks (review of #1514). Windows: PowerShell's
  `-Recurse` was never a free read and stays asked.
- **Rule, what still asks:** everything else as before: writes, deletes, installs and network on the run card, Always
  allow (in the home folder: exact lines only, never a ` *` rule), Auto mode with its floors (its `no-folder` floor
  stays: in the home folder Auto mode asks), a walk of the home folder that is not a free read ("Look through your whole
  home folder", no Always), a run above the home folder (no Always). No new guard.
- **Rule, terminal_files with no folder:** copies into the home folder (a new name, never over a file, asked once per
  chat as before) and out of it (asked every time, as out of a shared chat: the whole home folder is in reach), never a
  hidden file, the apps' data (compared case-folded on Mac and Windows), a secret place or a secret's file (the free
  reads' deny list, by the path and its real path). Above the home folder: refused.
- **Rule, folder sync:** unchanged; only a linked folder syncs, and the home folder, a folder above it, the apps' data
  and a cloud app's folder are refused as a sync folder. A run in the home folder links nothing, so it never starts a sync.
- **Rule, the AI's instructions (`chat/prompt.ts`, `shared/src/terminal-tools.ts`):** terminal_run starts in the chat's
  folder or the home folder; to find a file the AI looks in the likely folders first (the ones named, Desktop,
  Documents, Downloads) and walks the whole home folder only then, pruning app data (a whole-home walk is slow and on a
  Mac brings the system's folder-access questions); "never search the home folder"
  and "the first run asks which folder" are gone.
- **Later (the same day):** with no folder linked the chat header shows a quiet "Link folder" chip, and an approval
  is said to be a card in the chat: [20261215-folder-chip-no-folder](20261215-folder-chip-no-folder.md).
- **Why:** the owner prefers Claude Code's feel with no extra card; the folder question stopped the first run of every
  new chat, and reads already ran anywhere in the home folder (20261210).
- **Left out:** reads outside the home folder; making Auto mode act in the home folder; PowerShell recursive listing.
- **Tests:** `tests/unit/e-terminal-free-reads.test.ts` (listing walks from the home folder), `tests/unit/e-run-card.test.ts`,
  `tests/unit/e-terminal-guard.test.ts`, `tests/unit/e-folder-sync-flag.test.ts`, `tests/unit/b-chat-folder-prompt.test.ts`,
  `desktop/e2e/terminal-ai.spec.ts`.
- **Version impact:** minor (a new behaviour for every desktop user; no protocol or data change).
