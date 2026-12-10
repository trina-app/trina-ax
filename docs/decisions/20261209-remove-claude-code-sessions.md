# "Continue a Claude Code session" is removed; the desktop app no longer reads ~/.claude/projects

- Date: 2026-12-09
- Status: accepted
- Supersedes: [20261207-continue-claude-session](20261207-continue-claude-session.md),
  [20261208-claude-session-home](20261208-claude-session-home.md),
  [20261208-claude-sessions-terminal-only](20261208-claude-sessions-terminal-only.md)
- Branch: chore/remove-claude-code-sessions (plan:
  [docs/AGENTS/plan/20261209-0837-remove-claude-code-sessions.md](../AGENTS/plan/20261209-0837-remove-claude-code-sessions.md))

- **Ask:** the owner dropped the local Claude Code direction to keep the product simple (2026-12-09). Local Claude Code
  went in [20261209-remove-local-claude-code](20261209-remove-local-claude-code.md); continuing a Claude Code CLI
  session in a chat belongs to the same direction and goes too.
- **Rule:** the folder chip's card has no "Claude Code sessions" section, Home has no "Continue from Claude Code on this
  computer" list, and no chat opens a session's review or sends a session summary. The desktop app reads nothing under
  `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`) and has no `bridge:terminal-claude-*` channels; the team page's
  `terminalChat` has no `claudeSessions`, `claudeSummary`, `recentClaudeSessions`, `claudeSummaryById`,
  `linkClaudeSessionFolder` or `onClaudeSessionOpen`. The server's prompt line about `claude-code-session.txt` is gone.
- **Kept:** the folder chip and its card otherwise as they were: linking (Change, Unlink, the first link's question),
  the run card and the terminal tools, folder sync, "Programs the AI left running".
- **Compatibility:** pages called those methods with `?.`, so an older page on a newer desktop app simply finds no
  sessions; a 0.47.x desktop app on a newer page is never asked. No bridge or pane version constant changes. Chats that
  already hold a `claude-code-session.txt` attachment still show it as an ordinary text file; nothing is migrated (the
  feature stored nothing on the server).
- **Tests:** `desktop/e2e/terminal-ai.spec.ts` "no Claude Code sessions: not in the folder panel, not on the bridge";
  the page-bridge channel lists in `tests/unit/e-terminal.test.ts` and `tests/unit/e-terminal-guard.test.ts`.
- **Version impact:** minor (a visible feature removed; nothing an installed team must do).
