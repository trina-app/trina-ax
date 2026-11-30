# The AI uses the desktop terminal: read, run one approved line, stop its own tabs

- Date (UTC): 2026-11-30
- Branch: `feat/desktop-terminal-ai` (on top of `feat/desktop-terminal`, PR #847)
- Status: done
- Where: `desktop/` (E), `shared/` (the tool contract), `server/src/chat/` (B: where the tools are offered). Why: the
  terminal is in the desktop app; the AI's calls come from the team server on the browser tools' channel.
- Version impact: minor. New AI tools; an older desktop app is never offered them.

## Goal

As in Claude Desktop, the AI can (a) read the recent lines of a terminal tab when the person refers to it, (b) run ONE
command line in a NEW tab of its own after the person approves that exact line, and the command keeps running, and
(c) send Ctrl-C to, or close, only tabs it opened and the person did not type in. The AI never types in the person's
tabs.

## Scope

In:

- Shared: `TerminalToolName` (`terminal_read`, `terminal_run`, `terminal_stop`), their inputs
  (`shared/src/terminal-tools.ts`), `BrowserCall.tool` takes them, `TERMINAL_BRIDGE_VERSION = 2`.
- Server: the three tools in a turn only where nobody else reads the answer: the person's own private AI chat sent
  from their desktop app whose pane version is 2 or more. Never a shared or project-shared chat, a room's side chat,
  Slack, a scheduled run, a guest, a confidential, template or restricted run, nor a sub-agent. The call goes on
  `browser.call` to that window (the relay, `callId` dedupe).
- Desktop: the main process runs them on the terminal pane's tabs of the call's chat (`team/chat`). `terminal_read`:
  no approval, the text marked as data between markers. `terminal_run`: the injection guard first, then the question on
  the pane's own bar (Run / Don't run, the exact line, the folder), then a new AI tab; the line is typed once the shell
  printed its prompt. `terminal_stop`: Ctrl-C or close, AI tabs the person did not type in only.
- Injection guard (`desktop/src/common/terminal-guard.ts`): one line; no control characters, line separators or
  direction controls; no `<<`; no line continuation; no prompt or hook names (PS1, PROMPT_COMMAND, precmd, trap, bind,
  PowerShell's prompt, ...).
- The app reports pane version 2 only where its terminal runs (not in store builds).
- Audit log (owner, 2026-11-30): one `audit_log` row `ai.terminal` per AI terminal action (person, chat, tool, the line
  for a run, the tab, the result, the time; never output), seen where admins see the audit log. The desktop returns the
  outcome with its answer (`BrowserResult.terminal`); the server writes the row, also for its own refusals.

Out: an "Always allow" for runs (every line is asked); the AI typing into an existing tab.

## Steps

1. Contract and server tool (`server/src/chat/terminal-tools.ts`), relay type.
2. Desktop: guard, `TerminalHost.aiCall`, the approval bar, `bridge:browser-run` routing, cancel, pane version.
3. Tests: `tests/unit/e-terminal-guard.test.ts`, `desktop/e2e/terminal-ai.spec.ts`; ASKS entry `desktop.terminal.run`.

## Decisions

- [docs/decisions/20261130-desktop-terminal-ai.md](../../decisions/20261130-desktop-terminal-ai.md)

## Risks

Security: the AI's requests come from the team server, so every run waits for the person's click in the app's own
bar; the team page cannot answer it. The guard is strict on purpose (a hook name even inside quotes is refused). Reads
go to the AI without a question (owner decision, as in Claude Desktop), but only in the person's own private chat.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, the unit tests above and the touched ones
(`e-browser-tools`, `windows-cadence`, `ask-registry`), the desktop e2e `terminal.spec.ts` and `terminal-ai.spec.ts`.

## Result

PR 2: https://github.com/trina-app/trina-ax/pull/850 (stacked on #847). Built as planned. Also: the three tools are
parent-only (`PARENT_ONLY_TOOLS`), every AI terminal action is in the audit log (`ai.terminal`, admins), and the Chrome extension was bumped to 0.9.2 (`chrome:bump patch`) because it bundles
the `browser.call` schema; no extension release was made.
