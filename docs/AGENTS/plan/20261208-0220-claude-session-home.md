# Continue a Claude Code session from Home and from the folder panel

- Date (UTC): 2026-12-08 02:20
- Branch: `feat/claude-session-home`
- Status: done
- Where: `desktop/` (recent sessions across folders, the folder panel, linking a session's folder), `shared/` (bridge types), `web/` (the Home list, review dialog reuse, removing the hidden icon and offer card). Why: in QA on Dec 8 nobody could find the feature from #1223, so it needs entry points people see (see docs/REPOSITORY-RULES.md)
- Version impact: minor, because it adds visible desktop and web entry points behind optional bridge methods

## Goal

#1223 hid the feature: a person had to link a folder first, and the icon only appeared when that folder had a
session. The empty-chat offer card never showed, because a chat only exists after its first message. This change makes
the feature visible where people already are:

- **Home:** a "Continue from Claude Code on this computer" list shows recent sessions from any folder. One click opens the
  review dialog. Continue makes the chat, links the session's folder to it and sends the summary.
- **Folder panel:** a "Claude Code sessions" section shows the linked folder's sessions. When there are none, a plain
  hint says how to get one.

## Scope

In:
- Desktop: list recent sessions across all project folders in `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR`).
  - Only sessions updated in the last 48 h, at most 8.
  - The folder of each session comes from its own `cwd`, and must still exist on disk.
  - Only the title, first prompt, time, folder name and branch are shown.
- Desktop: summarize a session by its id alone.
- Desktop: link a new chat to a session's folder. The app resolves the folder from the session itself; the page never
  sends a path.
- Desktop folder panel: a "Claude Code sessions" section with the list, or a hint when there is none. Clicking one asks
  the page to open the review dialog.
- Web Home: the list under the composer (desktop app only, not for guests). Clicking a session opens the review dialog,
  and Continue creates the chat, links the folder and sends.
- Web: remove the hidden header icon and the empty-chat offer card. The review dialog stays.

Out: Codex sessions, and resuming the CLI session itself.

## Steps

1. Decision `docs/decisions/20261208-claude-session-home.md`. It extends 20261207-continue-claude-session:
   - Reading spans all project folders, read-only, for the Home list only.
   - Only metadata is shown.
   - The folder is linked from the session's own `cwd` and never from a path the page sends.
2. Desktop and shared: `listRecentClaudeSessions`, `findClaudeSession(id)`, bridge `recentClaudeSessions()`,
   `claudeSummaryById(id)`, `linkClaudeSessionFolder(chatId, id)`, the push `onClaudeSessionOpen`, and the folder panel
   section.
3. Web: the Home list, the review dialog taking a fetcher, the create → link → send order, the removals, i18n in all
   six locales, `docs/ASKS.md`, and `changes/claude-session-home.md`.
4. Tests: unit (cross-folder scan, `cwd` checks, path-free linking), desktop e2e (panel section and Home bridge), and
   web e2e (Home list → review → chat with the folder linked and the `.txt`).

## Decisions

New: `docs/decisions/20261208-claude-session-home.md`. It extends `20261207-continue-claude-session.md`.

## Risks

- **Privacy:** folder names from the whole home folder show on Home. They stay on the computer and are shown only to the
  person, in the desktop app.
- **Speed:** a full scan of hundreds of folders reads file metadata first and only the head of recent files, and has a
  time cap.
- **Order:** linking the folder before the first message is sent keeps the AI from asking the folder question.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the unit tests for the area,
desktop e2e for the terminal specs, and web e2e for the Home list.

## Result

Built as planned.

- **Home:** "Continue from Claude Code on this computer" lists sessions from the last 48 h, at most 8. Continue:
  1. creates an empty chat (`POST /api/chats`);
  2. links the session's folder (`linkClaudeSessionFolder`);
  3. sends the summary;
  4. opens the chat.
- **Folder panel:** shows up to 5 sessions of the linked folder, or a hint when there are none.
- **Removed:** the hidden header icon and the empty-chat offer card.

Differences from the plan:
- There was no existing way to link a folder to a chat that isn't shown, so the desktop app gained
  `TerminalHost.linkChatFolder`. It copies how the folder question saves a folder.
- If the chat's project already has another folder linked, linking keeps the old one.
