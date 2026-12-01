# Trina AX in Chrome without a team: Claude Code, Codex and Claude use it through a local MCP

- Date (UTC): 2026-12-01 06:45
- Branch: `feat/chrome-standalone-local-mcp`
- Status: draft (for review before any code)
- Where: `chrome-extension/` (extension + new `chrome-extension/local/`, the program on the person's computer). Why: the
  extension and its local helper ship and version together (docs/REPOSITORY-RULES.md).
- Version impact: extension **minor** (a new way to use it, no new permission: `nativeMessaging` is already in the
  manifest). Server and app: none.

## Goal

The owner installed the store extension (0.9.3), pressed Connect and said "나 그냥 클로드로 써 보려고 하는 건데?". Today the
extension only works linked to a Trina AX team; Claude Code and Codex reach it through that team's Trina AX MCP. Many
people who find the extension have no team and only want their own Claude Code, Codex or Claude desktop app to use their
real, signed-in Chrome, like Claude in Chrome.

**Who:** a person with Claude Code, Codex or the Claude desktop app on their own computer, and **no Trina team, no
Trina account**. Not necessarily a developer (Claude desktop users), so the words stay plain.

**What changes:** the extension gets a second way to work, "with Claude Code · Codex" (standalone). The AI app on the
computer starts a small local MCP server; it talks to the extension through Chrome's native messaging. Nothing goes to
Trina; no server, no sign-in, no network port.

## What others do (read 2026-12-01)

| | Setup the person does | Extension ↔ local server | Port / auth | AI apps |
|---|---|---|---|---|
| Claude in Chrome | store extension, `/login`, `claude --chrome` | native messaging host `com.anthropic.claude_code_browser_extension` written by Claude Code itself | no port (socket; named pipe on Windows) | Claude Code only |
| Browser MCP | store extension + add `npx @browsermcp/mcp@latest` to each app's JSON by hand | WebSocket to a daemon on 127.0.0.1 | 6-digit pairing code + Allow once | Claude Code, Codex, Claude desktop, Cursor (by hand) |
| Playwright MCP `--extension` | store extension + `claude mcp add playwright npx @playwright/mcp@latest --extension` | CDP relay over a localhost WebSocket (from memory: a token the extension's connect page shows) | token | per app, by hand; Node 20+ |
| chrome-devtools-mcp `--autoConnect` | turn on chrome://inspect remote debugging (Chrome 144+), add `npx chrome-devtools-mcp --autoConnect` | CDP | Chrome's own Allow dialog; manual mode: any local app can drive the port | per app, by hand |
| browser-use | n/a: its own or a cloud browser, not the person's profile | CDP | n/a | library |

Sources: code.claude.com/docs/en/chrome, github.com/microsoft/playwright-mcp, github.com/BrowserMCP/mcp,
github.com/ChromeDevTools/chrome-devtools-mcp, docs.browser-use.com.

**What we take:** native messaging and a user-only socket like Claude in Chrome (no localhost port: nothing for a web
page or another OS user to reach, no code to type). **What we do better:** one command registers the MCP in every AI
app found (Claude Code, Codex, Claude desktop) instead of a JSON edit per app; every Chrome/Edge/Brave profile, named after
its Google account, in one conversation; background windows; the extension's Check button tells the person it worked.
Chrome Web Store policy has no rule against an extension whose feature needs a separately installed program; the
listing must say so plainly ("All functionalities ... clearly disclosed ... no surprises"): we add one line to the
listing and the privacy answers.

## The first run, screen by screen

1. **Store → Add to Chrome.** Unchanged (the existing listing; one new line: "Works with your Claude Code, Codex or
   Claude app (one setup command), or with a Trina AX team").
2. **Click the icon → popup, nothing linked yet.** Two choices, the first one open:
   - **"Claude Code · Codex와 쓰기"** (en "Use with Claude Code or Codex"): one line "Paste this into Terminal once:",
     the command in a box with **Copy**, and **Done — check** below. A small "Claude desktop app works too" note.
   - **"Trina AX 팀과 연결"** (en "Connect to a Trina AX team"): collapsed; opens today's Connect screen unchanged.
   Lean: the screen shows one heading, one command, two buttons and one link; the team form is not shown until asked.
3. **Terminal: the one command** (Mac and Linux, step 1):
   `curl -fsSL https://raw.githubusercontent.com/trina-app/trina-ax/dev/chrome-extension/local/install.sh | sh`
   It prints 4–6 plain lines: found Node, installed the helper, registered Chrome (and Edge/Brave if present), added
   to Claude Code / Codex / Claude desktop (each only when found), "Now press Done — check in the extension". It needs no
   sudo and changes only this user's files. Running it again updates in place.
4. **Done — check.** The extension starts the helper (`connectNative`); the helper answers with its version and the
   profile it found. The popup turns into the standalone status: "Ready for Claude Code · Codex", this profile's name
   ("Work (dion@…)"), and "Ask your AI: *open example.com in my Chrome and summarise it*". If the helper does not
   answer: one line why (not installed: "run the command first"; Chrome blocked native hosts by policy; old helper:
   "run the command again"), the button stays.
5. **First use.** In Claude Code (restart or `/mcp` once: an app reads MCP settings at start), the person asks. The AI
   calls `list_browser_profiles` / `navigate`. The first time it needs a site, a small extension window in that profile
   asks: **Allow once · Always allow · Don't allow**, plus "Allow all sites in this profile" and, with it,
   "in every profile". The call waits for the answer (no "retry later" round trip). Then the task works in its own
   background window and tab group, as in team mode; the popup lists it with **Stop**.

## Other profiles

- `list_browser_profiles` lists the connected profiles (live helpers) **and** every Chrome/Edge/Brave profile in each
  browser's `Local State`, named after the profile's own name, or its Google account when Chrome made the name up — the
  same code the desktop app uses (`desktop/src/common/chrome-profiles.ts`: `listProfiles`, `parseLocalState`,
  `installedId`).
- `connect_browser_profile` (no click when the extension is installed there): opens that profile
  (`--profile-directory`, `openProfile`) on `chrome-extension://<id>/pair.html#local`; the page turns standalone mode on,
  checks the helper, says "Ready for Claude Code · Codex" and closes. Not installed there: opens the store page in that
  profile; the person presses Add to Chrome once. Waits up to ~50 s for the profile to come up, then says what happened.
- Which profile a helper serves: Chrome does not tell a native host. The extension writes a random mark into its own
  storage before connecting; the helper finds the profile folder holding it (`findMark`, as the desktop app does) and
  names it from Local State. Unknown (a portable browser): "Chrome profile" + browser name.

## Permissions and site rules (same as team mode, kept locally)

- The extension enforces everything itself, from its own storage (`chrome.storage.local`, per profile): Always-allowed
  sites, office (private-network) sites, "Allow all sites in this profile". The AI side (MCP server, helper) can never
  grant a site: the helper strips `sites`, `office`, `anySite` from every call it relays, and the extension ignores them
  in standalone calls.
- First visit to a site: the ask window above (it replaces the team's `/browser-ask` page). Banking, payment and crypto
  sites: never covered by "all sites", always ask. Office addresses: Allow once / Always only. Hard blocks unchanged
  (extension stores, non-web pages). This computer (`localhost`): **open question 3**.
- "In every profile": the one setting that must cross profiles. The helper writes it to `~/.trina-chrome/settings.json`
  only when the extension sends it after the person's click in the ask window or popup; the helper adds `anySite` to
  calls from that file. (Residual: any program of this user can write that file; such a program can already do more.)
- Secrets: same as #856 — what the person gives in the chat is typed where asked; results name a field's kind and
  length, never its value; nothing is logged by the helper or the MCP server (no page text, no typed text, no URLs in
  any log; the helper keeps no log at all).
- Stop: the popup's Stop, closing the task's window or Chrome's debugging bar stops the run as today; the MCP tells the
  AI "the user stopped it, ask what to do".
- History search: the same tool and the same Chrome prompt; nothing new.
- Tools: the team-mode MCP set (`navigate`, `read_page`, `find`, `get_page_text`, `computer`, `form_input`,
  `read_console_messages`, `resize_window`, `tabs_*`, `browser_batch`, `search_browser_history`,
  `list_browser_profiles`, `connect_browser_profile`). **Open question 2:** also `javascript_tool` and
  `read_network_requests` (team mode leaves them out for a remote token; here the AI already runs on this computer with a
  shell, as Claude in Chrome offers them). Out: `file_upload` (needs a team file ticket) and `preview_start`.

## What runs where

```
Claude Code / Codex / Claude desktop
   └─ stdio ─ local MCP server  (node ~/.trina-chrome/trina-chrome.mjs mcp; one per AI session)
                 └─ Unix socket ~/.trina-chrome/run/<random>.sock  (folder 0700, socket 0600: this OS user only)
                       └─ native host (same program, `host` mode; Chrome starts one per profile, for our ids only)
                             └─ native messaging (stdin/stdout) ─ the extension in that profile
```

- **Helper (native host):** Chrome starts it only for the extension ids in its manifest (`allowed_origins`: the store
  ids; the public dev id only after `install --dev`, for tests), and it checks the caller's origin again. It listens on
  a socket in the 0700 folder (checked: owner, mode, not a symlink) and relays the team-mode frames (`browser.call`,
  `browser.cancel`, `run.end`, `history.search` one way; `browser.ack`, `browser.result`, `history.result`,
  `run.stopped` back), routing each answer to the session that asked. It accepts no other frame type from the socket.
  The extension side is the same code as team mode (`calls.ts`, `runs.ts`, `tools.ts`): a native port instead of a
  WebSocket.
- **Local MCP server:** plain JSON-RPC over stdio (no SDK), tool schemas from the shared definitions
  (`server/src/realtime/browser-tools.ts`, `chrome/history.ts` text) built into the program. Each AI session is its own
  run (`mcp:` id): its own window and tab group, titled after the client ("Claude Code", "Codex").
- **No network port, no account, no server.** Page text and screenshots go only to the AI app that asked (and from there
  to its own provider, as with any MCP tool).
- **One program, one file:** `chrome-extension/local/src/*.ts` bundled by `bun build --target node` into one
  `trina-chrome.mjs`, embedded in the generated `install.sh` (a source fingerprint in its header; a unit test fails
  when the sources changed and `install.sh` was not rebuilt). Runs on Node 18+ (or Bun).

## Install, update, uninstall

- **Install** (`install.sh` → `node trina-chrome.mjs install`): copies the program to `~/.trina-chrome/`, writes two
  small launchers there with Node's absolute path (Chrome starts hosts with almost no PATH), writes the host manifest
  `com.mycel.chrome_local.json` into each browser's per-user `NativeMessagingHosts` (Chrome, Edge, Brave, Chromium;
  only for browsers present), then adds the MCP server `trina-chrome` to: Claude Code (`claude mcp add --scope user`),
  Codex (`codex mcp add`), Claude desktop (`claude_desktop_config.json`, merged, a `.bak` copy first). Each only when
  that app is found; each step prints one line. Idempotent.
- **Update:** run the same command; the extension's Check says "run the command again" when the helper is older than
  the extension needs (a `protocol` number in the hello).
- **Uninstall:** `sh ~/.trina-chrome/uninstall.sh` (also printed by the installer and the README): removes the
  manifests, the MCP entries it added (only entries named `trina-chrome` pointing at our launcher) and the folder. The
  extension's popup has "Stop using with Claude Code" (turns standalone off in that profile).
- **No Node:** the installer says so in one line with the link to nodejs.org (step 2 removes the need: open question 1).
- **Signing/notarization:** step 1 installs a script and a JS file run by the person's own Node; Gatekeeper does not
  check files written by `curl`/`sh` (no quarantine flag), so nothing to notarize. A signed, notarized single binary is
  step 2 (it needs the release pipeline).

## Mac first, then Windows and Linux

- **Step 1 (this PR): Mac.** Real e2e on this Mac. Linux uses the same code paths (Unix socket, per-user manifest
  folders under `~/.config`), unit-tested, not e2e-tested: shipped as "should work, untested".
- **Step 2:** Windows (manifest via `HKCU\Software\Google\Chrome\NativeMessagingHosts`, named pipe instead of the
  socket, a PowerShell one-liner `irm …/install.ps1 | iex`), a signed binary so Node is not needed, a short URL
  (`trina.app/chrome`), the README and store listing polish.

## With team mode

- Both can be on in one profile: the team link (WebSocket) and standalone (native port) feed the same call handler;
  runs, windows and Stop are per run, so they do not mix. Site rules stay separate: a team call uses the team's rules, a
  standalone call the profile's local ones.
- The popup's choice screen shows only when nothing is linked. A team-linked profile (icon opens the side panel) turns
  standalone on from the panel's ⋯ menu (popup.html?in=panel) — step 2; in step 1 a team-linked profile gets standalone
  through `connect_browser_profile` / `pair.html#local`.
- The desktop app's own helper (`com.mycel.chrome_host`) is untouched; ours is a separate host name, so a person with
  the desktop app and standalone both installed keeps both.

## Left out (step 1)

Windows, the signed binary, Claude desktop on Linux, `file_upload`, a site list editor in the popup (Always sites are
removed via "Stop using" for now), the side panel's chat in standalone mode, Firefox/Safari.

## Open questions (one recommendation each)

1. **The command's address.** (a) the raw GitHub URL on `dev` (works the minute this merges; ugly); (b) `npx -y
   trina-chrome` (what Playwright MCP and Browser MCP users know; needs a new npm package = owner's OK to publish);
   (c) `trina.app/chrome` short URL (a Cloudflare change). **Recommend (a) now, (c) in step 2**; (b) only if the owner
   wants npm.
2. **Scripts and network bodies** (`javascript_tool`, `read_network_requests`) in standalone. **Recommend yes**: the
   AI is the person's own local app with a shell; Claude in Chrome offers them; the post-script request guard stays.
3. **localhost / 127.0.0.1 pages.** Team mode hard-blocks this computer (a remote server must not reach into it).
   Standalone's AI already runs here. **Recommend: allowed after the same site ask** (developers test local pages);
   the guard's loopback checks are relaxed only for standalone calls.

## Risks

- **Store review:** no new permission; the listing and privacy answers must name the optional local helper. A version
  that adds a page (`ask.html`) and a mode goes through review like any update.
- **Editing the person's AI app configs:** only via the apps' own commands where they exist (`claude mcp add`,
  `codex mcp add`); Claude desktop's JSON merged with a backup; never other keys. Uninstall removes only our entry.
- **Same-user programs:** can connect to the socket (same as any MCP the person runs) or rewrite the host manifest; the
  same residual risk as app-led linking (docs/decisions/20261128-chrome-app-led-linking.md). Another OS user cannot
  (0700/0600). No web page can reach the helper (no port; Chrome starts it for our ids only).
- **Many sessions:** each AI session is one MCP process connecting to each profile's socket; the helper multiplexes;
  the extension's 8-window cap applies.
- **Chrome policy `NativeMessagingBlocklist`** in managed browsers: Check says so.
- **Six languages** for the new popup and ask-window words (`messages.ts`).

## Tests

- Unit: the MCP server (initialize, tools/list, a call routed to the right profile, stopped/needSite texts, idle
  `run.end`), the helper protocol (origin check, frame allow-list and stripping of `sites/anySite`, answer routing per
  session, socket folder checks), the installer in a throwaway HOME (manifests, launchers, Claude Code/Codex/Claude
  desktop entries, idempotence, uninstall), the extension's local rules and ask decisions, messages in six languages,
  `install.sh` freshness.
- E2E on this Mac: Playwright's Chromium with a throwaway user data folder and the built unpacked extension (dev id,
  `install --dev`), the installer into a throwaway HOME; Check turns ready; then `claude -p` (this Mac's login, the MCP
  given with `--mcp-config --strict-mcp-config` so no real config changes) opens a test page and reads a marker string
  from it; the site ask answered in the ask window; a second profile linked through `connect_browser_profile`; Codex
  the same way with `-c mcp_servers…` when installed.
- `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, `bun test tests/unit/chrome-ext-*.test.ts`,
  `chrome:check` (bumped).
- Independent review (security): the helper only for our extension ids, no port, folder/socket modes, no grant path
  from the AI side, no secrets in logs.

## Decisions

`docs/decisions/20261201-chrome-standalone-local-mcp.md` (written with the code): standalone mode, the helper as a
socket relay, local site rules, install paths. Changes `docs/CONNECTIONS.md` (a new connection mode: personal, no team).

## Result

(at the end)
