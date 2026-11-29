# Claude Code and Codex on the person's own computer as engines of Trina's Chrome side panel

- Date (UTC): 2026-11-29 08:17
- Branch: `feat/chrome-local-engines`
- Status: done
- Where: shared/src/ (the protocol), desktop/native/chrome-host/ (the helper streams), desktop/src/ (the runner),
  chrome-extension/src/ (the engine the panel picks). Why: the owner wants the side panel (feat/chrome-side-panel) to
  offer "Claude Code" and "Codex" next to the team's Trina AI, run on the person's own computer under their own login
  (Trina is the host and pays nothing: memory anthropic-claude-code-terms, consider-codex-too).
- Version impact: minor (a new engine path through the desktop app and its helper; nothing removed). Extension: minor
  (no new permission: `nativeMessaging` is there since app-led linking).

## Goal

A person with the desktop app open and Claude Code or Codex signed in on their computer picks "Claude Code" or "Codex"
in the side panel and chats there about the page they are on. The answer streams in the panel, Stop stops it, and when
the AI needs the browser it uses the Trina AX MCP browser tools on this same profile. No sign-in per profile; Claude or
Codex sign in once per computer as they always do. Missing app, CLI, sign-in or Trina AX MCP: plain steps.

## Scope

In:
- **Protocol** (`shared/src/local-engine.ts`, pure, zod): `engine.status` (one answer: installed, version, signed in,
  the Trina AX MCP server name found in the CLI's own list for this team's address, or the step that is missing),
  `engine.run` (a stream: text deltas, tool steps, approval links, the end with the CLI's session id) and
  `engine.cancel` on the same connection. Every line at most 64 KB.
- **Helper** (Swift): `engine.run` keeps the socket open and relays lines both ways until either side closes (no
  30 s limit there); everything else stays one line in, one line out. The same allowed_origins and, in a release
  build, the same signed-peer check.
- **App** (`desktop/src/common/local-engine.ts` pure args/event mapping, `desktop/src/main/local-engines.ts` runner):
  only `claude` and `codex`, found in PATH and the usual install places, spawned with `shell: false` and fixed
  arguments; the person's words and the page go on stdin, never in argv. Claude Code: `-p --output-format stream-json
  --verbose --include-partial-messages --permission-mode dontAsk --tools WebSearch --allowedTools
  mcp__<server>,WebSearch --disallowedTools <other MCP servers>`, the profile and the page in the stdin prompt, `--resume <uuid>` for a chat's next
  message. Codex: `exec --json --skip-git-repo-check --sandbox read-only --color never -c
  mcp_servers.<server>.default_tools_approval_mode="approve" -` (or `exec resume <uuid> -`). A fixed working folder in
  the app's data (`local-engine/<engine>`), at most 2 runs at once, 15 minutes per run, the run ends with its
  connection (the panel closed = Stop). Origin checked again against the extension ids.
- **Extension** (`chrome-extension/src/panel-local.ts`): an engine with the side panel's engine shape (send, stream
  events, cancel, chats) over `chrome.runtime.connectNative`; chats (title, the CLI's session id, last messages)
  kept in this profile's `chrome.storage.local`. A Trina approval link in a tool answer (`<team>/browser-ask/<id>`)
  shows as a card that opens it. The words in the extension's messages (ko/en and the four others).
- **Docs:** decision `20261129-chrome-local-engines.md`, CONNECTIONS.md row, extension README, changes note.

Out: Windows and Linux (no helper there yet), images or attachments to the local engines, a model picker, setting up
the Trina AX MCP from the panel (the steps give the one command), Claude Code's own permission prompts in the panel.

## Steps

1. Protocol + pure helpers + unit tests (args never carry the prompt, names validated, events mapped).
2. Helper stream mode; app: dispatch `engine.*` from the pair socket to the runner.
3. Runner: find, status (cached), spawn, stream, cancel, limits.
4. Extension engine + messages; wire into the panel's engine list when feat/chrome-side-panel is on dev.
5. Tests: unit, security (no shell, no arbitrary program, origin), live e2e (real `claude` and `codex` of this Mac,
   real helper, throwaway Chromium profile, the panel path).
6. Independent security review; docs; one PR into dev.

## Decisions

`docs/decisions/20261129-chrome-local-engines.md`: native messaging now also carries a local engine's stream (it was
"used only to pair"); still no link token or team session crosses it; the CLIs use their own sign-in and their own
Trina AX MCP connection.

## Risks

- Page text in the prompt (prompt injection): built-in tools limited to WebSearch and WebFetch, Codex in a read-only
  sandbox; browser actions still pass Trina's site approvals.
- A program of the same OS user can already run these CLIs; the helper adds no new power beyond what the extension
  ids can ask.
- The side panel PR is not on dev yet: the engine is built against its interface shape and wired in after it lands.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/e-desktop-local-engine.test.ts
tests/unit/chrome-ext-local-engine.test.ts tests/security/local-engine.test.ts`, live
`LOCAL_ENGINE_LIVE=1 bun test ./tests/e2e/chrome-local-engine.test.ts`.

## Result

- Built as planned. The engine (`chrome-extension/src/panel-local.ts`) has the side panel's `PanelEngine` shape
  (checked with tsc against feat/chrome-side-panel); adding it to the panel's engine list is one line in panel.ts,
  done there once that branch is on dev.
- Security review (independent, two rounds): Codex runs without shell, unified exec, its own browser, computer use,
  ChatGPT apps, plugins and sub-agents; Claude Code has web search only built in and every other MCP server denied;
  a chat resumes only sessions the app started; status checks limited; runs killed on quit; approval links only from
  the team server's tools. Open for the panel PR: render local answers without images, http(s) links only.
- Live e2e (real `claude` 2.1.332 and `codex` 0.162.0-alpha.3, real helper, throwaway Chromium profile): 4/4 — both
  engines opened a page in the panel's own profile through the Trina AX MCP and answered the heading, remembered it
  in the next message (resume), and Stop ended the CLI.
