# Paste an MCP command, config or CLI line into a chat and Trina connects it

- Date (UTC): 2026-12-06 08:34 (revised after review, same day)
- Branch: `feat/paste-mcp-command-connect` (plan only; the build goes in PR-1 to PR-7 below, each its own branch)
- Status: draft
- Where: `shared/` (parser), `server/` (runner, tool, store), `scripts/dev-env/srt/` (stdio bridge), `web/` (card,
  Settings), `desktop/` (confirm). Why: the owner's ask of 2026-12-06 (see docs/REPOSITORY-RULES.md)
- Version impact: minor. A new way to connect: programs that run on the team server, team-wide programs, and a
  `pasted` input for `connect_service`. Nothing is removed.

## Goal

A person pastes `npx -y @playwright/mcp`, a `claude mcp add …` line, a Claude Desktop `mcpServers` block or an
`npm i -g` line into a chat and says "add this" ("붙여줘"). The AI shows one card and the person presses Connect. The
tools work in the same answer, the way `claude mcp add` works in Claude Code (the floor). An admin can add a program
for the whole team. A member adds it for themselves.

Today `connect_service` takes only a remote https address. Programs (stdio) exist only on the desktop, added by hand,
and the AI's card may never create one (docs/decisions/20261118-local-app-connectors.md rule 1). Hosted and Docker
teams have no stdio MCP at all.

## Scope

In: one parser for every pasted form. `connect_service` gets `pasted`. One card. stdio servers run on the person's
computer (desktop) or on the team server (srt). Team scope for admins. Personal `npm -g` and `pip --user` installs on
hosted. Settings rows. The decision file and the docs.

Out (later): team-wide CLI installs; per-member keys for one team program (a template of a program); team folders
inside a connector's sandbox (filesystem MCP servers see only their own home in v1); `docker run` on a team server;
`brew` on a team server; Claude Code's `--scope project` `.mcp.json` files.

## Decisions (the plan's answers)

### D1. One parser, in `shared/src/connect/paste.ts`

`parsePasted(text, style) → { items: PastedItem[], unread: string[] }`. It is pure code with no I/O, and the server,
the web Settings box and the desktop all use it.

- `PastedItem` is one of these:
  - `{ type: 'remote', name, url, transport: 'http'|'sse', headers: {name, secret}[] }`
  - `{ type: 'stdio', name, command, args: (string|{secret})[], env: {name, secret, value?}[] }`
  - `{ type: 'cli', manager: 'npm'|'pip'|'pipx'|'uv'|'brew', packages: string[] }`
- Every form goes through one lexer, `splitCommand` (`shared/src/api/local-apps.ts:135`, posix and windows). It
  refuses shell syntax (`|`, `;`, `$(`, backticks, redirects), so a pasted line never runs as anything other than what
  it reads. Several lines, or forms after `&&`, each give their own item.

