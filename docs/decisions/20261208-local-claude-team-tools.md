# Local Claude Code gets the team's tools of its chat, served by the server engine's own handler

- Date: 2026-12-08
- Status: superseded by [20261209-remove-local-claude-code](20261209-remove-local-claude-code.md)
- Supersedes: none (widens [20261208-dev-mode-local-claude](20261208-dev-mode-local-claude.md): the turn's `dev` token now
  also admits that turn's team tool route; every other rule of it stays)
- Branch: feat/local-claude-team-tools. Plan:
  [20261208-1322-local-claude-team-tools.md](../AGENTS/plan/20261208-1322-local-claude-team-tools.md)

- **Ask:** the person's own `claude` in a Local Claude Code chat should have what the team's AI has in that chat: team
  files and folders, team skills, the person's connected services (Drive, Gmail, Notion, GitHub, …), with the person's
  own access and the same approval cards.
- **Rule:**
  - The running turn builds the server engine's tool set for its chat and person (`chat/tools.ts buildToolSet`, the
    same tool objects) and serves it to the CLI over MCP: the desktop app adds a second server `mycel_team` to the run's
    `--mcp-config` (loopback forwarder, secret path) and forwards each JSON-RPC message through the team session to
    `POST /api/dev-agent/turns/:turnId/mcp`. The route needs the session, CSRF and the `dev` token of exactly that turn,
    of the same person, while the turn runs and the engine is on; it runs the message through `mcp/protocol.ts
    makeHandler` in the gate socket's order. So access checks, cards, one-Always rules, budgets, the confidential lock
    and the `tool_events` rows are the server engine's.
  - Left out (`LOCAL_CLAUDE_LEFT_OUT`): the desktop terminal's tools (`terminal_*`, `terminal_write`; the CLI has its own
    Bash and Edit on that computer), the engine-only hook tools, the browser tools and `capture_key` (the turn has no
    browser of ours), `todo_write` (the CLI's TodoWrite is the checklist). A tool only the main AI has
    (`PARENT_ONLY_TOOLS`) is refused for a call the stream names as a sub-agent's. Nothing starts another Local Claude Code
    turn (sub-agents are the CLI's own; schedules never run this engine).
  - The chat holds outside content from the start of every Local Claude Code turn (`session_tainted`): the CLI's own
    Read, Grep, Bash and WebFetch bring in what a folder or a page says, which never passes our checks. So a connected
    service's change asks on its card where the server engine would after an outside read (no create tier, no "send
    without asking" or own Always while the team's Always switch is off). (Security review of #1268.)
  - Only a `tools/call` waits in the call order; `initialize`, `ping`, `tools/list` and notifications answer at once, so
    nothing small waits behind a card. A message that is not JSON-RPC 2.0 gets -32600. A main-AI-only tool is refused
    for a CLI sub-agent's call and, once a sub-agent started, for a call whose agent the stream never named (fails
    closed). `box_shell` is left out too, as a guard.
  - The gate admits only the person's own private chat nobody else wrote in (a fork keeps its copies' authors), so the
    server engine's other-author, fork and folder-sync set-up never applies to this tool set.
  - The CLI lists them as `mcp__mycel_team__*` and runs them without its own permission prompt (`--allowedTools
    mcp__mycel_team`): each one's card on the server decides, as for the server engine, so nothing is asked twice. The
    turn reads the names as its own `mcp__team__*`, so steps, labels and cards are the server engine's.
  - A tool call answers as an event stream: a comment at once (the relay's 100 s limit for the head) and every 15 s while
    a card waits (the app server's idle limit), then the result. A card that waits does so inside the call until its
    time runs out; it is never kept for after the answer (the "card later" path), because the next turn runs the CLI,
    which would not run that call again.
  - The run call carries `teamContext` (at most 40,000 characters): what the team tools are, the company profile, the
    team skills and how to load one, and the connected services, as the server engine's own sections. The app writes it
    to a file of mode 0600 under its data and passes `--append-system-prompt-file` (only when the CLI's `--help` names
    it), deleted at the end. The folder's own `CLAUDE.md` stays.
- **Why:** reusing the server's handler keeps one implementation of every tool and every permission rule; a second copy
  for the local engine would drift. The dev token already stands for "this person's running Local Claude Code turn", so
  admitting its own turn's tool route adds no new reach: the page could ask the server engine for the same calls.
- **Left out:** the in-app browser and Chrome profiles, the dev environment (`box_shell`), attachments, memories and the
  chat history in the context (the CLI keeps its own session).
- **Version impact:** minor (Local Claude Code gains the team tools; two optional fields of the run call and a new
  route, an older app or server keeps working without them).
