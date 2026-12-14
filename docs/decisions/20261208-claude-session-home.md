# A Claude Code session can be continued from Home and from the folder panel, its folder taken from the session itself

- Date: 2026-12-08
- Status: superseded by [20261209-remove-claude-code-sessions](20261209-remove-claude-code-sessions.md)
- Supersedes: none
- Extends: [20261207-continue-claude-session](20261207-continue-claude-session.md)
- Branch: feat/claude-session-home (plan: [docs/AGENTS/plan/20261208-0220-claude-session-home.md](../AGENTS/plan/20261208-0220-claude-session-home.md))

- **Ask:** in QA on Dec 8 nobody found the feature: it needed a linked folder first, its icon showed only when that
  folder had a session, and the empty-chat card never showed (a chat exists only after its first message).
- **Rule, the Home list:** the desktop app lists the person's recent Claude Code sessions from any folder, read-only:
  `<uuid>.jsonl` files (never symlinks, never a symlinked project dir) in `<data>/projects/*` changed in the last 48 h,
  at most 8, newest first. File times are read first; only the head of a recent file is read, with a 1.5 s cap. Only
  metadata is shown: the title or first prompt, the time, the branch, the folder's name and its path with the home
  folder as `~`. Desktop app only, not for guests.
- **Rule, the folder:** a session's folder is its own first `cwd`: an absolute path, a folder there now, whose slug is
  the name of the project dir the file is in. Sub-agent (sidechain) files are skipped. The page names only the
  session's id; it never sends a path.
- **Rule, linking:** Continue creates the chat, then links the session's folder to it by the folder question's rules
  (the chat's project, or the chat's own folder; never the home folder or above, the app's data, or a folder that
  overlaps another project's linked folder; a project with another folder linked keeps it), then sends the reviewed
  summary. Linking before sending keeps the AI from asking the folder question.
- **Rule, the folder panel:** with a folder linked, a "Claude Code sessions" section lists up to 5 of that folder's
  sessions; a click opens the review on the page and closes the panel. None: a hint to run `claude` in the folder.
  Hidden when the terminal is not available.
- **Why:** people look for it where they start (Home) and where the folder is (the panel). Taking the folder from the
  session keeps the rule that the app builds every path itself
  ([20261202-local-app-known-paths](20261202-local-app-known-paths.md)).
- **Left out:** Codex sessions, resuming the CLI session, sessions older than 48 h on Home.
- **Tests:** `tests/unit/claude-session.test.ts` (window, limit, cwd and slug checks, symlinks, missing folders, `~`,
  ids), `desktop/e2e/terminal-ai.spec.ts` "Claude Code sessions".
- **Version impact:** minor, new visible entry points behind optional bridge methods.