| Form pasted | Read as |
|---|---|
| `claude mcp add [-s/--scope x] [-e/--env K=V]… [-t/--transport stdio\|http\|sse] [-H/--header "K: V"]… <name> [--] <cmd\|url> [args]` (flags before or after the name, `=` or a space) | stdio, or remote. Claude's scope is dropped: the card picks the scope |
| `claude mcp add-json <name> '<json>'` | the JSON row below |
| `codex mcp add <name> [--env K=V]… -- <cmd> [args]`, `codex mcp add <name> --url <u> [--bearer-token-env-var X]` | stdio, or remote with bearer |
| `npx [-y] pkg …`, `bunx`, `pnpm dlx`, `uvx pkg …`, `pipx run`, `node x.js`, `python -m x`, `docker run -i [--rm] [-e K[=V]]… image …` | stdio. For `docker`, each `-e K=V` is moved into env, never kept in argv |
| JSON: `{mcpServers:{…}}` (Claude Desktop, Cursor, Windsurf), `{servers:{…}}` and `{mcp:{servers:{…}}}` (VS Code), a bare `{name:{command…}}`, one server object | one item per server: `command`/`args`/`env`, or `url`/`serverUrl`/`httpUrl` + `headers` + `type` |
| Codex TOML `[mcp_servers.<name>]` | `codexToml.ts` moves to `shared/` with a new mode that keeps env and header values for the sealed fields only. The skills-share path keeps dropping them, as today |
| a bare `https://…` | remote (today's `url` path) |
| `npm i/install -g`, `pip install`, `pipx install`, `uv tool install`, `brew install` | cli |

- **The Windows `cmd /c` wrapper is unwrapped.** `"command":"cmd"` (or `cmd.exe`) with `"args":["/c", X, …rest]` (also
  `/C`, `/k`) becomes command `X` with args `rest`. Desktop Windows already starts npm's `.cmd` shims without cmd.exe
  (docs/decisions/20261124-windows-local-apps.md). A `cmd /c` whose rest holds any `COMMAND_REFUSED.windows`
  character, or a `powershell -Command …` line, is refused with the reason "this runs through a shell; paste the
  program and its arguments instead".
- **Reserved env names are refused**, item by item, with the name in the reason: `HOME`, `TMPDIR`, `PATH`, `SHELL`,
  `NODE_OPTIONS`, `LD_*`, `DYLD_*`, every `*_PROXY` and `NO_PROXY` in any case. The runner sets them, and a paste must
  not move the sandbox's home, path or proxy.
- **Secrets.** Every env value and header value is a secret. So is an argument that `findSecrets` flags, or one that
  follows a flag named `*key*|*token*|*secret*|*password*`: it becomes `{secret: NAME}` and is passed in env, never in
  argv. A `${VAR}`, `$VAR` or `<your-key>` placeholder becomes an empty secret field that the card asks for.
- **Hostile input** never hangs and never throws. The input is capped at 64 KB, with at most 20 items. A case is added
  to `tests/fuzz/cases.ts`.

### D2. One tool, `connect_service`, with `pasted`

- **The input.** `pasted` (≤ 64 KB) is the alternative to `url`. The AI passes the text the person pasted, or a
  config it read in a README. The prompt rule in `CONNECT_RULE` gets one sentence: "When the person pastes a command,
  config or install line to add, call connect_service with pasted; never run it with a shell."
- **Where secret values come from.** The server takes them only from the person's own recent messages in this chat
  (`ownRecentMessages`, `chat/typed-secrets.ts`). If a value in `pasted` is not in those messages, the card field is
  empty and the person fills it in. The values join the turn's redactor (`addTypedSecrets`) at once, so steps, audit
  lines and the answer show `[hidden]`. The person's message keeps what they wrote, as in Claude Code.
- **What the AI gets back.** Only the outcome, as today:
  - `{connected, name, status, tools}` for each item, or `{skipped}`
  - for `cli`: `{installed, programs}`
  - for an item the server cannot run: a reason in words, with no card

### D3. One card

The card is the existing `ConnectCard` with a `program` body. It shows:

- the exact command line, from `localCommandLines` (secrets shown as `••••`)
- where it runs ("On this computer" / "On the team server")
- who uses it: "Just me" / "Everyone". "Everyone" is shown only to an owner or admin, and the role is read again
  when Connect is pressed (as `connect-service.ts` does today)
- each secret as its own sealed field, filled from the message where D2 found it
- one line on what it can reach. Team server: "Runs on the team server, can reach the internet, cannot see team files."
- **Caution, one line.** "You didn't paste this. Trina found it on a page." It is shown for every card item that has
  no exact twin among the items parsed (with the same parser) from the person's own recent messages.
  - **The twin rule.** Exact twins have the same type, command and args (secret parts compared as positions, not
    values), the same env and header names (as sets), and the same URL (`normUrl`).
  - It is never a substring check. One changed argument or one extra env name shows the line.

A JSON block with several servers gives one card with one row per server and a tick box on each. Values are sealed
in the browser for `'integration.secret'` and go to `POST /api/turns/:id/connect`, never through `/answer`. After
Connect, `tools/list` runs and the tools come in the same answer (`refreshTools`, as for remote connections).

### D4. Always allow does not cover adding. Every later tool call follows the normal rules

- The add card stays outside Always allow (`always-allow.ts:10` does not change).
  - It is the equivalent of the person typing `claude mcp add`, which is itself the person's explicit consent.
  - Claude Code also asks once before it starts a new server from `.mcp.json`.
  - An "Always allow adding programs" would let any page the AI reads plant a program that runs with the team's
    secrets. That is the one case the owner's Rule A does not mean.
- Once a program is connected, its tools use the ordinary ask card, Always allow, the write rule and the per-tool
  switches, with no extra guard ("no stricter than the tool itself").

### D5. Where a stdio server runs

| Install type | Personal (any member) | Team (owner or admin) |
|---|---|---|
| Desktop app turn | **This computer** by default (today's local app: the relay, safeStorage, works only from that window). The card also offers **Team server** when the server can run programs | **Team server** only (a program on one computer cannot serve the team) |
| Web or phone turn, hosted (systemd template), office Mac (srt on Seatbelt), or self-host Docker (`MYCEL_DEV_ENV_SRT_DIRECT=1`) | Team server | Team server |
| Server with no srt installed (`srtProblem()` is not empty) | Computer only, from the desktop app. Elsewhere the AI says, without a card: "This server can't run programs; connect it from the desktop app, or ask whoever runs the server to install the dev environment" | refused with that reason |
| `docker run …` | Computer only (srt has no Docker and none is planned) | refused: "needs Docker; add it from the desktop app as your own" |

- **Self-host Docker (direct path): allowed.**
  - The direct system (`system.ts` `directSystem`) already holds each run's limits: nice and SCHED_IDLE, RLIMIT_NPROC,
    and a memory watch against the run's cap and the container's own limit. It also kills the whole tree when a run
    ends or goes over a limit.
  - The container is the outer boundary.
  - Refusing would leave self-hosters with no server programs, which is the most common self-host need. The only
    difference is the lower count cap in D6.
- **Desktop handover.** The card's Connect, pressed in the desktop window, opens the desktop app's existing "Connect
  this program?" window. That window gains the secret fields. The values are sealed with safeStorage and never go to
  the server, so the computer's own confirm stays the trust boundary (11-18 rule 4).
  - It counts as the card's second half, not a second card.
  - Pressed from a phone, the program waits and the confirm shows the next time that desktop app is open (today's
    `unconfirmed` path).

### D6. The team server runs it in srt, as a long-lived connector run

**The transport (new; PR-2).** srt runs today send stdout and stderr to files only ("never a pipe", `system.ts:24`),
with stdin ignored (`system.ts:202,254,470`). A connector run therefore talks over a socket bridge:

- **Inside the sandbox**, `/opt/trina/devenv/stdio-bridge` (a small Node script that `install-srt.sh` and
  `install-srt-mac.sh` install next to run-wrap; it runs on the node srt already uses) starts the program with pipes and listens on `127.0.0.1:<port>` in the
  run's own network.
  - It takes exactly one connection.
  - The first line on that connection must be a 32-byte token. A wrong token closes the connection, and the bridge
    exits.
  - After that it passes newline-delimited JSON-RPC both ways. The program's stderr goes to the run's stderr file.
- **Linux, systemd template:** the server reaches the port through the existing `mycel-sandbox port-forward` to a unix
  socket under `<base>/devenv/run/` (`system.ts:100-130`, the preview path). Port-forward already refuses srt's relay
  ports. No new root helper is added.
- **Office Mac / Mac team server (`system-mac.ts`, one localhost):** the bridge listens on the run slot's own port
  (`portBase + i + 1`), which srt-mac.mjs already allows. The server connects to `127.0.0.1:<that port>`, and the token
  keeps other runs and local users out.
- **Direct path (Docker):** the bridge is the same, and so is the token. The server connects to the run's port through
  the same forwarder where it works there, else straight to `127.0.0.1:<port>` in the container. PR-2 tests which one
  applies. srt's own network namespace on Linux makes the forwarder the expected one.
- **Who owns the files.** The run account (`devenv-run.service.in:21`) gets
  `<base>/connectors/<integrationId>/home` through `mycel-ctl devenv-acl`, which gains that folder kind (Linux ACLs;
  on macOS the slot accounts' ACL, as `writable` does today). The server account keeps ownership, so Remove deletes
  it.

**Files.** The connector's only writable folder is `<base>/connectors/<integrationId>/home` (HOME and TMPDIR; the npx
and uv caches and any login state survive). It can read `/usr`, `/opt/trina` and `/etc`. The rest of the base is
denied as for box runs: team folders, the DB, `secrets`, other connectors' homes. The same `settingsProblems` check
runs before each spawn.

**Network: the existing Full internet mode, as the owner decided.** It uses `SRT_PATHS.cliFull` (`full.mjs`,
`config.ts:22`) and `strictAllowlist: false` (`config.ts:312-320`). The box runs' `deniedDomains` (the team's own
host, other Trina hosts) and `deniedResolvedAddresses` (private, CGNAT, link-local and metadata `169.254.0.0/16`, ULA,
this VM's public IPs) still apply before the allow-all callback. The team's dev-environment network switch is for the
AI's commands and does not apply here.

**Secrets, stated as they are.**

- They are unsealed at spawn into the run's environment and never placed in argv.
- On the systemd path that environment goes through run-wrap's arguments file, `<base>/devenv/run/<runId>.args`
  (`unitArgs`, `config.ts:609-618`; written in `system.ts:196-198`). That file is mode 0600, inside the denied base,
  and deleted by run-wrap as soon as it has read it. On the direct and Mac paths the environment goes to the spawn.
- The program's raw stderr lands in the run's stderr file (0600, in the denied base). The server reads it only
  through the connection's redactor (`hide.ts`, `redact.ts`) and keeps a tail of 64 KB at most. The file is removed
  when the run ends, on Remove, and at the start-up sweep.
- srt's own pid namespace keeps the environment out of the AI's box runs. The attack suite checks the args file is
  gone once the program is up (PR-2).

**Lifecycle.**

- **Start:** on Connect (for `tools/list`), then at the first call after a stop.
- **Stop:** after 15 minutes with no call, on Turn off or Remove, and when the team's switch goes off.
- **Crash:** the server starts it again at the next call. Three crashes in 10 minutes set the row to "needs a look",
  with the redacted stderr tail.
- **Server restart:** the processes are gone and come back lazily. A start-up sweep stops any leftover
  `trina-dev-conn-*` unit and removes its run files.

**Limits.** Connector runs share the devenv slice with the AI's box runs, so they get a share of that slice, not a
fixed sum.

- **Memory.** Each program gets 768 MB (`MemoryMax`; 256 MB until 2026-12-06: an idle run of srt, the bridge and a
  probe program already used about 216 MB on the Docker path, so a real `npx <server>` was killed mid-call), with
  `TasksMax` 128 and `CPUQuota` 50 %. All connector runs
  together may use at most 25 % of the slice's memory (the plan's slice cap; on the direct path, of the container's
  limit; with neither, of the VM's).
- **Count.** The cap is `floor(that budget / 768 MB)`, with at least 1 and at most 6; the direct path is capped at 2.
  A server whose budget holds no program (under 3 GB of slice, container or VM memory) still runs one: its own 768 MB
  limit bounds it and it stops after 15 idle minutes (one program beats none; the coordinator's call of 2026-12-06). A
  second program starts only when it fits in the 25 % budget; on such a server it waits for the one that is working
  (`no_room`: "this server has memory for only one program at a time …").
- **When the cap is reached,** the least recently used program with **no call in flight** is stopped. If every one has
  a call in flight, the new start is refused for now: "too many programs are working; try again in a minute".
- An admin may raise the per-program memory in Team settings › Programs as connectors, within the same 25 % budget.

**Concurrency.** There is one process per connection. Calls from several members of a team connection share it,
with JSON-RPC ids multiplexed and at most 4 calls running at once per process.

**Engines.** The API engine, the Claude Code login engine and Codex all see it with no per-engine work. A connection
becomes `my_<slug>__*` / `team_<slug>__*` tools (`connections/tools.ts`), and those already reach Claude Code through
`--mcp-config` (`engine/claude.ts`) and Codex through `mcp_servers.team` (`engine/codex.ts:204`).

**Who gets it.**

- A team program follows its access list (everyone, groups or people) like any team MCP connection: every allowed
  member's turns, scheduled runs, sub-agents, and shared or project chats under today's shared-chat card rules.
- A personal program on the server behaves like any personal MCP connection, including the owner's scheduled runs,
  phone and web.
- The desktop-window-only rule stays for "This computer" programs.

### D7. Storage, with no migration planned

- `LocalAppSpec` gains `runsOn: 'computer' | 'server'` (`computer` when missing, so old rows are unchanged) and
  `{secret: NAME}` argument parts.
  - The spec stays in the JSON column `local_app`.
  - For the server, values are a sealed JSON map in `secret_enc`.
- `store.ts` changes in three places:
  - `offByTeam` (`:208`) also turns off team rows with `runsOn = 'server'` when the switch is off.
  - `mayUse` (`:224`) allows `scope = 'team'` with access-list rules only when `runsOn = 'server'`; a computer program
    stays owner-only.
  - The team-row filter at `:313` (`!r.local_app`) becomes "not a computer program".
- If a PR does need a column, it takes the next free number in `server/migrations/` on dev at that time (today the
  highest is `708`, so `709`).

### D8. CLI installs on hosted: personal only

This is kept small: no new connector kind, no team-wide install, and it runs in a box run with the registry network.

- `npm i -g` installs with `npm_config_prefix=$HOME/.local`, and `pip`, `pipx` and `uv tool` use `--user` (or
  `UV_TOOL_DIR`) under the person's existing `<base>/devenv/home/<id>`.
- **PATH order.** `$HOME/.local/bin` is added at the **end** of the box run's PATH (`srt/config.ts:539`). It comes
  after the devenv bin (the git-guard wrapper), node and python, so nothing a person installs can shadow `git` or
  the runtimes.
- It needs the dev environment for that person (`mayUseDevEnv`). Through `connect_service` the card from D3 shows the
  install line, "Just me" only. Typed as a command, it is a normal `box_shell` call.
- **`brew` and apt** on a team server get the answer "system programs come from the server's package list; ask whoever
  runs the server". `scripts/system/packages.json` stays the only list. On the desktop, `brew install` runs in the
  person's own terminal, with today's terminal Always allow.

### D9. Settings, and what members see

- **Settings › Connectors** lists the new entries as connector rows like any other. The badge reads "On this
  computer" or "On the team server". The row shows the command line, its state words (connected, needs a look,
  stopped), **Turn off** (the existing per-connection switch: stops the process and offers no tools) and **Remove**
  (stops it, deletes its home and its sealed values).
- **What a member sees for a team program:** its name, its tools, the badge "On the team server", and the command line
  with every secret as `••••`. They get no Turn off for the team and no Remove, as for other team connections; their
  own tool switches work as for any team connection.
- **Admin › Connected apps** lists team programs with the same row, including Stop/Restart and the redacted stderr
  tail when the row says "needs a look".
- **Add custom connector** gets a third choice, "On the team server", and a "Paste a command or config" box that uses
  the same parser and opens the same card.
- **One team switch, renamed (owner decision).** "Apps on your computer" (`localApps`) becomes **"Programs as
  connectors"** and covers both places: the setting key stays, and only the label and its help change in every app
  language.
- The settled names do not change: "AI providers" and "Trina AX MCP" are not touched.

### D10. The decision file

PR-3 adds `docs/decisions/<YYYYMMDD>-paste-connect.md` with the title "Paste a command and Trina connects it: the AI's
card may add a program, on the computer or the team server". Its header lines:

- `Status: accepted`
- `Supersedes: [Apps on your own computer as connectors](20261118-local-app-connectors.md)`, rule 1 ("the AI's
  connect card can never create one") and rule 3 ("personal only") for server programs

It records D1 to D9 and the owner's two calls of 2026-12-06: open internet minus private, metadata and own-host
addresses; one switch named "Programs as connectors". The same PR changes the 11-18 file's `- Status:` line to
"accepted (rules 1 and 3 superseded by …paste-connect.md for the AI card and team-server programs)".
`docs/DECISIONS.md` is not edited.

## Steps (PR split, in order)

1. **PR-1: the parser** (semver none; no behaviour yet).
   - Files: `shared/src/connect/paste.ts`; `codexToml.ts` moved to `shared/src/connect/codex-toml.ts` with a
     re-export from `web/src/lib`.
   - Tests: `tests/unit/paste-parse.test.ts` covers
     - every form in D1 and flag orders
     - Windows paths, and `cmd /c npx …` unwrapped, `cmd /c … & …` and `powershell -Command` refused
     - reserved env names refused
     - a secret lifted out of argv
     - `${VAR}`
     - a multi-server JSON block
     - refused shell syntax

     Also a case in `tests/fuzz/cases.ts`, and the codex-toml tests stay green.
2. **PR-2: the stdio bridge for srt runs** (patch; nothing uses it yet).
   - Files:
     - `scripts/dev-env/srt/stdio-bridge.mjs` and its install line in `install-srt.sh` / `install-srt-mac.sh`
     - `server/src/devenv/srt/stdio.ts` (start a run in connector profile, connect through the forwarder or the Mac
       port, the token handshake, line framing)
     - a connector profile in `config.ts` (Full internet, own home, no team folders, limits)
     - `mycel-ctl devenv-acl` for `connectors/<id>/home` (`native/cmd/mycel-ctl`)
     - the start-up sweep
   - Tests:
     - `tests/unit/srt-stdio.test.ts`, with fake systems for the template, Mac and direct paths: handshake, wrong token
       closes, framing of 1 MB lines, stop, crash
     - `tests/linux/srt-attack.ts`, new lines: a connector run cannot read team folders, the DB, `secrets` or another
       connector's home; cannot reach `169.254.169.254`, the server's loopback or a private address; can reach a
       public host; another run cannot connect to its bridge without the token; the `.args` file is gone once the
       program is up
     - `native/cmd/mycel-ctl` Go test for the new ACL kind
     - the Mac check in `tests/macos/` on the office-Mac runner
3. **PR-3: programs on the team server, store and scope** (minor).
   - Files:
     - `server/src/integrations/connections/stdio-srt.ts` (the `McpClient` `send` over PR-2, process registry, idle
       stop, crash rule, budget cap)
     - `local.ts` and `service.ts`
     - `store.ts`: `offByTeam` and `mayUse` (`:208-224`) and the `:313` local_app filter
     - `shared/src/api/local-apps.ts` (`runsOn`, secret arguments)
     - the decision file, INTEGRATIONS.md "Programs on the team server", the CONNECTIONS.md row,
       `changes/paste-connect-server.md`
   - Back-pressure (review N3 of #1157): PR-2's `ConnectorRun.send()` writes to the socket with no bound; the client
     caps what waits (at most 4 calls running per process, a bounded queue behind them, `sock.write`'s return and
     `drain` respected), so a stuck program cannot make the server buffer without limit.
   - Unit tests: `tests/unit/connector-srt.test.ts`: start, idle stop, crash and restart, needs-a-look after 3
     crashes, the budget cap, no stop while a call is in flight, team access, a stuck program's queue stays bounded.
   - Security tests: `tests/security/connector-srt.test.ts`:
     - a member's team scope is refused at Connect time
     - a secret is absent from argv, the step, the audit, the stderr tail and the realtime events
     - a personal program is not usable by another member
     - Turn off and switch off stop the process
4. **PR-4: `uv` in `packages.json`** (patch; root update, its own PR).
   - Files: a pinned `uv` artifact with a sha256 per platform, in the srt group (Linux) and the Mac srt group.
   - Tests: `tests/unit/system-packages.test.ts`, plus the image build in CI.
5. **PR-5: the card** (minor).
   - Files:
     - `connect-service.ts` (`pasted`, the twin rule)
     - `prompt.ts` `CONNECT_RULE`
     - the web connect card's program body
     - `desktop/src/main/local-apps.ts` (the confirm window with secret fields, the handover)
     - i18n in every app language, with `en.ts` as the source
     - `changes/paste-connect.md`, INTEGRATIONS.md "Connecting from a chat"
   - Tests:
     - `tests/unit/connect-service-paste.test.ts`: the secret source rule; the twin rule (an exact twin shows no
       caution, one changed arg or one extra env name shows it); the admin re-check; the outcome shape
     - `tests/security/connect-paste-secrets.test.ts`
     - `desktop/e2e/local-apps.spec.ts`: paste → card → confirm with a value → tool runs
6. **PR-6: Settings** (patch).
   - Files: the Connectors rows and the member view of team programs; Admin › Connected apps with Stop/Restart and the
     stderr tail; the "Paste a command or config" box; the switch label "Programs as connectors"; CONNECTIONS.md
     "Where the surfaces are".
   - Tests: web e2e for add, turn off and remove, and for a member's view of a team program, at 1440 and 390 px, both
     themes, owner and member; `bun run check:i18n`.
7. **PR-7: personal CLI installs** (patch).
   - Files: `srt/config.ts` (`npm_config_prefix`, `$HOME/.local/bin` last on PATH); `cli` items in
     `connect-service.ts`; INTEGRATIONS.md.
   - Tests: `tests/unit/dev-env-srt.test.ts` (PATH order: devenv bin first, `.local/bin` last), and one attack line: a
     program named `git` in `.local/bin` does not run in place of the wrapper.

**End to end, on real installs, walking the exact click path.**

- **macOS desktop:** in a desktop chat, paste `npx -y @playwright/mcp@latest` with "붙여줘". Card, then confirm, then
  `browser_navigate` works in the same answer.
- **Windows desktop** (the QA PC): the same, plus a pasted JSON block with `"command":"cmd","args":["/c","npx",…]`.
- **Linux desktop** (AppImage): the same.
- **Hosted Linux** (qa.trina.app, test data only), from the web with a test key:
  - a member pastes `{"mcpServers":{"everything":{"command":"npx","args":["-y","@modelcontextprotocol/server-everything"],"env":{"K":"v"}}}}`
  - an admin adds the same for the team, and a second member uses it and sees the command with `••••`
  - each once on the Claude Code login engine, once on the API engine and once on Codex
  - a scheduled run uses the team program
  - `npm i -g cowsay` works in the next command
- **Office Mac team server** (srt on Seatbelt, `system-mac.ts`): the hosted case, once.
- **Self-host Docker** (`MYCEL_DEV_ENV_SRT_DIRECT=1`): the hosted case, once, in the CI Docker job.

## Risks

- **A malicious pasted command.** This is handled by one clear card that shows the exact command, where it runs and
  what it reaches, plus the caution line under the exact twin rule. Behind that:
  - nothing runs without that press
  - no shell
  - on the server, srt with no team files and no private, metadata or own-host network, so the worst case is the
    team's own secrets for that program and outbound internet access
  - nothing more is added
- **A member pasting into team scope.** "Everyone" is not offered, and the role is re-read when Connect is pressed (a
  409 otherwise), as remote team cards work today.
- **Secret leaks.**
  - Values come only from the person's messages or the card's sealed fields, and join the turn's redactor before any
    step is written. They never go into argv.
  - Two files hold them for a moment: the `.args` file (0600, deleted by run-wrap on read) and raw stderr (0600, read
    only through the redactor, removed at the end).
  - The PR-3 and PR-5 security tests check every sink by name, and PR-2's attack line checks the `.args` file is gone.
- **Load on small team servers.** Connector runs get 25 % of the devenv slice at most, are capped by count, stop when
  idle, and are never stopped with a call in flight. The AI's box runs keep the rest.
- **A new socket into the sandbox.** It is token-gated, takes one connection only, and uses the same forwarder as
  preview.
- **Migration:** none planned (D7).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs` (decisions, changes), `bun run check:prepush`, the
area unit tests above, `tests/security`, the Linux srt attack suite in CI's Docker job, the macOS srt check, desktop
e2e, the web e2e for PR-5 and PR-6, and the end-to-end list above.

## Result

Filled in at the end.
