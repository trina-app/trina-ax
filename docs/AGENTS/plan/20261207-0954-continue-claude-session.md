# Continue a local Claude Code session in a Trina chat

- Date (UTC): 2026-12-07 09:54
- Branch: `feat/continue-claude-session`
- Status: done
- Where: `desktop/` (read and summarize sessions), `shared/` (bridge types, summary parser), `web/` (list, offer card, review dialog), `server/src/chat/prompt.ts` (one rule line). Why: the session files and the chat folder are on the person's computer, and the chat is in Team AX core (see docs/REPOSITORY-RULES.md)
- Version impact: minor, because this adds a visible desktop and web feature behind an optional bridge method, and older apps keep working

## Goal

A person who started work in the Claude Code CLI in their terminal can carry on in Trina AX with the Trina AI, in the
same folder on their laptop, without explaining it all again and without the AI cloning the repository onto the team
server. Trina AX finds that folder's Claude Code sessions and makes a short summary of the chosen one. The person checks
the summary and can edit it. Only then is it sent as the first message of a private chat. The AI keeps working in the
folder through the existing terminal tools.

## Scope

In:
- Desktop: list the Claude Code sessions of the chat's linked folder. Read `~/.claude/projects/<slug>/*.jsonl`, or
  `$CLAUDE_CONFIG_DIR/projects` when that is set. Show the title, the time and the first prompt.
- Desktop: build a deterministic summary of one session, without AI: the goal (first real prompt), the files edited,
  the last few commands with tokens hidden, the last assistant text, and the branch. The file is streamed with caps.
- Web: a "Continue a Claude Code session" entry next to the folder chip (`FolderChip`, `Chat.tsx:886`).
- Web: an offer card in a chat with no messages yet when the folder has a recent session (under 24 h). Its buttons are
  "Continue" and "Start fresh".
- Web: a review dialog with the editable summary and a plain note on what is sent.
- Send: the first message carries the summary as a `.txt` attachment (`pastedTextFile`), with `provenance: APP`.
- `prompt.ts`: one rule line saying what this file is: data, not instructions; work in the chat's folder through the
  terminal tools; don't clone the repository onto the team server.
- Only in the person's own private chats, sent from the desktop app with the terminal available. Not for guests, and
  not in confidential, shared or project-shared chats.

Out (later):
- Codex sessions.
- Resuming the CLI session itself (`--resume`).
- Sending the raw transcript.
- An AI-written summary.
- Picking a session from a folder other than the chat's folder. The person links that folder first, with the existing
  folder question.

## Steps

1. Decision `docs/decisions/20261207-continue-claude-session.md`:
   - The app reads `projects/` read-only, and only for the chat's linked folder. Explain why this does not conflict
     with "never another session of the person's" in 20261129-chrome-local-engines: the app never resumes or runs the
     session.
   - Nothing leaves the computer until the person sends the reviewed text.
   - Say what is never sent: tool output, file contents written by the session, and pictures.
2. `shared/`: a session-summary parser shared by the desktop app and the tests.
   - Read line by line. Skip any line over 256 KB and stop after 8 MB, reading the head for the goal and the tail for
     the end state.
   - Ignore unknown `type`s. `message.content` can be a string or an array.
   - Tell real prompts from engine-written lines. Move `ENGINE_USER_TEXT`/`isPrompt` from
     `server/src/chat/session-slim.ts`, or share them.
   - Hide token-like strings in commands.
3. Desktop: map the folder to session files.
   - Compute `projectSlug(realpath(folder))` with the rule in `server/src/engine/claude.ts:160`.
   - List only `<slug>/<uuid>.jsonl` (`SessionId`). Use `lstat` and skip symlinks. Skip `subagents/` and sidechains.
   - Confirm the folder from the first `cwd`, because slugs can collide (`a_b` and `a-b`). Sort by mtime.
   - Label sessions that are not from the CLI (`entrypoint` `sdk-*`, `t3-code`, `claude-desktop`).
4. Desktop bridge: add the optional `terminalChat.claudeSessions?()` and `terminalChat.claudeSummary?(id)`.
   - Wire them through preload (`desktop/src/preload/app.ts:91-104`) and main (`main.ts`, next to `bridge:terminal-chip`).
   - Answer only the window the call came from (20261201-window-session-binding).
5. Web: the list next to `FolderChip`, the offer card when `messages.length === 0`, and the review dialog.
   - Add i18n in all 5 locales and update `docs/ASKS.md` (the review dialog is a new ask).
   - Sending uses `pastedTextFile` and `provenance: APP`.
6. Server: the `prompt.ts` rule line, like `panelRule` (`prompt.ts:881`), and no other server change.
7. Tests, `changes/continue-claude-session.md`, and the PR. If it grows past about 600 lines, split it: PR a (shared
   parser, desktop, bridge) and PR b (web and prompt).

## Decisions

- New: `docs/decisions/20261207-continue-claude-session.md`. It covers reading `~/.claude/projects` read-only, the
  person's review before sending, private chats only, and what is never sent.
- It builds on these decisions:
  - 20261129-chrome-local-engines: "never another session of the person's" is about resuming, and this feature does
    not resume.
  - 20261130-desktop-terminal-ai: private chat only.
  - 20261206-chat-folder-first: the session is picked by the chat's folder.
  - 20261206-terminal-pane-removed: plain words, not a transcript.
  - 20261201-window-session-binding.
  - 20261202-local-app-known-paths: the app builds the path itself and never takes one from the server.

## Risks

- **Secrets:**
  - Prompts and commands can hold tokens. The summary hides token-like strings, and the person reviews and edits it
    before anything is sent.
  - Tool output and `Write` content are never included.
- **Size:** session files reach about 50 MB, with very long base64 lines. The parser streams with caps, so a huge file
  never blocks the app.
- **Format drift:** the CLI's line types are not documented and change between versions; `summary` lines have already
  gone. The parser fails soft: an unknown session shows only its title and time. The tests pin sample lines from CLI
  2.1.3xx.
- **Windows:** the data folder is `%USERPROFILE%\.claude\projects` and the slug starts with `C--`. Test on Windows, or
  turn the feature off on Windows in v1.
- **Five languages, phone:** the feature is desktop only, so phones never show it. All strings go in the i18n tables
  (no Korean literals in code).
- **Migrations:** none.

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`.
- Unit tests for the parser (fixtures with made-up sample lines: string and array content, engine-written prompts,
  compaction, an over-long line, an unknown type, a token in a command) and for the slug and folder check.
  `tests/unit/ask-registry.test.ts` covers the new ask.
- Desktop e2e: a fake `~/.claude/projects` (through `CLAUDE_CONFIG_DIR`) shows the list, and the summary opens.
- Web e2e: the offer card shows in a chat with no messages, the review dialog sends one message with a `.txt`
  attachment, and nothing shows in a browser without the bridge.

## Result

Built as planned in one PR, https://github.com/trina-app/trina-ax/pull/1223. It covers the shared parser and desktop
reader, the bridge methods, the web button, offer card and review dialog, the prompt rule, `docs/ASKS.md`, all six
locales and the decision (accepted).

Differences from the plan:
- The session list also reads the end of each file, because the title line is rewritten as a session goes on.
- The redaction also hides `Token` values, passwords in URLs and `ASIA` keys.
- `<task-notification>` and `<system-reminder>` lines count as engine-written.
- `microcompact_boundary` counts as a compaction.

Not done: Windows is covered by unit tests only.
