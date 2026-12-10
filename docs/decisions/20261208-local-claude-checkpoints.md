# Local Claude Code checkpoints are hidden git commits in the folder; Undo restores files and cuts the CLI back

- Date: 2026-12-08
- Status: superseded by [20261209-remove-local-claude-code](20261209-remove-local-claude-code.md)
- Supersedes: none
- Branch: feat/local-claude-checkpoints. Plan:
  [20261208-1410-local-claude-checkpoints.md](../AGENTS/plan/20261208-1410-local-claude-checkpoints.md). Step 5 of
  [20261208-dev-mode-local-claude](20261208-dev-mode-local-claude.md)

- **Ask:** after a Local Claude Code turn, show what it changed in the folder, the diff, and take it back.
- **Rule:**
  - The desktop app writes the linked folder's working tree (tracked and untracked files, by `.gitignore`) to a commit
    before the CLI starts and after it ends, with a temporary index file started from HEAD's tree (no stat data, so every file is read; tracked files an
    ignore rule names are captured too), under
    `refs/mycel/checkpoints/<folder hash>/<chatId>/<n>`; it never changes the person's index, HEAD, branch or stash.
    Each capture has 10 seconds; more than 20,000 untracked files or 200 MB of them, a file git cannot read, a time-out
    or a folder that is not a git repository runs without checkpoints and the step says why. Untracked files over 20 MB,
    nested repositories and worktrees are left out. With each checkpoint the app keeps the list of paths it left out
    (ignored, nested, too big). The home folder and app data are refused as for the terminal.
  - git runs as the folder panel's Git summary runs it (#1269): its absolute path from PATH's absolute entries outside
    the folder, no GIT_* variables, no system config, and command-line config that turns off hooks, fsmonitor, the
    untracked cache, external diffs, transports, credential helpers and submodules. Every filter driver the config names
    is emptied for the call (`filter.<name>.clean=` …): no clean or smudge program (LFS included) runs, and files are
    taken as they are on disk; a driver name that cannot be given on the command line: no checkpoint.
  - The server gets the diff stat only (paths, status, line counts): never file contents. The full diff is read from
    the desktop app on demand, for the chat's own linked folder and the person signed in.
  - Undo of a turn undoes it and every later turn of the chat. It touches only the paths those turns changed
    themselves (each turn's own before → after) and puts them back as they were before the first of them. If one of
    those paths changed outside the turns (between two of them, by the person or another chat, or since the last one),
    it is refused with the files listed; "Undo anyway" overwrites only those paths, after the desktop app's own dialog.
    A file is removed only when one of the turns added it, it was not on disk before that turn (not in its kept list)
    and it is not ignored once the rest is back; a folder is never removed (one in the way: refused). Commits,
    branches and the staging area a turn changed with its own `git` commands are not restored.
  - Files the person changes in the folder while a turn runs count as that turn's: its "after" checkpoint holds them,
    so its Undo puts them back too (the confirm says so).
  - Undo plans everything (conflicts, what to remove, ignore checks) before it changes a file, then removes first and
    writes back second (a case-only rename on a case-insensitive disk comes back under its old name); names are
    compared exactly and paths are given to git literally. Stopped halfway, it says which files it changed and the turns
    stay not undone. Untracked files over the size cap that a turn changed are listed as not undone.
  - What Undo does not reach, and says so: untracked files over the size cap a turn changed, and submodules a turn moved
    or edited inside (their pointer, or their own status changed). A tracked file renamed only by letter case on a
    case-insensitive disk (macOS, Windows) with no other change is invisible to git there (core.ignorecase) and keeps
    its new name; renamed and edited, Undo brings back the old name and content.
  - A retry after an Undo that stopped halfway goes on: a path already as it was before the turns is done, not a
    conflict.
  - One run or Undo at a time per repository (any chat; a folder linked inside another counts), and one capture at a
    time per repository.
  - The CLI's conversation is cut back to the last message before the undone turn: the next turn runs with
    `--resume <session> --resume-session-at <message> --fork-session` (a flag of CLI 2.1.339 that `--help` does not
    list; the app checks that the CLI knows it first). The cut is used up when that turn goes through; when it fails,
    or the CLI does not know the flag, or there is no message to cut at (a stopped turn whose last message is not
    known), the next turn starts a fresh session whose first message says the earlier changes were undone.
  - The last 50 checkpoints per chat are kept; a folder's refs (and only that folder's) go when it is unlinked.
- **Why:** git already stores files by content, needs no copy of the folder and leaves the person's own git state
  alone when every write goes through a temporary index; T3 Code (MIT) does the same with hidden refs, and we follow its
  recipe without its code or names.
- **Left out:** deleting refs when a chat is deleted (the app is not told; the 50 cap bounds them), restoring git
  history a turn changed, checkpoints for folders that are not git repositories.
- **Version impact:** minor (a feature of an engine that is off by default).
