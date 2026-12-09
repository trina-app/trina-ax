# A private folder chat can run the person's own local Claude Code, on the team's AI

- Date: 2026-12-08
- Status: superseded by [20261209-remove-local-claude-code](20261209-remove-local-claude-code.md)
- Supersedes: for the `local-claude` engine only, the "no Trina token for the local CLI" rule of
  [20261129-chrome-local-engines](20261129-chrome-local-engines.md) and the "every command is approved on the app's own
  card" rule of [20261130-desktop-terminal-ai](20261130-desktop-terminal-ai.md). Both stay as they are for everything
  else.
- Branch: feat/dev-mode-local-claude. Plan:
  [20261208-0603-dev-mode-local-claude.md](../AGENTS/plan/20261208-0603-dev-mode-local-claude.md)
- Owner, 2026-12-08: the team does its actual work in Trina, coding included, so the agent experience for developers
  must be good; adopt what T3 Code does first. "langsung tahap 2" (in the chat, not a terminal); "gapapa pake
  subscription juga karna ini internal team"; "knpa harus ada dev mode? langsung aja" (no separate setting)

- **Ask:** in a chat linked to a folder, the agent should work like Claude Code: read, edit and run in the folder with
  its full tools and the folder's `CLAUDE.md`, shown in the Trina chat, without each person signing in to Claude.
- **Rule:**
  - A new engine `local-claude` ("Local Claude Code") is one row in Admin › Engines, **off by default on every server**.
    It is offered only in a private chat sent from the desktop app with a linked folder, never to guests, confidential
    or restricted chats, rooms, Slack, schedules or sub-agents.
  - The desktop app runs the stock `claude` program found on the computer, in the linked folder, with its own tools
    and the folder's settings. Its model calls go to a loopback forwarder in the app, which sends them through the
    team session to the server's dev proxy route. The team's key or subscription never leaves the server.
  - The dev proxy accepts only `dev` tokens: per turn and person, 15 minutes each and renewed by the app while the CLI
    runs, revoked at the end of the turn, on Stop and when an admin switches the engine off. It keeps the model proxy's
    budget and per-person usage (counted there only: never from the CLI's own lines), without the engine peer check
    and the team-tool name lockdown.
  - Permission modes per chat: Ask (default), Auto-edit, Full access (a second confirm). Asks show as cards in the
    chat. Auto-edit is decided in the app, which knows the folder: an edit inside it by its real path (not `.git` or
    `.claude`) runs, any other is asked; "Always allow" is never a bare edit rule, and runners, wrappers, network and
    destructive commands get an exact-line rule only. The card's "항상 허용" follows the one Always
    ([20261123-one-always-allow](20261123-one-always-allow.md)): the person's own rule in all their Local Claude Code
    chats (`card_always_allow`, kind `devagent:<rule>`), removable in Settings › 트리나에게 허용한 것, ignored and not
    offered while the team's "Always allow" switch is off. This takes the same server-trust risk as Auto mode
    ([20261206-terminal-auto-mode](20261206-terminal-auto-mode.md)).
  - Each turn is checkpointed as a hidden git ref in the folder; the chat shows the diff and can roll the files back.
  - One `ai.devmode` audit row per turn, without content.
- **Why:** the server engine reaches a laptop only through one-line `terminal_run` cards, so editing code is slow and
  fragile and developers leave for other tools. Running the person's own CLI locally is how Claude Code and T3 Code
  work; keeping the model behind the team proxy keeps one account, usage per person and the off switch in Trina.
- **Left out:** the Claude Agent SDK (the CLI is driven directly over stream-json); a separate "dev mode" setting; Codex
  locally, mid-turn steering, background turns and git or PR views (later).
- **Subscriptions:** Anthropic's terms treat Claude Pro and Max as personal accounts. The owner accepted using the
  team's subscription behind the proxy for internal use; on customer servers the engine stays off by default.
- **Version impact:** minor (a new engine, off by default).
