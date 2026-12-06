# Paste an MCP command, config or CLI line into a chat and Trina connects it

- Date (UTC): 2026-12-06 08:34
- Branch: `feat/paste-mcp-command-connect` (plan only; the build goes in PR-1 to PR-5 below, each its own branch)
- Status: draft
- Where: `shared/` (parser), `server/` (runner, tool, store), `web/` (card, Settings), `desktop/` (confirm). Why: the
  owner's ask of 2026-12-06 (see docs/REPOSITORY-RULES.md)
- Version impact: minor. A new way to connect: programs that run on the team server, team-wide programs, and a
  `pasted` input for `connect_service`. Nothing is removed.

## Goal

A person pastes `npx -y @playwright/mcp`, a `claude mcp add …` line, a Claude Desktop `mcpServers` block or an
`npm i -g` line into a chat and says "add this" ("붙여줘"). The AI shows one card and the person presses Connect. The
tools work in the same answer, the way `claude mcp add` works in Claude Code (the floor). An admin can add it for the
whole team. A member adds it for themselves.

Today `connect_service` takes only a remote https address. Programs (stdio) exist only on the desktop, added by hand,
and the AI's card may never create one (docs/decisions/20261118-local-app-connectors.md rule 1). Hosted and Docker
teams have no stdio MCP at all.

## Scope

In: one parser for every pasted form. `connect_service` gets `pasted`. One card. stdio servers run on the person's
computer (desktop) or on the team server (srt). Team scope for admins. Per-person and team-wide `npm`/`pip` CLI
installs on hosted. Settings rows. The decision file and the docs.

Out (later): per-member keys for one team program (a template of a program); team folders inside a connector's
sandbox (filesystem MCP servers see only their own home in v1); `docker run` on a team server; `brew` on a team
server; Claude Code's `--scope project` `.mcp.json` files.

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

- **Secrets.** Every env value and header value is a secret. So is an argument that `findSecrets` flags, or one that
  follows a flag named `*key*|*token*|*secret*|*password*`: it becomes `{secret: NAME}` and is passed in env, never in
  argv. A `${VAR}`, `$VAR` or `<your-key>` placeholder becomes an empty secret field that the card asks for.
- **Hostile input** never hangs and never throws. The input is capped at 64 KB, with at most 20 items. The unit fuzz
  test reuses the codexToml rules.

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
- **Caution, one line.** It is shown when the command is not in the person's own messages (for example the AI got it
  from a web page): "You didn't paste this. Trina found it on a page."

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
| Web or phone turn, hosted or self-host with srt | Team server | Team server |
| Server without srt (Docker image built without `--srt`, `srtProblem()` is not empty) | Computer only, from the desktop app. Elsewhere the AI says, without a card: "This server can't run programs; connect it from the desktop app, or ask whoever runs the server to install the dev environment" | refused with that reason |
| `docker run …` | Computer only (srt has no Docker and none is planned) | refused: "needs Docker; add it from the desktop app as your own" |

- **Desktop handover.** The card's Connect, pressed in the desktop window, opens the desktop app's existing "Connect
  this program?" window. That window gains the secret fields. The values are sealed with safeStorage and never go to
  the server, so the computer's own confirm stays the trust boundary (11-18 rule 4).
  - It counts as the card's second half, not a second card.
  - Pressed from a phone, the program waits and the confirm shows the next time that desktop app is open (today's
    `unconfirmed` path).

### D6. The team server runs it in srt, as a long-lived connector run

The transport is `server/src/integrations/connections/stdio-srt.ts`. It is a `send` for `McpClient`
(`connections/mcp.ts:127`), the same hook Google apps use. It pipes JSON-RPC lines into an srt process's stdin and
out of its stdout. It reuses `devenv/srt/runner.ts`, `config.ts` and the systemd scope, and does not add a new
sandbox.

- **Files.** Its only writable folder is `<base>/connectors/<integrationId>/home` (HOME and TMPDIR; the npx and uv
  caches and any login state survive). It can read `/usr`, `/opt/trina` and `/etc`. The rest of the base is denied as
  for box runs: team folders, the DB, `secrets`, other connectors' homes. The same `settingsProblems` check runs
  before each spawn.
