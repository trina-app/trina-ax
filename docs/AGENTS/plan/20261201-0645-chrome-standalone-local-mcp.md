# Trina AX in Chrome without a team: Claude Code, Codex and Claude use it through a local MCP

- Date (UTC): 2026-12-01 06:45 (revised 07:40 after the independent plan review: GO with changes, all 8 taken)
- Branch: `feat/chrome-standalone-local-mcp`
- Status: done (step 1)
- Where: `chrome-extension/` (extension + new `chrome-extension/local/`, the program on the person's computer) and the
  `chrome-v*` release workflow. Why: the extension and its local helper ship and version together
  (docs/REPOSITORY-RULES.md).
- Version impact: extension **minor** (0.9.6 → 0.10.0: a new way to use it and new screens; no new permission,
  `nativeMessaging` is already in the manifest). Server and desktop app: none.

## Goal

The owner installed the store extension, pressed Connect and said "나 그냥 클로드로 써 보려고 하는 건데?". Today the
extension only works linked to a Trina AX team; Claude Code and Codex reach it through that team's Trina AX MCP. Many
people who find the extension have no team and only want their own Claude Code, Codex or Claude desktop app to use their
real, signed-in Chrome, like Claude in Chrome.

**Who:** a person with Claude Code, Codex or the Claude desktop app on their own Mac, and **no Trina team, no Trina
account**. Often not a developer (Claude desktop users), so words stay plain and no step may need Node or a JSON edit.

**What changes:** the extension gets a second way to work, "with Claude Code · Codex" (standalone). The AI app starts a
small local MCP server (one signed program); it talks to the extension through Chrome's native messaging. Nothing goes to
Trina; no server, no sign-in, no network port.

## What others do (read 2026-12-01)

| | Setup the person does | Extension ↔ local server | Port / auth | AI apps |
|---|---|---|---|---|
| Claude in Chrome | store extension, `/login`, `claude --chrome` | native messaging host written by Claude Code itself | no port (socket; named pipe on Windows) | Claude Code only |
| Browser MCP | store extension + `npx @browsermcp/mcp@latest` in each app's JSON by hand; Node 24 to build | WebSocket to a daemon on 127.0.0.1 | 6-digit pairing code + Allow once | Claude Code, Codex, Claude desktop, Cursor (by hand) |
| Playwright MCP `--extension` | store extension + `claude mcp add playwright npx @playwright/mcp@latest --extension`; Node 20+ | CDP relay over a localhost WebSocket (from memory: a token from the extension's page) | token | per app, by hand |
| chrome-devtools-mcp `--autoConnect` | chrome://inspect remote debugging on (Chrome 144+), `npx chrome-devtools-mcp --autoConnect` per app | CDP | Chrome's Allow dialog; manual mode: any local app can drive the port | per app, by hand |
| browser-use | n/a: its own or a cloud browser, not the person's profile | CDP | n/a | library |

Sources: code.claude.com/docs/en/chrome, github.com/microsoft/playwright-mcp, github.com/BrowserMCP/mcp,
github.com/ChromeDevTools/chrome-devtools-mcp, docs.browser-use.com.

**We take** native messaging and a user-only socket, like Claude in Chrome (no localhost port, no code to type). **We do
better:** no Node; one command registers every AI app found (Claude Code, Codex, Claude desktop) instead of a JSON edit
per app; every Chrome/Edge/Brave profile, named after its Google account, in one conversation; background windows; the
popup closes the loop ("Claude Code connected").

## The first run, screen by screen (Mac)

1. **Store → Add to Chrome.** The listing says plainly that the Claude Code · Codex way needs one setup command (store
   texts below).
2. **Click the icon → popup, nothing linked yet.** The popup reads the OS (`chrome.runtime.getPlatformInfo`):
   - **Mac:** two choices, the first open. **"Claude Code · Codex와 쓰기"** (en "Use with Claude Code or Codex"): "Paste
     this into Terminal once:", the command in a box with **Copy**, **Done — check**, and a small "Claude desktop app
     works too". **"Trina AX 팀과 연결"** collapsed: opens today's Connect screen unchanged.
   - **Windows, Linux, ChromeOS:** one line "Claude Code · Codex: coming soon for <OS>" and today's team Connect. No
     command that cannot work there.
3. **Terminal: the one command, pinned to the extension's own version:**
   `curl -fsSL https://trina.app/chrome/0.10.0/install.sh | sh`
   (`trina.app/chrome/<v>/*` is a Cloudflare redirect to the immutable assets of the GitHub Release `chrome-v<v>`; the
   popup builds the command from its own manifest version). It prints 4–6 plain lines: the program's sha256, Chrome
   (and Edge/Brave) registered, added to Claude Code / Codex / Claude desktop (each only when found), and the last line
   "Now quit Claude completely (⌘Q) and open it again, then press Done — check". No sudo, only this user's files, no
   Node. On failure the last line says the next step ("run it again", "check your internet", "this folder is not
   writable: …"), never a stack trace. Running it again updates in place.
4. **Done — check.** The extension starts the helper (`connectNative`); the helper answers with its version range and the
   profile it found. The popup becomes the standalone screen: "Ready for Claude Code · Codex", this profile's name, and
   "Ask your AI: *open example.com in my Chrome and summarise it*". It says once more: "Quit and reopen your AI app so it
   sees Trina". When the first AI session connects, the line turns into "**Claude Code connected** · since 14:02 ·
   Disconnect". Check failing: one line why (not installed: "run the command first"; second failure: "quit Chrome and
   open it again"; managed Chrome blocks native helpers: says so; helper too old or too new: "run the command again" /
   "update the extension"). The helper's version shows small at the bottom.
5. **First use.** The AI calls `list_browser_profiles` / `navigate`. The first time it needs a site, a small extension
   window in that profile asks: **Allow once · Always allow · Don't allow**, plus "Allow all sites in this profile". The
   call waits for the answer (no retry round trip). The task works in its own background window and tab group, as in team
   mode; the popup lists it with **Stop**.

Count for a Mac Claude desktop user: about 9 steps (add, warning, pin, copy, Terminal, paste, Check, quit+reopen the AI
app, Allow). Fewer than Browser MCP or Playwright MCP (no JSON, no Node); one more than Claude in Chrome with Claude Code
(the Terminal step). Step 2's `.mcpb` removes the Terminal for Claude desktop users.

## Other profiles

- `list_browser_profiles` lists the connected profiles (live helpers) and every Chrome/Edge/Brave profile in each
  browser's `Local State`, named after the profile's own name, or its Google account when Chrome made the name up — the
  desktop app's code (`desktop/src/common/chrome-profiles.ts`: `listProfiles`, `parseLocalState`, `installedId`).
- `connect_browser_profile` (no click when the extension is installed there): opens that profile
  (`--profile-directory`, `openProfile`) on `chrome-extension://<id>/pair.html#local`; the page turns standalone on,
  checks the helper, says "Ready for Claude Code · Codex" and closes. A web page cannot open it (no
  `web_accessible_resources`). Not installed there: opens the store page in that profile; Add to Chrome once. Waits up to
  ~50 s, then says what happened.
- A team-linked profile (its icon opens the side panel): the panel's ⋯ menu gets "Use with Claude Code · Codex" (same
  screen as the popup's), in step 1.
- Which profile a helper serves: Chrome does not tell a native host. The extension writes a random mark into its own
  storage before connecting; the helper finds the profile folder holding it (`findMark`) and names it from Local State.
  Unknown (a portable browser): "Chrome profile".

## Connect every profile at once (step-1 must; owner: "많은 프로필을 한 번에 등록하기 쉬워야 해")

- **One action, three doors, one code path** (`connectAll` in the program):
  - the setup command: after registering, it turns standalone on in **every profile that already has the extension**
    with no click (opens each on `pair.html#local`) and prints the checklist; the profiles without the extension are
    listed with the one command that also handles them (`~/.trina-chrome/bin/trina-chrome connect --all`); flags
    `--profiles=all` (also open the store pages now) and `--profiles=none`;
  - the popup's **"모든 프로필 연결"** (en "Connect all profiles"): opens the extension's page `profiles.html` in a tab
    (a popup closes as soon as other windows open), which asks the helper to run it and shows the live checklist;
  - the MCP tool **`connect_all_browser_profiles`** (optional `skip`: names), which waits up to ~50 s and returns the
    checklist as text.
- **What it does per profile** (every Chrome/Edge/Brave profile in Local State, named by its own name or Google account):
  extension there and standalone already on → **연결됨**; extension there → opened on `pair.html#local` → **연결됨** within
  seconds, no click; extension missing → opened on the Web Store page **in that profile** (one Add to Chrome click) →
  **설치 필요**; the helper then watches that profile's Preferences (every 2 s, up to 10 min) and, once the extension is
  there, opens it on `pair.html#local` → **연결됨** with no further click. A profile the person marks **건너뛰기** on the
  checklist is left alone, and stays skipped in this profile's storage for later runs (Undo on the same row).
- **Live checklist:** one row per profile: name (account), browser, state (연결됨 / 설치 필요 / 연결 중 / 건너뜀 / 안 됨 +
  one-line reason), and Skip/Undo. The helper streams the states over the native port; the page re-renders them.
- **Site rules stay per profile.** "이 설정을 다른 프로필에도" (en "Use these site settings in my other profiles") on the
  standalone popup sends this profile's list to the other connected profiles as an **offer**; each of those extensions
  shows its own small window ("Copy the site settings of 'Work' here? Copy · Not now"). Nothing changes in a profile
  without a click in that profile; the AI side can at most make an offer appear (rate-limited: one open offer per
  profile, 5 per hour).

## Permissions and site rules (same as team mode, kept in each profile)

- **Only the extension decides, from its own storage** (`chrome.storage.local`, per profile): Always-allowed sites,
  office (private-network) sites, localhost ports, "Allow all sites in this profile". Nothing about sites is kept in a
  file the AI could write. The helper strips `sites`, `office`, `anySite` from every relayed call, and the extension picks
  the rule set by the **transport** a call came on (native port = this profile's local rules; team WebSocket = the
  team's), never by a flag in the call.
- **No "in every profile" in step 1.** Each profile's person allows in that profile. (If it is wanted later: when another
  profile first connects, its own extension window asks once — the click happens in that profile.)
- **First visit to a site:** the ask window above (replaces the team's `/browser-ask` page). Banking, payment and crypto
  sites are never covered by "all sites" and always ask. Office addresses: Allow once / Always only.
- **Allowed sites list** on the standalone popup: "Allowed sites" with each site and ×, and the "all sites" switch.
  One list, no editor beyond remove (lean). Needed because any program of this OS user can use the socket on those sites.
- **This computer (localhost, 127.0.0.1, [::1]):** allowed only after the ask, keyed by `host:port` (each port asked on
  its own; Always holds for that port), never covered by "all sites". Only addresses the AI names as localhost/loopback
  literals are relaxed: a public name that answers from a loopback or office address (DNS rebinding) stays blocked, and
  the office rules are unchanged. Team addresses stay hard-blocked when a team is also linked (a local AI does not drive
  the team's own pages with the person's session).
- **Scripts and network bodies** (`javascript_tool`, `read_network_requests`): offered, but they run only on a site the
  person allowed in that profile (explicitly, or under "all sites"), **never on a banking, payment or crypto site even if
  allowed**; the post-script request guard stays; in response bodies, token-like values (JWTs, `access_token`,
  `id_token`, `refresh_token`, session ids, `Bearer …`) are masked; headers and cookies are never returned (as today).
- **Secrets:** as #856 — what the person gives in the chat is typed where asked; results name a field's kind and length,
  never its value. The helper and the MCP server log nothing (no page text, typed text or URLs).
- **Stop:** the popup's Stop, closing the task's window or Chrome's debugging bar stops the run; the MCP tells the AI
  "the user stopped it, ask what to do". "Disconnect" next to a connected app closes that app's sessions.
- **Windows cap:** the extension's 8 task windows are shared; standalone runs take at most 4, so a team's chats are never
  locked out (the answer says why when the cap is hit).
- **Tools:** `navigate`, `read_page`, `find`, `get_page_text`, `computer`, `form_input`, `javascript_tool`,
  `read_console_messages`, `read_network_requests`, `resize_window`, `tabs_*`, `browser_batch`,
  `search_browser_history`, `list_browser_profiles`, `connect_browser_profile`, `connect_all_browser_profiles`. Each description starts with
  "Trina AX in Chrome:" so a model that also has Claude in Chrome does not mix them. Out: `file_upload` (needs a team file
  ticket), `preview_start`.

## What runs where

```
Claude Code / Codex / Claude desktop
   └─ stdio ─ local MCP server  (~/.trina-chrome/bin/trina-chrome mcp; one per AI session)
                 └─ Unix socket ~/.trina-chrome/run/<random>.sock  (folder 0700, socket 0600: this OS user only)
                       └─ helper = same program, `host` mode; Chrome starts one per profile, for our ids only
                             └─ native messaging (stdin/stdout) ─ the extension in that profile
```

- **One program:** `chrome-extension/local/src/*.ts` compiled with `bun build --compile` into one Mac executable per
  architecture (arm64, x64; no Node, no Bun needed), signed (ad hoc in step 1 if the Developer ID step is not wired;
  Developer ID + notarization once the release Mac runner signs it — same as the desktop app's pipeline). Modes: `mcp`,
  `host`, `install`, `uninstall`, `status`.
- **Helper (native host):** Chrome starts it only for the ids in its manifest (`allowed_origins`: the store ids; the
  public dev id only after `install --dev`, for tests); it checks the caller's origin again. It listens on a socket in the
  0700 folder (owner, mode, not a symlink: checked before use) and relays the team-mode frames one way (`browser.call`,
  `browser.cancel`, `run.end`, `history.search`) and back (`browser.ack`, `browser.result`, `history.result`,
  `run.stopped`), routing each answer to the session that asked. Any other frame from the socket is dropped. The
  extension side is team mode's code (`calls.ts`, `runs.ts`, `tools.ts`) behind a native port instead of a WebSocket.
- **The MCP registers the helper itself:** every `mcp` start (re)writes the host manifests for the browsers present (as
  Claude Code does for Claude in Chrome), so a moved or updated program, or a browser installed later, needs no new
  command. Files are checked for symlinks before writing.
- **Local MCP server:** plain JSON-RPC over stdio, tool schemas from the shared definitions
  (`server/src/realtime/browser-tools.ts`, `server/src/chrome/history.ts` text) compiled in. Each AI session is its own run
  (`mcp:` id) titled after the client ("Claude Code", "Codex", "Claude").
- **No network port, no account, no server.** Page text and screenshots go only to the AI app that asked, and from there
  to the AI provider the person chose (Anthropic, OpenAI), as with any MCP tool.

## Connection life cycle and versions

- **Extension:** standalone on in a profile → it opens the native port on `onStartup`, `onInstalled` (updates too) and
  every service-worker start, and keeps it open (an open native port keeps the worker alive). Port closed → reconnect
  with backoff (1 s doubling to 5 min). Helper missing (Chrome: "host not found") → no more tries until the popup opens or
  Check is pressed; the popup says "the helper is not installed — run the command".
- **MCP:** a profile's socket gone for a moment (an extension update restarts the worker) → retries for up to 10 s.
  No profile at all: Chrome running but no helper → "turn on Trina AX in Chrome: <how>"; extension missing → the store
  link; **Chrome not running** → it opens Chrome on the profile used last (or the default one) and waits up to 20 s,
  else answers "Open Chrome, then ask again".
- **Two-way versions:** hello carries `protocol` and `minProtocol` both ways. The helper accepts the extension's protocol
  one step older (the store often lags the command); the extension accepts a helper one step older. Out of range: the
  popup says which side to update ("run the command again" / "update the extension in chrome://extensions"). An AI app
  still running the old MCP after a reinstall: the MCP answers "restart your AI app" when its protocol is out of range.
- **No auto-update of the helper** (it would be unsigned code pushed to computers): only the command, run again when the
  popup asks.

## Install, update, uninstall

- **Release assets** (the `chrome-v*` workflow, next to the store zip): `install.sh`, `trina-chrome-darwin-arm64`,
  `trina-chrome-darwin-x64`, `SHA256SUMS`. `install.sh` is generated with the two binaries' sha256 inside; the whole
  script is one function called on its last line (a cut-off download runs nothing). It downloads the binary for this Mac
  from the same release, checks its sha256 (and prints it), puts it at `~/.trina-chrome/bin/trina-chrome` (folder 0700),
  then runs `trina-chrome install`.
- **`trina-chrome install`:** writes the host manifest `com.mycel.chrome_local.json` into each present browser's per-user
  `NativeMessagingHosts` (Chrome, Edge, Brave, Chromium), then adds the MCP server `trina-chrome` to Claude Code
  (`claude mcp add --scope user`), Codex (`codex mcp add`) and Claude desktop (`claude_desktop_config.json`, merged; a
  0600 `.bak` first, since it may hold other servers' keys; only our key is touched). Each only when that app is found;
  one line each; idempotent. `--dry-run` prints what it would change (for IT people).
- **trina.app redirect:** `trina.app/chrome/<version>/<file>` → `github.com/trina-app/trina-ax/releases/download/
  chrome-v<version>/<file>`, and `trina.app/chrome/uninstall` → the README's uninstall section; a small rule on the
  existing trina.app Worker (no new paid service).
- **Uninstall:** `~/.trina-chrome/bin/trina-chrome uninstall` removes the manifests, only the MCP entries named
  `trina-chrome` pointing at our program, and the folder. Removing the extension opens `trina.app/chrome/uninstall`
  (`chrome.runtime.setUninstallURL`, step 1) with that command. The popup has "Stop using with Claude Code" (standalone
  off in that profile; its allowed sites are forgotten).

## Store texts (rewritten, step 1)

`chrome-extension/store/privacy-practices.md` and the listings are rewritten for both ways, not one added line:
- **Single purpose:** "Let the user's own AI — their Trina AX team's, or an AI app on this computer such as Claude Code,
  Codex or Claude — operate tabs of this browser when the user asks it to …".
- **nativeMessaging:** the three uses as they are: pairing through the Trina AX desktop app, the side panel's local
  engines (already true since the local-engines decision), and the standalone helper that relays the AI app's browser
  calls on this computer only.
- **Data use:** page text and screenshots the AI asked for go through the local program to the user's AI app and from
  there to the AI provider the user chose; nothing goes to Trina.
- **Remote code:** `javascript_tool` code comes from the user's AI, runs only in the page (never the extension's
  context), only on sites the user allowed, never on banking/payment/crypto sites.
- Listing: one plain paragraph on the two ways and that the Claude Code · Codex way needs a one-time setup command.

## Mac first, then Windows and Linux

- **Step 1 (this PR):** Mac only, e2e on this Mac. The popup shows the command only on Mac.
- **Step 2:** Windows (HKCU registry, a named pipe, `irm https://trina.app/chrome/<v>/install.ps1 | iex`, a signed exe via
  the SSL.com path and its quota), Linux (shown only once its e2e runs in CI on Playwright Chromium; snap/flatpak browsers
  cannot run native helpers: detected and said), Claude desktop `.mcpb` bundle (double-click, no Terminal; the MCP
  registers the helper itself), Developer ID notarization if step 1 shipped ad hoc.

## With team mode

- Both can be on in one profile: the team link (WebSocket) and standalone (native port) feed the same call handler; runs,
  windows and Stop are per run. Rules by transport (above); team hard blocks kept; standalone holds at most 4 of the 8
  windows.
- The desktop app's helper (`com.mycel.chrome_host`) is untouched; ours is a separate host name.

## Left out (step 1)

Windows, Linux, `.mcpb`, notarization if not wired yet, "in every profile", `file_upload`, the side panel's chat in
standalone mode, Firefox/Safari.

## Decisions taken (review answers)

1. **The command's address:** version-pinned, immutable (`trina.app/chrome/<v>/install.sh` → GitHub Release
   `chrome-v<v>` assets) with sha256 checks; never a branch URL; no npm package.
2. **Scripts and network bodies:** yes, on person-allowed sites only, never banking/payment/crypto, tokens masked.
3. **localhost:** after the ask, per `host:port`, never in "all sites", DNS-rebinding block kept.
4. The MCP writes the host manifests itself on start; `.mcpb` for Claude desktop in step 2; the panel's ⋯ entry and
   `setUninstallURL` in step 1.

## Risks

- **Store review:** no new permission, but a new mode, a new page (`ask.html`) and `debugger` mean a careful review;
  allow days. Texts above must match the code.
- **Release dependency:** the command works only once `chrome-v0.10.0` is tagged (release workflow: zip, binaries,
  `install.sh`, store upload) and the trina.app redirect exists. The popup of 0.10.0 must not reach people before its
  release assets exist — the same tag does both, so they arrive together.
- **Editing AI app configs:** only through the apps' own commands where they exist; Claude desktop JSON merged with a
  0600 backup; uninstall removes only our entry.
- **Same-user programs** can connect to the socket and use the sites the person allowed with their signed-in session,
  without the keychain prompt that reading Chrome's cookies would raise; the desktop app's Swift helper reduces this with a
  signed-peer check, a socket relay for any MCP cannot. Claude in Chrome has the same residual risk. Mitigations: the
  allowed-sites list with ×, "connected now: <app> · since · Disconnect" in the popup, task windows, tab groups and
  Chrome's debugging bar. Recorded in the decision file. Another OS user cannot connect (0700/0600); no web page can
  reach the helper (no port; Chrome starts it for our ids only).
- **Many sessions:** one MCP process per AI session, connected to each profile's socket; the helper multiplexes.
- **Six languages** for the popup, ask window and panel words (`messages.ts`).

## Tests

- **Unit:** the MCP server (initialize, tools/list, profile routing, stopped / not-allowed texts, idle `run.end`, Chrome
  not running, protocol range); the helper (origin check, frame allow-list, stripping of `sites/office/anySite`, answer
  routing per session, socket folder checks, symlink refusal); `install` in a throwaway HOME (manifests, Claude Code /
  Codex / Claude desktop entries, backup mode 0600, idempotence, `--dry-run`, uninstall); `install.sh` generation
  (sha256 lines, function wrapper); the extension's local rules (transport choice, localhost per port, scripts never on
  sensitive sites, token masking), reconnect backoff, OS-aware popup; messages in six languages.
- **E2E on this Mac:** Playwright's Chromium with a throwaway user data folder and the built unpacked extension (dev id,
  `install --dev`), the compiled program installed into a throwaway HOME; Check turns ready; `claude -p` (this Mac's
  login; MCP given with `--mcp-config --strict-mcp-config`, so no real config changes) opens a test page and reads a
  marker from it after the site ask is answered in the ask window; a localhost page asks per port; **three throwaway profiles** (two with the extension,
  one without: connect-all links two with no click, opens the store page in the third, skip and undo work); a call while the extension's worker restarts; a call with Chrome closed; Codex the
  same way with `-c mcp_servers…` when installed. Never the owner's real Chrome profiles or AI configs.
- `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, `bun test tests/unit/chrome-ext-*.test.ts`,
  `chrome:check` (bumped), the release workflow's new build steps run once on a branch (`store: none`).
- **Independent review (security):** helper only for our ids, no port, folder/socket modes, no grant path from the AI
  side, transport-based rules, scripts on sensitive sites, secrets in logs.

## Decisions

`docs/decisions/20261201-chrome-standalone-local-mcp.md` (written with the code): standalone mode, the helper as a
socket relay, rules by transport in each profile, localhost per port, scripts' limits, versioned install, the residual
same-user risk. Updates `docs/CONNECTIONS.md` (a new connection mode: personal, no team) and `docs/RELEASE-CI.md` §16
(the new release assets and the trina.app redirect).

## Result

Built as planned for step 1 (Mac): the local program (`chrome-extension/local/`, one signed-ad-hoc executable per
architecture, helper + MCP + install/uninstall + Connect all), the extension's standalone transport, ask window, popup
screens and `profiles.html`, extension 0.10.0, the release job that attaches the setup files to `chrome-v<version>`.
Differences: the helper and MCP server keep using the folder they are installed in (found from their own path), not
`$HOME`; site settings stay per profile with "Use these site settings in my other profiles" as an offer each profile
answers. Tests: unit (rules, helper/MCP, setup), e2e on this Mac with four throwaway profiles in Playwright's Chromium
(setup, Check, Connect all with a store page and a skip, MCP navigate after the site question, `claude -p`) and on the
real Google Chrome 158 (Check, the ask per port, `claude -p`). Codex: wired and tested up to the call; this Mac's Codex
account is at its usage limit until 2026-12-05, so no Codex answer was seen. Left for step 2: Windows, Linux, `.mcpb`,
Developer ID notarization, the trina.app redirect (an ops step, see docs/RELEASE-CI.md 16).
