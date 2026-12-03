# Claude Code and Codex on the person's own computer answer in the Chrome side panel, through the desktop app

- Date: 2026-11-29
- Status: accepted
- Supersedes: "Native messaging is used only to pair" in [20261128-chrome-app-led-linking](20261128-chrome-app-led-linking.md)
  (it now also carries a local engine's stream; still no link token or team session crosses it)
- Branch: feat/chrome-local-engines (the owner: the side panel offers "Claude Code" and "Codex" next to the team's Trina
  AI, on the person's own computer and login, Trina paying nothing; plan
  [20261129-0817-chrome-local-engines](../AGENTS/plan/20261129-0817-chrome-local-engines.md))

- **Ask:** in Trina's Chrome side panel (feat/chrome-side-panel, decision 20261129-chrome-side-panel) the person can
  pick Claude Code or Codex, chat about the page they are on, and let it act in this browser profile. Claude or Codex
  sign in once per computer as they always do; no sign-in per profile.
- **Rule, the path:** panel → `chrome.runtime.connectNative` → the native helper (`com.mycel.chrome_host`, the same
  `allowed_origins`, the same signed-peer check in a release build) → the running desktop app's pair socket → the app
  runs the CLI. `engine.status` is one message; `engine.run` keeps the helper's socket open and streams the answer as
  lines (text, tool steps, Trina approval links, the end with the CLI's session id); `engine.cancel` on the same
  connection stops it, and so does the port closing (the panel closed). The app checks the origin again.
- **Rule, what the app runs:** only `claude` or `codex`, found as an executable in PATH, the app's usual places and the
  CLIs' own install folders (never a path the extension sends), with `shell: false` and fixed arguments. The person's
  words and the page go on stdin, never in argv; argv holds only fixed flags, a session id that matched a UUID and the
  CLI's own name for the Trina AX MCP server (letters, digits, `_`, `-`). Claude Code: `-p --output-format stream-json
  --permission-mode dontAsk --tools WebSearch --allowedTools mcp__<server>,WebSearch --disallowedTools <every other MCP
  server of its list, any transport>` (no list: no MCP server at all; no shell, no files, no fetch, no other MCP server whatever the person's own allow rules say:
  page text in the prompt can be an injection). Codex: `exec --json`, `sandbox_mode="read-only"`,
  `approval_policy="never"`, its shell, unified exec, own browser, computer use, ChatGPT apps, plugins and sub-agents off (`features.*=false`: in the
  read-only sandbox a command still reads any file), and `mcp_servers.<server>.default_tools_approval_mode="approve"` (codex exec cancels an MCP call that would ask, and
  nobody could answer it here; Trina's own page still asks for every new site). A fixed working folder in the app's data
  per CLI (so a chat's `--resume` finds its session); a chat resumes only a session this app started (kept in its data,
  never another session of the person's); at most 2 runs at once, 15 minutes per run, the process group ended on Stop
  (killed at once when the app quits); at most 2 status checks at once, Retry at most every 10 s.
- **Rule, the browser tools:** the CLI's own Trina AX MCP connection (the person's `claude mcp add` / `codex mcp add`
  from Settings › App connectors, or Claude's own connector), found by this team's address in `claude mcp list` /
  `codex mcp list --json`. The panel tells the AI the profile name to pass (`profile`), so it acts in the profile the
  panel is in; approvals are Trina's: a site nobody allowed waits on `/browser-ask/<id>`, the app turns that link in a
  tool answer into "Allow in Trina AX" in the panel, and the person's open Trina windows get the notice. Not found: the
  CLI still answers (no browser tools) and the panel shows plain words and one **Set up** button; not signed in to it:
  the same button.
- **Rule, Set up (2026-11-29, QA):** the button sends `engine.setup` {engine, origin} (strict, the origin checked as
  above; the helper streams it like a run, since the sign-in takes longer than one round trip). The app, with the found
  program only, `shell: false` and fixed argv: adds the server when the CLI does not list it (`claude mcp add
  --transport http --scope user <name> <origin>/mcp`, `codex mcp add <name> --url <origin>/mcp`, name `trina-ax`, or
  the CLI's own name when it lists the team's server already), for Codex puts `default_tools_approval_mode = "approve"`
  into `[mcp_servers.<name>]` of `config.toml` (only that line, only when absent; the file written whole next to itself
  and renamed, mode kept; another form of the server is left alone), then runs the CLI's own `mcp login <name>`, which
  opens the sign-in page in the browser, for at most 3 minutes (then its process group ends). It answers one
  `engine.setup.done` line with the fresh status; one setup per engine at a time (a second press waits for it). An app
  that refuses the request: the panel asks to update it.
- **Rule, missing pieces:** no app at the helper's socket, an app too old for engines (`refused`), no CLI, a CLI signed
  out, Windows or Linux (no helper yet): the panel says which, with plain steps and Retry (Retry asks the CLI again).
- **Rule, chats:** the panel keeps each local chat (title, the CLI's session id, its last 40 messages) in the profile's
  `chrome.storage.local`. The team server never sees them; the CLI's own history has them as its sessions.
- **Why not a Trina token for the CLI:** the CLI's own MCP connection is the person's consent (with "Use my browser
  profiles" ticked) and its own refresh; a token minted from the link would add a path into the OAuth core for a
  secondary feature. A test names the server directly (`explicitMcp`, never set by the app).
- **Residual risk:** a program of the same OS user can talk to the app's socket and start these two CLIs with the
  person's own sign-in; it could already run them itself. A page the AI reads can try to steer it; the AI then has web
  search and the browser tools on the sites the person allowed (it can type what one allowed site shows into another),
  as in the in-app panel. The person's own Claude Code hooks and Codex hooks and config still run (their CLI, their choice); an MCP
  server added after the last status check is not in the deny list until the next one (5 minutes). The answer's text is
  the model's: the panel must render it without images and only http(s) links (the side panel's Markdown).
  (Security review 2026-11-29: shell in Codex, the person's allow rules and other MCP servers in Claude Code, check
  limits, quit cleanup, foreign sessions, links from other tools, the MCP address's scheme: fixed.)
- **Left out:** Windows and Linux (since 2026-12-03: [20261203-local-engines-winlinux](20261203-local-engines-winlinux.md)), pictures and files to the local engines, a model picker, Claude Code's own permission
  prompts in the panel.
- **Tests:** `tests/unit/e-desktop-local-engine.test.ts` (arguments, readers, the runner on the real socket with fake
  CLIs, Stop, limits, refusals, the real helper's stream mode), `tests/unit/chrome-ext-local-engine.test.ts` (the
  panel's engine and Set up), `tests/unit/e-desktop-local-engine-setup.test.ts` (Set up), `tests/e2e/chrome-local-engine.test.ts` (live: the real `claude` and `codex`, the real helper, a
  throwaway Chromium profile).
- **Version impact:** minor (a new path through the desktop app and its helper).