- **Network.**
  - It gets the public internet through srt's proxy, using the box runs' `deniedDomains` (the team's host, other
    Trina hosts) and `deniedResolvedAddresses` (private, CGNAT, link-local and metadata `169.254.0.0/16`, ULA, this
    VM's public IPs) with `strictAllowlist: false`.
  - The team's dev-environment network switch is for the AI's commands and does not apply here.
  - PR-2 checks this srt mode first. If it does not exist, the fallback is the package registries, the hosts named in
    the paste, and an "Allowed sites" line on the card.
- **Secrets.** They are unsealed at spawn and passed only in the explicit environment the runner builds (never in
  argv, a file or `process.env`). srt's own pid namespace keeps them out of the AI's box runs.
  - stderr goes through the connection's redactor (`hide.ts`, `redact.ts`) into a log tail of 64 KB at most.
- **Lifecycle.**
  - **Start:** on Connect (for `tools/list`), then at the first call after a stop.
  - **Stop:** after 15 minutes with no call, on Turn off or Remove, and when the team's switch goes off.
  - **Crash:** the server starts it again at the next call. Three crashes in 10 minutes set the row to "needs a look",
    with the redacted stderr tail.
  - **Server restart:** the processes are gone and come back lazily. A start-up sweep stops any leftover
    `trina-conn-*` scope.
- **Limits.** It runs in its own scope in the devenv slice: `MemoryMax` 512 MB, `TasksMax` 128 and a low CPU weight,
  with no time limit. At most 8 live connector processes per team (config `MYCEL_CONNECTOR_MAX`). Past that, the
  least recently used one stops.
- **Concurrency.** There is one process per connection. Calls from several members of a team connection share it,
  with JSON-RPC ids multiplexed and at most 4 calls running at once per process.
- **Engines.** The API engine, the Claude Code login engine and Codex all see it with no per-engine work. A connection
  becomes `my_<slug>__*` / `team_<slug>__*` tools (`connections/tools.ts`), and those already reach Claude Code
  through `--mcp-config` (`engine/claude.ts`) and Codex through `mcp_servers.team` (`engine/codex.ts:204`). The
  desktop local engine keeps refusing the person's own Claude Code servers (`local-engine.ts:184`) and gets these
  through the team MCP.
- **Who gets it.**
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
- `store.ts mayUse` and `offByTeam` allow `scope = 'team'` only when `runsOn = 'server'`. A computer program stays
  personal-only.
- If PR-2 does need a column, it takes the next free number in `server/migrations/` on dev at that time (today the
  highest is `708`, so `709`).

### D8. CLI installs on hosted

This is kept small: no new connector kind, and it runs in a box run with the registry network.

- **Personal (any member).** `npm i -g` installs with `npm_config_prefix=$HOME/.local`, and `pip`, `pipx` and
  `uv tool` use `--user` (or `UV_TOOL_DIR`) under the person's existing `<base>/devenv/home/<id>`. PR-5 adds
  `$HOME/.local/bin` to the box run's PATH (`srt/config.ts:539`), so the program works in the next command.
  - It needs the dev environment for that person (`mayUseDevEnv`).
  - Running it is a normal `box_shell` command, with no card. The card from D3 appears only when the paste came
    through `connect_service`.
- **Team (admin).** The card installs into `<base>/devenv/team-tools/{npm,pip}`, which is mounted read-only in every
  run and comes last on PATH. Only this card's install run may write there.
- **`brew` and apt** on a team server get the answer "system programs come from the server's package list; ask whoever
  runs the server". `scripts/system/packages.json` stays the only list. On the desktop, `brew install` runs in the
  person's own terminal, with today's terminal Always allow.
- **PR-2 adds `uv`** (pinned, with a sha256 per platform) to `packages.json`'s srt group, so `uvx` servers run. This
  is a root update and goes in its own commit.

### D9. Settings

- **Settings › Connectors** lists the new entries as connector rows like any other. The badge reads "On this
  computer" or "On the team server". The row shows the command line, its state words (connected, needs a look,
  stopped), **Turn off** (the existing per-connection switch: stops the process and offers no tools) and **Remove**
  (stops it, deletes its home and its sealed values).
- **Admin › Connected apps** lists team programs with the same row.
- **Add custom connector** gets a third choice, "On the team server", and a "Paste a command or config" box that uses
  the same parser and opens the same card.
- **The existing team switch.** "Apps on your computer" (`localApps`) is renamed "Programs as connectors" and covers
  both places, so there is one switch.
- The settled names do not change: "AI providers" and "Trina AX MCP" are not touched.

### D10. The decision file

PR-2 adds `docs/decisions/<YYYYMMDD>-paste-connect.md` with the title "Paste a command and Trina connects it: the AI's
card may add a program, on the computer or the team server". Its header lines:

- `Status: accepted`
- `Supersedes: [Apps on your own computer as connectors](20261118-local-app-connectors.md)`, rule 1 ("the AI's
  connect card can never create one") and rule 3 ("personal only") for server programs

It records D1 to D9. The same PR changes the 11-18 file's `- Status:` line to "accepted (rules 1 and 3 superseded by
…paste-connect.md for the AI card and team-server programs)". `docs/DECISIONS.md` is not edited.

## Steps (PR split, in order)

1. **PR-1: the parser** (patch, no behaviour yet).
   - Files: `shared/src/connect/paste.ts`; `codexToml.ts` moved to `shared/src/connect/codex-toml.ts` with a
     re-export from `web/src/lib`.
   - Tests:
     - `tests/unit/paste-parse.test.ts`: every form in D1, flag orders, Windows paths, a secret lifted out of argv,
       `${VAR}`, a multi-server JSON block, refused shell syntax
     - a case in `tests/fuzz/cases.ts`
     - the codex-toml tests still green
