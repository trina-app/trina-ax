# Local Claude Code checkpoints are hidden git commits in the folder; Undo restores files and cuts the CLI back

- Date: 2026-12-08
- Status: accepted
- Supersedes: none
- Branch: feat/local-claude-checkpoints. Plan:
  [20261208-1410-local-claude-checkpoints.md](../AGENTS/plan/20261208-1410-local-claude-checkpoints.md). Step 5 of
  [20261208-dev-mode-local-claude](20261208-dev-mode-local-claude.md)

- **Ask:** after a Local Claude Code turn, show what it changed in the folder, the diff, and take it back.
- **Rule:**
  - The desktop app writes the linked folder's working tree (tracked and untracked files, by `.gitignore`) to a commit
    before the CLI starts and after it ends, with a temporary index file, under `refs/mycel/checkpoints/<chatId>/<n>`.
    It never changes the person's index, HEAD, branch or stash. Each capture has 10 seconds; a folder that is not a git
    repository, too many untracked files, or a time-out runs without checkpoints and the step says why. Nested
    repositories and worktrees are left out. The home folder and app data are refused as for the terminal.
  - The server gets the diff stat only (paths, status, line counts): never file contents. The full diff is read from
    the desktop app on demand, for the chat's own linked folder and the person signed in.
  - Undo restores the folder to the turn's "before" commit (a temporary index: `read-tree`, `checkout-index`, plus
    removal of files the turn created). It is refused when the folder changed since the chat's last checkpoint, with
    the files listed and "Undo anyway". Undoing an older turn undoes it and every later turn. Commits, branches and
    the staging area a turn changed with its own `git` commands are not restored, and ignored files are not removed.
  - The CLI's conversation is cut back to the last message before the undone turn: the next turn runs with
    `--resume <session> --resume-session-at <message> --fork-session` (a flag of CLI 2.1.339 that `--help` does not
    list; tested before use). With an older CLI or no message to cut at, the next turn starts a fresh session whose
    first message says the earlier changes were undone.
  - The last 50 checkpoints per chat are kept; a folder's refs go when it is unlinked.
- **Why:** git already stores files by content, needs no copy of the folder and leaves the person's own git state
  alone when every write goes through a temporary index; T3 Code (MIT) does the same with hidden refs, and we follow its
  recipe without its code or names.
- **Left out:** deleting refs when a chat is deleted (the app is not told; the 50 cap bounds them), restoring git
  history a turn changed, checkpoints for folders that are not git repositories.
- **Version impact:** minor (a feature of an engine that is off by default).
