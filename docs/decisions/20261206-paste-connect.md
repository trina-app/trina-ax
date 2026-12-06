# Paste a command and Trina connects it: the AI's card may add a program, on the computer or the team server

- Date: 2026-12-06
- Status: accepted (PR-3 of the plan builds programs on the team server, their store and scope; the card, Settings and personal CLI installs follow in PR-5 to PR-7)
- Supersedes: [Apps on your own computer as connectors](20261118-local-app-connectors.md), rule 1 ("the AI's connect card can never create one") and rule 3 ("personal only") for server programs
- Branch: feat/paste-connect-store (plan [20261206-0834-paste-mcp-command-connect](../AGENTS/plan/20261206-0834-paste-mcp-command-connect.md); the owner's ask of 2026-12-06)

- **Ask:** the owner (2026-12-06): a person pastes `npx -y @playwright/mcp`, a `claude mcp add …` line, a Claude
  Desktop `mcpServers` block or an `npm i -g` line into a chat and says "add this" ("붙여줘"); the AI shows one card and
  the person presses Connect, and the tools work in the same answer, the way `claude mcp add` works in Claude Code
  (the floor). An admin can add a program for the whole team; a member adds one for themselves. Hosted and Docker teams
  had no stdio MCP at all.
- **The owner's two calls of 2026-12-06:**
  1. A program on the team server gets the open internet (srt's Full internet mode), minus private, CGNAT, link-local,
     metadata (`169.254.0.0/16`), ULA and the server's own addresses and hosts: the box runs' deny lists.
  2. One team switch covers programs on the computer and on the team server, named **"Programs as connectors"** (the
     setting key `localApps` stays; only its label and help change, in PR-6).

## Rules

- **D1. One parser** (`shared/src/connect/paste.ts`, PR-1) reads every pasted form into items: remote, stdio or cli.
  No shell syntax passes (`splitCommand`); the Windows `cmd /c` wrapper is unwrapped, `powershell -Command` refused;
  the runner's environment names (`HOME`, `PATH`, `*_PROXY`, `LD_*` …) are refused. Every env and header value, and
  an argument that looks like a key, is a secret: an argument becomes `{secret: NAME}`.
- **D2. One tool**, `connect_service` with `pasted` (PR-5). Secret values come only from the person's own recent
  messages or the card's sealed fields, and join the turn's redactor at once.
- **D3. One card** (PR-5) shows the exact command (secrets as `••••`), where it runs, who uses it ("Just me" /
  "Everyone", the latter only for an owner or admin, the role read again on Connect), and a caution line for an item
  that has no exact twin in the person's own pasted text.
- **D4. Always allow does not cover adding.** Pressing Connect is the person's consent, as typing `claude mcp add` is.
  Once connected, a program's tools follow the ordinary card, Always allow, the write rule and the per-tool switches,
  with no extra guard.
- **D5. Where it runs.** A desktop turn's personal program runs on the computer by default (today's local app); a web
  or phone turn's, and every team program, on the team server. A server without the dev environment (`srtProblem()`)
  refuses a server program in words ("This server can't run programs …"). `docker run` is computer-only.
- **D6. On the team server, a long-lived srt run** (PR-2's stdio bridge, `server/src/devenv/srt/stdio.ts`):
  - its own home `<base>/devenv/connectors/<id>/home`, no team folder, no DB, no secrets folder, no other program's
    home; Full internet with the deny lists;
  - its secrets are unsealed at spawn and sent over the bridge's token-gated connection, never in an argv or a file of
    the server's. An argument that holds a secret is the word `@trina-secret-arg` in the bridge's argv; the bridge puts
    the value in place inside the sandbox (`stdio-bridge.mjs` `fillArgs`). The stderr file is read only through the
    connection's redactor;
  - one process per connection, shared by every member of a team program: JSON-RPC ids multiplexed, at most 4 calls
    at once, at most 32 waiting behind them (more is refused for now), and a full connection buffer holds every
    further write until it drained (review N3 of #1157: a stuck program cannot make the server buffer without bound);
  - the client's first `initialize` is kept and sent again to a program started again (after an idle stop or a
    crash) before any call; a second client's `initialize` gets the run's own answer;
  - stopped after 15 minutes with no call, on Remove, and when the team's switch goes off (the registry's sweep, every
    minute); started again at the next call. Three crashes (or failed starts) within 10 minutes set the connection to
    "needs a look" (`program_crashed`) and no start follows until someone presses Check again;
  - limits: 768 MB, 128 tasks and 50 % CPU each (256 MB until 2026-12-06: srt, the bridge and an idle probe program
    already used about 216 MB on the Docker path, so a real `npx <server>` was killed mid-call; the coordinator's call
    the same day); all programs together at most 25 % of the devenv slice's memory (the container's on the direct path,
    else the machine's), so `floor(budget / 768 MB)` programs, at least 1, at most 6 (2 on the direct path). A server
    whose budget holds none (under 3 GB) still runs one, bounded by its own 768 MB limit and stopped after 15 idle
    minutes (one program beats none); a second waits for it while it works (`no_room`, said in words). At the cap the least recently used program with **no call in flight** makes room; when
    every one has a call in flight the new start is refused: "too many programs are working; try again in a minute".
- **D7. Storage, no migration.** `LocalAppSpec` gains `runsOn: 'computer' | 'server'` (missing: computer) and
  `{secret: NAME, prefix?}` argument parts; the spec stays in `integrations.local_app`. A server program's values are
  a sealed JSON map in `secret_enc` (`{type: 'program', values}`). `store.ts`:
  - `offByTeam` also turns off team server programs when the switch is off;
  - `mayUse` lets a team server program follow its access rule (everyone, groups or people; being an admin is not a
    rule); a computer program stays owner-only, and a personal server program is its owner's only;
  - `usable`'s team filter leaves out computer programs only.
- **D8. CLI installs** on hosted are personal only, into the person's own home, `$HOME/.local/bin` last on PATH
  (PR-7). npm installs into its global prefix there (`npm_config_prefix=$HOME/.local`); pip, pipx and uv lines install
  with `uv tool install` (`UV_TOOL_BIN_DIR=$HOME/.local/bin`), because a run's Python is a venv with the user site off
  (`PYTHONNOUSERSITE`), so `pip install --user` cannot work there. Only the paste's package names run, quoted.
- **D9. What members see** of a team program: its name, its tools, "On the team server" and the command with every
  secret as `••••` (the API's `local` spec carries names only). No Turn off for the team and no Remove.

## Who gets a program's tools

- **A team program** (owners and admins add it; the role is read from the database when it is added, never the
  caller's word): every member its access rule names, in their own turns from any window, their scheduled runs, their
  sub-agents, and shared or project chats under the shared-chat card rules, on the API engine, the Claude Code login
  engine and Codex alike (a connection's tools are `team_<slug>__*` in the turn's tool set, which every engine gets:
  `--mcp-config` for Claude Code, `mcp_servers.team` for Codex, the function list for the API engine).
- **A personal program on the server:** its owner only, like any personal MCP connection, in their scheduled runs,
  phone and web too.
- **A program on the computer** keeps the 11-18 rules: its owner's desktop window only, no scheduled run, no
  sub-agent.

## Why

- Claude Code is the floor: `claude mcp add` connects a stdio program in one line, and hosted teams had no way at all.
- Self-host Docker (the direct path) is allowed with a lower cap: the container is the outer boundary and refusing
  would leave self-hosters with no server programs.
- The secret argument goes over the connection, not argv: the run's arguments file (systemd) and srt's own argv are
  readable by the server account and the unit's logs; the connection is not.

## Left out

Team-wide CLI installs, per-member keys for one team program (a template of a program), team folders inside a
program's sandbox, `docker run` and `brew` on a team server, Claude Code's `--scope project` `.mcp.json` files, and an
admin's per-program memory setting (the code takes one; its Team settings row is PR-6).

## Tests

`tests/unit/connector-srt.test.ts` (the registry: start, idle stop, crash and restart, needs a look, the count cap, no
stop while a call is in flight, the bounded queue and the buffer; team access; the three engines),
`tests/security/connector-srt.test.ts` (a member's team scope refused, a secret absent from every argv, the arguments
file, the step's result, the audit, the stderr tail, the realtime events, the log and the database, a personal program
not usable by another member, scope in scheduled runs and sub-agents, the switch and Remove stop the process).

Version impact: minor (a new kind of connection: programs on the team server, team-wide programs).