2. **PR-2: programs on the team server** (minor).
   - Files: `server/src/integrations/connections/stdio-srt.ts`; changes to `local.ts`, `store.ts` and `service.ts`;
     `shared/src/api/local-apps.ts` (`runsOn`, secret arguments); `devenv/srt/config.ts` (the connector profile);
     `uv` in `packages.json`; the decision file; INTEGRATIONS.md "Programs on the team server"; the CONNECTIONS.md
     row; `changes/paste-connect-server.md`.
   - Unit tests: `tests/unit/connector-srt.test.ts`, with a fake srt system: start, idle stop, crash and restart,
     needs-a-look after 3 crashes, the cap of 8, team access, secrets only in env.
   - Security tests: `tests/security/connector-srt.test.ts`. A member's team scope is refused at Connect time. A
     secret is absent from argv, the step, the audit, the log tail and the realtime events. A personal program is not
     usable by another member.
   - Linux attack suite: `tests/linux/srt-attack.ts` gets new lines. A connector run cannot read team folders, the
     DB or another connector's home, and cannot reach `169.254.169.254`, the server's loopback or a private address.
3. **PR-3: the card** (minor).
   - Files: `connect-service.ts` (`pasted`); `prompt.ts` `CONNECT_RULE`; the web connect card's program body;
     `desktop/src/main/local-apps.ts` (the confirm window with secret fields, the handover); i18n in every app
     language, with `en.ts` as the source; `changes/paste-connect.md`; INTEGRATIONS.md "Connecting from a chat".
   - Tests: `tests/unit/connect-service-paste.test.ts` (the secret source rule, the caution line, admin re-check,
     outcome shape); `tests/security/connect-paste-secrets.test.ts`; `desktop/e2e/local-apps.spec.ts` (paste →
     card → confirm with a value → tool runs).
4. **PR-4: Settings** (patch).
   - Files: Connectors rows, Admin › Connected apps, the "Paste a command or config" box, the renamed switch,
     CONNECTIONS.md "Where the surfaces are".
   - Tests: web e2e for add, turn off and remove, at 1440 and 390 px, both themes, owner and member.
5. **PR-5: CLI installs** (patch).
   - Files: `srt/config.ts` (PATH, `team-tools` mount); `cli` items in `connect-service.ts`; INTEGRATIONS.md.
   - Tests: `tests/unit/dev-env-srt.test.ts` (PATH, read-only team-tools), plus one attack line: a box run cannot
     write `team-tools`.

**End to end, on real installs, walking the exact click path.**

- **macOS desktop:** in a desktop chat, paste `npx -y @playwright/mcp@latest` with "붙여줘". Card, then confirm, then
  `browser_navigate` works in the same answer.
- **Windows desktop** (the QA PC): the same, plus a pasted JSON block with `npx.cmd`.
- **Linux desktop** (AppImage): the same.
- **Hosted Linux** (qa.trina.app, test data only), from the web with a test key:
  - a member pastes `{"mcpServers":{"everything":{"command":"npx","args":["-y","@modelcontextprotocol/server-everything"],"env":{"K":"v"}}}}`
  - an admin adds the same for the team, and a second member uses it
  - each once on the Claude Code login engine, once on the API engine and once on Codex
  - a scheduled run uses the team program
  - `npm i -g cowsay` works in the next command
- **Office Mac team server** (srt on Seatbelt, `system-office.ts`): the hosted case, once.

## Risks

- **A malicious pasted command.** This is handled by one clear card that shows the exact command, where it runs and
  what it reaches, plus the caution line when it did not come from the person. Behind that:
  - nothing runs without that press
  - no shell
  - on the server, srt with no team files and no private network, so the worst case is the team's own secrets for
    that program and outbound internet access
  - nothing more is added
- **A member pasting into team scope.** "Everyone" is not offered, and the role is re-read when Connect is pressed (a
  409 otherwise), as remote team cards work today.
- **Secret leaks.** Values come only from the person's messages or the card's sealed fields. They join the turn's
  redactor before any step is written, never go into argv or `pasted`-derived step labels, and are redacted from
  stderr. The PR-2 and PR-3 security tests check every sink by name.
- **Load on small team servers.** The 512 MB per process, the cap of 8 and the idle stop handle it. A team on Starter
  size with many programs sees older ones stop, not the server swap.
- **srt's open network mode might not exist.** PR-2 checks it first, and the fallback is in D6.
- **Migration:** none planned (D7).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs` (decisions, changes), `bun run check:prepush`, the
area unit tests above, `tests/security`, the Linux srt attack suite in CI's Docker job, the web e2e for PR-3 and PR-4,
desktop e2e, and the end-to-end list above.

## Result

Filled in at the end.
