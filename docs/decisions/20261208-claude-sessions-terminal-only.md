# The Claude Code session lists show only sessions started in the CLI in a terminal

- Date: 2026-12-08
- Status: superseded by [20261209-remove-claude-code-sessions](20261209-remove-claude-code-sessions.md)
- Supersedes: none (the plan [20261207-0954-continue-claude-session](../AGENTS/plan/20261207-0954-continue-claude-session.md) step "Label sessions that are not from the CLI")
- Extends: [20261208-claude-session-home](20261208-claude-session-home.md), [20261207-continue-claude-session](20261207-continue-claude-session.md)
- Branch: fix/local-claude-ui-fixes (plan: [docs/AGENTS/plan/20261208-1115-local-claude-ui-fixes.md](../AGENTS/plan/20261208-1115-local-claude-ui-fixes.md))

- **Ask:** testing Local Claude Code on Dec 8, Home's "Continue from Claude Code on this computer" was full of sessions
  marked "Not from the terminal": runs of programs built on the Claude Agent SDK and of other apps, which automation
  starts by the dozen. The sessions a person would continue were pushed out of the list.
- **Rule:** Home's list and the folder panel's "Claude Code sessions" list only sessions whose `entrypoint` is not an
  SDK program's (`sdk-*`) or another app's (`t3-code`, `claude-desktop`; `shared/src/claude-session.ts`
  OTHER_ENTRYPOINTS), i.e. `source: 'cli'`. The desktop app leaves the others out before it counts the list's limit
  (8 on Home, 5 in the panel); the page also drops `source: 'other'` from an older app. A session found by its id
  (the review already open) is still read.
- **Why:** both lists are for carrying on one's own work from the terminal; another program's runs are not that, and a
  label did not stop them from filling the list.
- **Left out:** a switch to show the others.
- **Tests:** `tests/unit/claude-session.test.ts` "only sessions started in the CLI in a terminal",
  `web/test/unit/claude-session-text.test.ts`.
- **Version impact:** patch, fewer rows in an existing list.
