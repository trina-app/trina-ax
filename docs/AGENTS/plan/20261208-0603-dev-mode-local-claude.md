# Local Claude Code: a private folder chat runs the person's own `claude`, on the team's AI

- Date (UTC): 2026-12-08 06:03
- Branch: `feat/dev-mode-local-claude`
- Status: draft
- Where: `server/` (engine switch, dev proxy route and token family, the `local-claude` turn that receives events),
  `desktop/` (runner, loopback forwarder, approval cards, checkpoints), `shared/` (engine id, bridge and event types),
  `web/` (engine picker entry, permission mode, diff and rollback on steps). Why: the team works in Trina every day,
  including code, and today the agent edits a laptop folder through one-line `terminal_run` cards and `sed`, so
  developers leave for other tools (see docs/REPOSITORY-RULES.md)
- Version impact: minor, because it adds a new engine that is off by default; nothing changes while it is off

## Goal

In a private chat linked to a folder, a developer picks **Local Claude Code** in the engine menu. Their message runs
the stock `claude` program installed on their own computer, in that folder, with its full tools (Read, Edit, Write,
Bash, Grep) and the folder's `CLAUDE.md`. The model calls go through the team's model proxy, so nobody needs a Claude
login of their own and the team keeps usage per person and the off switch. The turn shows in the normal Trina chat:
text, tool steps, approvals, and per turn a diff with a rollback button.

People who are not developers see nothing new: the engine is off by default in Admin › Engines, and even when on it is
offered only in the desktop app, in a private chat with a linked folder, on a computer where `claude` is installed.
There is no separate "dev mode" setting (owner, 2026-12-08: "knpa harus ada dev mode? langsung aja").

## Scope

In:
- Engine id `local-claude` ("Local Claude Code"), one more row in the existing engine switches (`engines.enabled`,
  Admin › Engines), **default off** on every server; we turn it on for the QA team and our own. Off hides the engine and
  refuses its routes. Engine id `local-claude` is offered only in a private chat sent from the desktop app, with a linked folder, not for
  guests, confidential or restricted chats, rooms, Slack, schedules or sub-agents (the same gate as `terminalOff()`).
- **Dev proxy:** a new token family `dev` (per turn, per person, short lifetime, revoked on Stop and at turn end) and a
  route on the app's own HTTP server, `POST /api/dev-proxy/v1/messages` (and `count_tokens`), that runs the same
  admit, budget and usage code as the model proxy, without the engine peer check and without the `mcp__team__*`
  tool-name lockdown. The real key or subscription stays on the server.
- **Desktop runner:** finds `claude` as the Chrome local engines do, starts it in the linked folder with
  `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages`, the folder's own
  settings and `CLAUDE.md`, and `ANTHROPIC_BASE_URL` set to a **loopback forwarder** in the app's main process. The
  forwarder listens on 127.0.0.1 with a random port and a per-run secret path, and sends each request to the dev proxy
  route through the team session (`session.fetch`, `/api/` only). The token never lands in the environment, argv or
  disk.
- **Turn transport:** the server starts the turn and sends `devagent.run` to the window that sent it (the existing
  `browser.call` relay). The desktop sends stream-json lines back in batches; the server parses them with the existing
  `ClaudeStreamParser` and feeds `TurnExec.onEvent`, so storage, history, deltas and steps work as for the server
  engine. Stop on the page kills the process group. The CLI session id is kept per chat for `--resume`.
- **Approvals:** three modes per chat, chosen in the composer: **Ask** (default: every Bash, Edit and Write asks),
  **Auto-edit** (edits in the folder run, Bash asks), **Full access** (nothing asks; needs a second confirm). The ask
  goes through `--permission-prompt-tool` to a small MCP tool the desktop app serves to that run; the desktop sends it to
  the server, and the card shows **in the chat** (Allow, Always allow, Deny; the Always is the person's own in all their Local Claude Code chats, the one
  Always of 20261123-one-always-allow), like Claude Code and T3.
  The answer goes back the same way. This accepts the same server-trust risk as Auto mode
  (`20261206-terminal-auto-mode.md`): a compromised team page could answer a card.
