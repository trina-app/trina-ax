# Local Claude Code gets the team's tools: team files, skills and the person's connected services

- Date (UTC): 2026-12-08 13:22
- Branch: `feat/local-claude-team-tools`
- Status: in progress
- Where: `server/` (the running Local Claude Code turn builds the server engine's team tool set and serves it over
  MCP on a new route), `desktop/` (the run's MCP config gets a second server, forwarded through the team session),
  `shared/` (the route and two optional run fields). Why: a developer in a Local Claude Code chat cannot reach the team
  folder, the team skills or Drive/Gmail/Notion/GitHub, which the server engine has in every chat (see
  docs/REPOSITORY-RULES.md)
- Version impact: minor, because Local Claude Code gains the team tools (a new route, two optional fields of the run
  call); nothing changes while the engine is off

## Goal

In a Local Claude Code chat (docs/decisions/20261208-dev-mode-local-claude.md) the person's own `claude` gets the same
team tools the server engine gets in that chat: team files and folders, team skills, the person's connected services,
sharing, rooms. They run on the team server as the person, with the same access checks, cards (write, connector,
shared notices), one-Always rules, budgets and `tool_events` audit rows as a server engine turn. The local CLI also
hears, once per run, a short team context: the company profile, the team skills index and how to load a skill, and the
connected services.

## Scope

In:
- **Server tool set:** `runLocalClaude` builds the turn's tool set with the server engine's own `buildToolSet(this)`
  (no second copy of any tool) and keeps it on the registered turn (`turn.tools`, `turn.files`), minus what the local
  CLI must not get (`localClaudeLeftOut`): `terminal_*` (the CLI has its own Bash and Edit on that computer), the
  engine-only hook tools (`terminal_check`, `permission_prompt`, `terminal_write`), the browser tools and `capture_key`
  (the turn has no browser: `exec.desktop` stays false), and nothing that starts another turn of Local Claude Code
  (sub-agents are the CLI's own `Agent`; schedules never run this engine, the decision's gate).
- **Route:** `POST /api/dev-agent/turns/:turnId/mcp` (Streamable HTTP MCP, JSON-RPC 2.0, one message per request). It
  needs the person's session and CSRF (the kit) and the turn's `dev` token (`x-mycel-dev-token`, `admitDev`) whose turn
  is exactly `:turnId`: the owner's running Local Claude Code turn while the engine is on; anything else is refused
  (401/403/404). It runs the message through `mcp/protocol.ts makeHandler` with the turn's tool set, in the socket's
  order (`CallQueue`: reads side by side, everything else alone), and checks `beforeDelivery` and the turn's end before
  the answer goes out, as `mcp/socket.ts` does. A `tools/call` answers as an event stream: a comment at once (the
  relay's 100 s first-byte limit) and every 15 s while a card waits (the app server's 120 s idle limit), then the one
  JSON-RPC result. Other requests answer JSON; notifications 202.
- **Step names:** the CLI names these tools `mcp__mycel_team__<name>`; the turn reads them as `mcp__team__<name>`
  (one rename in the line parser), so steps, labels, cards on the call's step and the turn's counts are the server
  engine's.
- **Team context:** `devagent.run` gets `teamContext` (at most 40,000 characters): a short head that says what the
  `mcp__mycel_team__*` tools are and that their cards are the person's, the company profile block, the team skills
  section (`skillsSection`) and the connected services' sections of the tool set. The app writes it to a file of mode
  0600 under its data and passes `--append-system-prompt-file` (only when the CLI's `--help` names it), deleted at the
  end. The folder's own `CLAUDE.md` stays.
- **Desktop:** the run's `--mcp-config` file gets a second server `mycel_team` at
  `http://127.0.0.1:<port>/<secret>/team-mcp`; the loopback server forwards it to `mcpPath` through the team session
  with the turn's dev token (never in the CLI's environment, argv or on disk), streaming the answer back, like the
  model forwarding. `--allowedTools mcp__mycel_team` so Claude Code does not ask through the approve tool as well: the
  server's own cards govern these tools.
- Docs: `docs/CONNECTIONS.md`, `changes/local-claude-team-tools.md`, decision file.

Out (later):
- The in-app browser and Chrome profiles for Local Claude Code (the CLI can drive a browser of its own).
- The dev environment (`box_shell`): the CLI runs commands on the person's computer.
- Attachments, memories and the history in the context (the CLI keeps its own session).

## Steps

1. Plan and decision (this file, `docs/decisions/20261208-local-claude-team-tools.md`).
2. Shared: endpoint `devAgentTeamMcp`, `DevAgentRunArgs.mcpPath` and `.teamContext` (optional: an older app ignores
   them, a newer app works with an older server).
3. Server: tool set and context in `runLocalClaude`, the route, the name rename.
4. Desktop: the second MCP server, the forwarder route, the context file and the allowed tools.
5. Tests: server unit (route refusals, tools/list against the server engine's set minus the left-out ones, a write card
   that waits and lands, a connector tool, `tool_events` rows), `tests/security`, desktop with a fake `claude` calling a
   team tool through the forwarder.
6. Docs and changes.

## Decisions

New: `docs/decisions/20261208-local-claude-team-tools.md`. It widens `20261208-dev-mode-local-claude.md` (the dev
token now also admits the team tool route of its own turn) and keeps every other rule of it.

## Risks

- **Security:** the route runs team tools as the person, so it is gated like the dev proxy (session + dev token of
  the same person and turn, running, engine on) and runs the same handler as the server engine, so every access check,
  card and audit row applies. Confidential chats never get here (the gate). A forged CLI can call only what the person
  could ask the server engine to do in that chat, and every write or connector card is still the person's.
- **Long waits:** a card can wait minutes; the stream comments keep the relay and the app server from closing it.
- **Migrations:** none (highest on `dev`: 708).
- **Languages:** no new UI strings expected; `check:i18n` runs anyway.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the new unit and security
tests, `tests/unit/b-dev-agent*.test.ts`, `tests/unit/e-desktop-dev-agent.test.ts`, the guard tests
(`b-one-always-allow`, `windows-cadence`, `i18n-still-english*`) and `bun run --cwd web test`.

## Result

Filled in at the end.
