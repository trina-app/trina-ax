# A private chat can start from a summary of the person's own Claude Code session in the chat's folder

- Date: 2026-12-07
- Status: superseded by [20261209-remove-claude-code-sessions](20261209-remove-claude-code-sessions.md)
- Supersedes: none
- Branch: feat/continue-claude-session (plan: [docs/AGENTS/plan/20261207-0954-continue-claude-session.md](../AGENTS/plan/20261207-0954-continue-claude-session.md))

- **Ask:** a person who started work in the Claude Code CLI in a terminal wants to carry on in the app with its AI, in
  the same folder on their computer, without explaining it all again and without the AI cloning the repository onto the
  team server.
- **Rule, reading:** the desktop app reads Claude Code's session files read-only, from `<data>/projects/<slug>/`
  (`<data>` is `$CLAUDE_CONFIG_DIR` when it is an absolute path, else `~/.claude`), and only for the chat's linked
  folder. The app builds the path itself from that folder; it never takes a path from the server
  ([20261202-local-app-known-paths](20261202-local-app-known-paths.md)). Only `<uuid>.jsonl` files that are not
  symlinks, and only when the file's first `cwd` is the same real folder (slugs collide: `a_b` and `a-b`).
- **Rule, where:** only in the person's own private chat, from the desktop app with the terminal available. Not for
  guests, not in confidential, shared or project-shared chats.
- **Rule, never resumed:** the app never resumes or runs that session; it only reads it to make a summary. So this does
  not conflict with "a chat resumes only a session this app started (kept in its data, never another session of the
  person's)" in [20261129-chrome-local-engines](20261129-chrome-local-engines.md).
- **Rule, the summary:** built without AI, deterministic (`shared/src/claude-session.ts`): the title, the first real
  prompt, the files edited, the last 5 commands (first line, token-like strings shown as `•••`), the last assistant
  text, the branch, the times and the number of compactions. Never included: tool output, file text a tool wrote or
  replaced, thinking, pictures, sub-agent (sidechain) lines. The file is streamed with caps (a line over 256 KB is
  skipped; of a file over 8 MB only the first 2 MB and the last 6 MB are read, and the summary says it is partial).
- **Rule, sending:** nothing leaves the computer until the person has reviewed the summary, can edit it, and sends it
  as the chat's first message (a text attachment). Hiding tokens is a help, not a promise: the review is the guard.
- **Windows:** the data folder is `%USERPROFILE%\.claude` and the slug of `C:\work\app` is `C--work-app`; the same code
  path, to be checked on a Windows PC before it is on there.
- **Why:** the session file already holds what the person told the CLI and what it changed; a short reviewed summary
  carries that over without sending a transcript, and without the server ever reading the person's files.
- **Left out:** Codex sessions, resuming the CLI session, sending the raw transcript, an AI-written summary, picking a
  session of a folder other than the chat's.
- **Tests:** `tests/unit/claude-session.test.ts` (parser, redaction, slug, folder check, symlinks, unknown ids).
- **Version impact:** minor, a new visible desktop and web feature behind an optional bridge method.