- **Checkpoints:** before each turn the desktop writes the folder's working tree to a hidden git ref
  (`refs/mycel/checkpoints/<chat>/<n>`, temporary index, `write-tree`, `commit-tree`, `update-ref`). After the turn
  the step list gets a "Changes" step with the diff stat; the desktop shows the full diff. **Rollback** restores the
  folder to the checkpoint and cuts the CLI session back to the matching message (a forked session from that point;
  the exact CLI flag is checked in step 5, the visible flags today are `--resume` and `--fork-session`). Folders that are not git repositories
  run without checkpoints and say so.
- Audit: one `ai.devmode` row per turn (person, chat, mode, tool counts, files changed count; no content).

Out (later):
- Codex as a local engine, mid-turn steering, background turns, several turns at once per folder.
- Git and PR views (branch, commit, PR, CI).
- Store builds (no terminal there), Windows and Linux on the first PR set if the runner needs more than the Chrome
  local engines already handle.

## Steps

Shipped as stacked PRs into `dev`, each green on its own:

1. **Docs.** This plan, and decision `docs/decisions/20261208-dev-mode-local-claude.md`. It narrows, for this engine only, `20261129-chrome-local-engines.md` (no Trina token to a local CLI) and
   `20261130-desktop-terminal-ai.md` (every command approved on a card).
