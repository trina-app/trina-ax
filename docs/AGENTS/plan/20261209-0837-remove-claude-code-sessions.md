# Remove "Continue a Claude Code session"

- Date (UTC): 2026-12-09 08:37
- Branch: `chore/remove-claude-code-sessions`
- Status: done
- Where: desktop (folder panel, bridge, `~/.claude/projects` reader), web (review, Home list, Chat wiring), shared
  (parser, bridge types), server (one prompt line). Why: the owner dropped the local Claude Code direction (2026-12-09);
  Local Claude Code itself went in #1291, this removes what is left of it.
- Version impact: minor. A visible feature goes away (the folder panel's "Claude Code sessions" section, Home's
  "Continue from Claude Code on this computer", the review); nothing breaks for an installed team and no data changes.

## Goal

The folder panel and Home no longer offer to continue a Claude Code CLI session, and the desktop app no longer reads
`~/.claude/projects`. Everything else in the folder chip's card stays as it is.

## Scope

In:
- desktop: `common/claude-sessions.ts`, the `bridge:terminal-claude-*` handlers, the panel's section and its strings,
  the `ui:term-claude-open` message, the preload's `claudeSessions`, `claudeSummary`, `recentClaudeSessions`,
  `claudeSummaryById`, `linkClaudeSessionFolder`, `onClaudeSessionOpen`, and `linkChatFolder` (only these used it).
- shared: `claude-session.ts` and those optional methods of `DesktopBridge['terminalChat']`.
- web: `ClaudeSessionReview.tsx`, `ClaudeSessionsHome.tsx`, `lib/claudeSessionText.ts`, the Chat and Home wiring, the
  `claudeSession.*` strings in six locales.
- server: `TERMINAL_CLAUDE_SESSION_RULE` (the line about an attached `claude-code-session.txt`).
- tests: the unit, web unit and web e2e specs of the feature; the desktop e2e becomes a check that the section and the
  bridge calls are gone; the bridge channel lists in `e-terminal*.test.ts`; `docs/ASKS.md` loses `ui.chat.claudeSession`.
- docs: a decision that supersedes 20261207-continue-claude-session, 20261208-claude-session-home and
  20261208-claude-sessions-terminal-only; `changes/remove-claude-code-sessions.md`.

Out: the chip card's redesign (after feat/ui-polish-t3-chrome). The folder chip, Change, Unlink, the first-link
question, the run card, terminal tools, folder sync and "Programs the AI left running" stay unchanged.

## Steps

1. This plan.
2. Remove the desktop, shared, web and server code and strings; adjust the guard tests.
3. Decision file, Status lines of the superseded ones, changes note, ASKS.md.
4. Checks, desktop e2e, tests/security from a short path, screenshot of the chip's card.

## Decisions

`docs/decisions/20261209-remove-claude-code-sessions.md`, superseding the three decisions above.

## Risks

- Older pages against a new desktop app: the page called these methods with optional chaining (`?.`), so a missing
  method means "no feature". A 0.47.x desktop app against a new page: the page never calls them. No version constant
  changes.
- Old chats that hold a `claude-code-session.txt` attachment still render: it is an ordinary pasted-text file.
- No migration: the feature stored nothing on the server.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`, the touched unit and web
unit tests (e-terminal, e-terminal-guard, composer-single, ask-registry, i18n guards), desktop e2e (terminal, folder
panel, folder-new-link, folder-sync), tests/security.

## Result

Built as planned: 39 files, +118 −1528. No migration, no version constant changed. The desktop e2e now checks that the
section and the bridge calls are gone. PR: see the branch's pull request into `dev`.
