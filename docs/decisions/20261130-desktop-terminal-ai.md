# The AI reads the person's terminal freely, runs one approved line in its own tab, and stops only its own tabs

- Date: 2026-11-30
- Status: accepted (its "No Always" rule is superseded by [20261201-terminal-always-allow](20261201-terminal-always-allow.md))
- Supersedes: none (builds on [20261130-desktop-terminal](20261130-desktop-terminal.md))
- Branch: feat/desktop-terminal-ai (owner pras, product owner Dion, 2026-11-30: "the same as Claude Desktop")

- **Ask:** the AI uses the desktop terminal as in Claude Desktop: read a tab, run a command, stop it.
- **Rule, the tools:** `terminal_read` (recent lines of a tab and the list of the chat's tabs), `terminal_run` (ONE
  command line in a NEW tab of the AI), `terminal_stop` (Ctrl-C, or close). They go on the browser tools' channel
  (`browser.call` with `tool: terminal_*` and the chat's id, the relay's `callId` dedupe); the app's main process runs
  them on the terminal pane's tabs of that chat of the open team.
- **Rule, where:** only the person's own private AI chat, sent from their desktop app, so terminal content never reaches
  other people. Never a shared or project-shared chat, a room's side chat, Slack, a scheduled run, a guest, a
  confidential, template or restricted run, nor a sub-agent. The AI sees and acts on the tabs of the chat it answers in
  only. The app says pane version 2 (`TERMINAL_BRIDGE_VERSION`) only where its terminal runs; an older app or a store
  build is never offered the tools.
- **Rule, approval:** reading needs none (owner decision, as in Claude Desktop); its text goes back between markers as
  data, never instructions, and a closing marker in the output cannot end it early. Every `terminal_run` waits for the
  person's Run on the terminal pane's own bar, which shows the exact line and its folder; the team page cannot answer
  it. No "Always": a command the AI chose on the person's own computer is asked each time. No answer in three minutes is
  a no. The pane opens for the question (without a tab of the person's) and the window flashes; it never takes the focus.
- **Rule, typing:** the approved line goes into a new AI tab once its shell printed the prompt, followed by Enter; the
  command keeps running after the answer. The AI never types in a tab of the person's. A tab the AI opened becomes the
  person's once they type in it: `terminal_stop` refuses it then.
- **Rule, the guard (before the question):** one plain line; no control character (line break, carriage return, Tab,
  Escape, C1), no Unicode line or paragraph separator, no text direction control (the bar must read as it runs), no
  here-document or here-string (`<<`), no line continuation (`\` or a PowerShell backtick at the end), no prompt or hook
  name (PS1…PS4, PROMPT, PROMPT_COMMAND, precmd, preexec, chpwd, trap, bind, bindkey, zle, fish prompts, HISTFILE,
  BASH_ENV, ENV, ZDOTDIR, PSReadLine, PowerShell's `prompt` function). It is strict on purpose: such a name inside quotes
  is refused too.
- **Rule, audit (owner, 2026-11-30):** every AI terminal action is one row in the team's audit log (`audit_log`, action
  `ai.terminal`, the existing store behind Admin › Audit): the person (actor), the chat id (target), the tool, for
  `terminal_run` the exact line the AI asked (the person's stored keys hidden), the tab, the result and the time. The
  result is what the desktop app reports with its answer (`BrowserResult.terminal.outcome`: read, ran, declined,
  timeout, guard, interrupted, closed, refused, cancelled, error) or `server_rule` with the reason when the server
  refused before sending (a shared chat, a sub-agent, an app without the terminal, ...). A read records only that it
  happened and which tab. No terminal output is stored, in the audit log or anywhere on the server. Who sees it: the
  people who see the audit log now, the owner and admins; the team server has no per-person audit view, so the person
  does not see these rows (an open question, below).
- **Why:** the requests come from the team server and the AI can read pages and files written by others, so a run is
  code execution on the person's computer that only the person may start. Reading the person's own terminal in their
  own private chat is what they expect of the tool.
- **Left out:** an "Always allow" for runs; the AI typing into an existing tab; the tools in a scheduled run.
- **Open for the product owner:** a chat shared later: its tabs stay on this computer and the tools are refused there.
  Should the person see their own terminal audit rows (there is no per-person audit view today)?
- **Tests:** `tests/unit/e-terminal-guard.test.ts`, `tests/unit/b-terminal-audit.test.ts`, `desktop/e2e/terminal-ai.spec.ts`;
  ASKS `desktop.terminal.run`.
- **Version impact:** minor.