2. **Server:** engine id `local-claude` in `shared/src/api/common.ts` and in `enginesEnabled` (default off; no
   migration), the `dev` token family and `/api/dev-proxy/*`, the `local-claude` branch in
   `TurnExec.execute` that dispatches `devagent.run` and ingests events, Stop, audit. The approval card events. Admin row in
   `web/src/pages/admin/Engines.tsx`.
   As built (server PR): wire types in `shared/src/api/dev-agent.ts`; the turn in `server/src/chat/turn.ts`
   `runLocalClaude` with `server/src/chat/dev-agent.ts` (gate `devAgentOff`, `DevAgentRun`, audit `ai.devmode`); routes
   in `server/src/routes/dev-agent.ts`; the Claude path's forwarding moved to `server/src/proxy/anthropic-forward.ts`
   and shared by the engine proxy and the dev route. Changed from the first sketch:
   - `POST .../ask` waits at most 50 s per request and answers `pending` (the relay gives a request 100 s to its head
     and the app server's idle limit is 120 s); the app asks again with the same `askId`. 10 minutes in all, then no.
   - The card is `Step.approval` on the call's own step (by `toolUseId`), not a new message type or `turn.request`.
   - The chat's mode is a row of `chat_card_approvals` (kind `devagent_mode`): no migration, gone with the chat. A new
     session of the chat (an edited first message) clears it, so the mode goes back to Ask. The person's "Always allow"
     rules are `card_always_allow` rows (kind `devagent:<rule>`, no migration): in all their Local Claude Code chats,
     listed and removable in Settings › 트리나에게 허용한 것 (`/api/ai-allowances`, id `devagent:<hash>`), ignored and
     not offered (`Step.approval.noAlways`) while the team's "Always allow" switch is off.
   - The dev token (`mdv_…`, family `dev` in `proxy_tokens.family`) goes to the app in `devagent.run`'s args through the
     page (the browser.call relay); the page can call `/api/` with the session anyway, so this adds no reach.
   - One AI connection per run (no switch to another account mid-run: the CLI keeps its session); a refused or limited
     account ends the run (`devagent.stop`).
   - The CLI gets the person's typed message only (no attachments, no earlier history for a fresh session); it resumes
     its own session (`--resume`) when the chat's last answer was its own.
   - `GET /api/engines` lists the engine with `local: true`; the web store leaves it out until step 4, and the desktop
     app refuses the two calls until step 3 (it reports no pane version 7 yet).
3. **Desktop:** runner and forwarder (`desktop/src/main/dev-agent.ts`), the permission MCP tool, bridge version gate,
   Stop.
   As built (desktop PR): pure parts in `desktop/src/common/dev-agent.ts`; the folder from `TerminalHost.chatFolder`
   (the chat's linked folder, refused like terminal_files' folder, never asked for); team HTTP through
   `AppWindow.devAgentHttp` (fixed to the team and address the run started on). Checked with the installed CLI 2.1.339
   against a fake proxy: `ANTHROPIC_API_KEY=dummy-local` with `ANTHROPIC_BASE_URL` skips the sign-in;
   `--permission-mode` takes `default`, `acceptEdits`, `bypassPermissions` (no extra flag for bypass).
   - The permission prompt tool is an MCP server over HTTP on the same loopback server (`/<secret>/mcp`), named in an
     `--mcp-config` file of mode 0600 under the app's data (deleted at the end), so the secret path is not in argv;
     tools/call answers as an event stream with a comment every 15 s while the person decides.
   - stdin carries the one message and then closes: the CLI ends after the turn (mid-turn steering is for later).
   - The app reports pane version `TERMINAL_BRIDGE_VERSION_DEV_AGENT` only where its terminal runs (never a store build).
   Review fixes (2026-12-08):
   - Usage and cost of a Local Claude Code turn come only from the dev proxy route (the broker); the CLI's own
     `result` lines are never counted (they come from the person's computer), and the parser takes a cost only as a
     finite amount of 0 or more.
   - The dev token lives 15 minutes (`DEV_TOKEN_TTL_MS`), not the launcher's 12 hours: the app renews it every 10
     minutes through `POST /api/dev-agent/turns/:turnId/token` (the owner's running turn only); the previous one ends
     30 s later, so a model call sent just before still lands.
   - Auto-edit is decided in the app (`desktop/src/common/dev-agent.ts` `editInFolder`): an Edit, MultiEdit, Write or
     NotebookEdit whose absolute path, by its real path with no symlink or `..`, is inside the chat's folder and not
     under `.git` or `.claude` runs without a card; anything else goes to the server, which no longer allows edits by
     tool name. "Always allow" stores no rule for an edit tool (a bare `Edit` would cover every file), and for
     runners, shells, wrappers, the network and destructive commands (python, node, bash, npx, env, sudo, curl, ssh,
     rm, mv, chmod, `git push`/`reset`/`clean`, installs, ...) only the exact line `Bash(<command>)`; a prefix rule
     never covers such a line.
   - The app sends an empty events batch every 60 s while the CLI runs; any batch resets the turn's 15-minute stall
     guard, so a long silent command does not end the turn (the app's 2-hour backstop stays).
   - An ask sent again under an askId already used must name the same tool and input (stable JSON), else it is denied.
   - Admin › Engines switching the engine off stops its running turns and refuses its routes at once. A schedule,
     Slack or any other turn that is not the person's own send runs a Local Claude Code chat on the team default
     engine (the "engine is off" step says so) instead of failing every run.
4. **Web:** "Local Claude Code" in `EngineMenu` (only when the gate passes), the mode picker in the composer, the approval
   card in the chat, steps for Bash, Edit and Write with their inputs, i18n in all app languages, `docs/CONNECTIONS.md` if the engine list there
   needs it, `changes/dev-mode-local-claude.md`.
   As built (web PR): the store keeps `local` engines apart (`useEngines().local`); the chat page adds them to the picker
   only where `web/src/lib/localEngine.ts` `localEngineHere` passes (my own private chat, not confidential, in an app
   of pane version TERMINAL_BRIDGE_VERSION_DEV_AGENT); a new chat, Settings' default and other pages never list it. The mode
   control is `web/src/components/chat/DevModePicker.tsx` (in the composer's `tools`, replacing the auto mode pill in
   such a chat); the card is `web/src/components/chat/DevApproval.tsx` on the call's step (Steps.tsx; never folded into
   a run of calls, kept in sight while the answer runs). `Step.approval.detail` (server `askDetail`) carries the card's
   longer look: an edit as "- old" / "+ new" lines, a new file's first lines, a command of several lines, another tool's
   input as JSON. The not-started error carries the app's code in `params.code`; the page maps no_folder, refused_folder,
   no_claude, cli_too_old and busy to words with what to do. Claude Code's own tools get our step verbs
   (`shared/src/step-labels.ts` CLI_TOOL_VERB, "Run" for Bash, a long path keeps its end), and its TodoWrite becomes the
   answer's checklist. The ask registry has `dev.localclaude.approve` (one Always, Rule A OK) and
   `ui.devagent.full`. The web e2e (`web/test/e2e/local-claude.spec.ts`) runs on the mock team, whose turn stands in for
   the desktop app.
5. **Checkpoints:** ref capture, "Changes" step, diff view, rollback of files and of the CLI session.

## Decisions

New: `docs/decisions/20261208-dev-mode-local-claude.md`. It narrows `20261129-chrome-local-engines.md` and
`20261130-desktop-terminal-ai.md` for the `local-claude` engine only; both stay as they are for everything else.

The runner drives the CLI directly (stream-json in and out, permission prompt over MCP) rather than adding the Claude
Agent SDK, whose licence terms differ from the CLI's place on the person's own computer and from our AGPL bundle. The
event and approval model follows T3 Code (MIT) as a reference; no T3 names, prompts or ref names are copied.

## Risks

- **Security:** the local CLI has full tools in the linked folder. Limits: the engine switch (default off), the private-chat gate,
  Ask as the default mode, Full access needs a second confirm, checkpoints, the per-turn audit row, and a token that
  only works for that turn and person. Prompt injection from file contents can still ask for a run; in Ask mode the
  person sees it on the card.
- **Proxy exposure:** the dev route is reachable through the relay. It accepts only `dev` tokens, only for a turn that
  is running, from the session of the person who owns it, while the engine is on; a token lives 15 minutes (the app
  renews it while the CLI runs) and is revoked at turn end, on Stop and when the engine is switched off.
- **Usage from the person's computer:** the CLI's stream lines are the person's to forge, so a turn's tokens and cost
  are counted only by the dev proxy route, never from those lines.
- **Auto-edit reach:** the app allows only edits inside the chat's folder by their real path (no symlink, `..`, `.git`
  or `.claude`); an edit elsewhere is a card. The app is trusted for its own computer; the server never allows an edit
  by tool name alone.
- **Subscription accounts:** the team chose to allow a Claude subscription behind the proxy for this internal
  experiment. Anthropic's terms treat Pro and Max as personal accounts; the decision records this and the engine stays
  off by default on customer servers.
- **CLI changes:** stream-json and the permission prompt tool are CLI interfaces that can change between versions. The
  runner records the CLI version per turn and refuses versions older than a tested minimum.
- No migration (settings are rows; `proxy_tokens` already has the columns; the family is a value). Highest on `dev`
  today: `708`.
- Languages: every new string in all app locales (`bun run check:i18n`).

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`.
- Unit: dev token admit and refusal (wrong person, ended turn, other family, engine off), tool-name policy for `dev`,
  the engine gate, event ingestion through `ClaudeStreamParser`, mode to CLI flags, checkpoint capture and restore on a
  temp repo, forwarder refusing a wrong secret path.
- `tests/security`: the dev route without a token, with a server-engine `mpx_` token, and from another person's
  session.
- Desktop e2e with a fake `claude` that prints recorded stream-json; web e2e for the picker, a turn, an approval card
  and rollback.
- Manual on qa.trina.app with test data only.

## Result

Filled in at the end.
