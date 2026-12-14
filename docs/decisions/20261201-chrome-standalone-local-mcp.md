# Trina AX in Chrome works with the person's own Claude Code, Codex or Claude, without a team, through a local helper

- Date: 2026-12-01
- Status: accepted
- Supersedes: none (adds a way beside [20261128-trina-in-chrome](20261128-trina-in-chrome.md); the desktop app's helper of
  [20261128-chrome-app-led-linking](20261128-chrome-app-led-linking.md) is unchanged)
- Branch: feat/chrome-standalone-local-mcp (the owner, 2026-12-01: "나 그냥 클로드로 써 보려고 하는 건데?", "많은 프로필을 한
  번에 등록하기 쉬워야 해"; plan [20261201-0645-chrome-standalone-local-mcp](../AGENTS/plan/20261201-0645-chrome-standalone-local-mcp.md),
  independent plan review GO with changes, all taken)

- **Ask:** people who install the extension from the store often have no Trina team and want their own Claude Code, Codex
  or Claude desktop app to use their signed-in Chrome, like Claude in Chrome. No account, no server, one setup step.
- **Rule, the shape:** a local program (`chrome-extension/local/`, one compiled executable per Mac architecture, no Node)
  has two jobs. As the **helper**, Chrome starts it for our extension ids only (native messaging host
  `com.mycel.chrome_local`, `allowed_origins` = the store ids; the public dev id only after `install --dev`); it checks the
  caller again, serves one Unix socket in `~/.trina-chrome/run` (folder 0700, socket 0600) and relays the team mode's own
  browser frames. As the **MCP server** (stdio), each AI session connects to every profile's socket and sends calls in a
  run of its own (`mcp:local:<random>`: its own background window and tab group, titled after the app). No network port.
- **Rule, sites stay the person's, per profile:** the extension decides from its own storage (Always sites, office
  addresses, this computer's ports, "all sites in this profile"), chosen by the transport a call came on (native port =
  this profile's standalone settings; team WebSocket = the team's), never by fields in the call; the helper also strips
  `sites`/`office`/`anySite` and refuses run ids that are not standalone ones, and the extension namespaces standalone
  call ids, so a local session never reaches a team chat's run or its kept results. A site nobody allowed opens a small
  window in that profile (Allow once · Always allow · Don't allow, and "Allow all sites in this profile" for a plain
  public site); the call waits up to 3 minutes. No "every profile" switch: "Use these site settings in my other
  profiles" sends an offer that each other profile's own window asks its person to copy (one open offer, five an hour).
  An offer can appear from any program of this user, so it copies only what its window lists: plain public sites and
  office addresses; banking, payment and crypto sites, this computer's ports and "all sites" are never copied (each is
  asked in that profile). Nothing about sites is kept in a file the AI could write.
- **Rule, history:** the AI apps on this computer search a profile's history only after its person said yes in the
  extension's own window once (kept in that profile), whatever Chrome's permission already allows (a team may have
  asked for it).
- **Rule, this computer:** standalone calls may open `localhost`, `*.localhost`, `127.x` and `[::1]` after the ask, keyed by
  name and port (each port its own; never covered by "all sites"). A public name answering from a loopback address (DNS
  rebinding) is still stopped; team calls keep the hard block.
- **Rule, scripts and network bodies:** offered (`javascript_tool`, `read_network_requests`) only on sites the person
  allowed, never on banking, payment or crypto sites even when allowed; the post-script request guard stays; token-like
  values (JWTs, access/refresh/id tokens, session ids, Bearer values) are hidden in response bodies; headers and cookies
  are never returned. Left out: `preview_start`. `file_upload` (left out at first: it needed a team's file ticket) takes
  files of this computer by path since 2026-12-09 ([20261209-chrome-local-file-upload](20261209-chrome-local-file-upload.md)).
- **Rule, profiles:** the helper finds which profile it serves by the one-time mark the extension writes into its own
  storage (as the desktop app does) and names it from Local State (its name, or its Google account when Chrome made the
  name up). "Connect all profiles" (the setup command for profiles that have the extension; the popup's button, which
  opens `profiles.html`; the MCP tool `connect_all_browser_profiles`) opens each profile with the extension on
  `pair.html#local` (no click) and each one without it on the store page in that profile, then watches its Preferences
  and links it right after Add to Chrome; rows can be skipped (kept in that profile's storage) and un-skipped.
- **Rule, setup:** `curl -fsSL https://trina.app/chrome/<version>/install.sh | sh`, the version the popup's own (a redirect
  to the immutable assets of the GitHub Release `chrome-v<version>`, never a branch). The script is one function called
  on its last line, checks the program's sha256 it carries, puts it in `~/.trina-chrome/bin` and runs `install`: the host
  manifest in each Chrome-family browser present, the MCP server `trina-chrome` in Claude Code (`claude mcp add --scope
  user`) and Codex (`codex mcp add`) when found, and in the Claude desktop app's settings (merged, a 0600 backup first),
  then every profile with the extension turned on. `--dry-run` says what it would change. Every MCP start rewrites the
  host manifests (a browser installed later needs nothing). `uninstall` removes exactly what it added; removing the
  extension opens `trina.app/chrome/uninstall`. No automatic update of the program.
- **Rule, life cycle and versions:** the extension keeps its native port open while standalone is on (start-up, install
  and update, every worker start), reconnects with backoff (1 s to 5 min) and stops trying when Chrome says the helper
  is missing until the person presses Check. Each side says `protocol` and `minProtocol` and accepts the other one step
  older; out of range, the popup says which side to update. The MCP retries a missing profile for 10 s (an extension
  restarting) and opens Chrome on a profile with the extension when no browser runs.
- **Rule, the popup:** on a Mac with nothing linked, the first screen is "Use with Claude Code or Codex": the command
  (Copy), **Done — check**, and "Connect to your Trina AX team" folded under it. Other systems: "coming soon" and the team
  Connect. Standalone on: this profile's name, the AI apps connected now (each with Disconnect), the tasks with Stop,
  Connect all profiles, the allowed sites with ×, the all-sites switch, Stop using. A team-linked profile gets the same
  block below its team screen (also in the side panel's ⋯). At most 4 of the extension's 8 task windows are standalone
  runs, so a team's chats are never locked out.
- **Why not a localhost WebSocket or CDP port (Browser MCP, Playwright MCP, chrome-devtools-mcp):** any local program and
  any web page can try a port; native messaging plus a user-only socket has nothing to reach from the web and no code
  to type (Claude in Chrome's shape).
- **Why not a shared settings file for "every profile":** the AI apps have a shell; one line in a file would allow every
  site in every profile. Each profile's settings change only by a click in that profile.
- **Residual risk:** a program running as the same OS user can connect to the socket and use the sites the person allowed,
  with their signed-in session, without the keychain prompt reading Chrome's cookies would raise (the desktop app's Swift
  helper checks its peer's signature; a socket for any MCP cannot). Claude in Chrome has the same exposure. Mitigations:
  the allowed-sites list with ×, "connected now: <app> · since · Disconnect", task windows, tab groups and Chrome's
  debugging bar. Such a program can also rewrite the host manifest (as in the app-led decision).
- **Left out:** Windows and Linux (the popup says "coming soon"), a Developer ID signature and notarization of the program
  (ad hoc until the release Mac runner signs it), a Claude desktop `.mcpb`, the side panel's chat in standalone mode.
- **Tests:** `tests/unit/chrome-ext-local-rules.test.ts`, `tests/unit/chrome-local-host.test.ts`,
  `tests/unit/chrome-local-install.test.ts`, `tests/e2e/chrome-standalone.test.ts` (four throwaway profiles, the real
  setup script into a throwaway HOME, Check, connect all with a store page and a skip, an MCP session and `claude -p`
  reading a page of this computer after the site question), `tests/e2e/chrome-standalone-real.test.ts` (the same on the
  real Google Chrome, each port of this computer asked on its own). The helper and the MCP server find their folder from
  their own path (`~/.trina-chrome/bin/trina-chrome`), so a browser started with another HOME still reaches them.
- **Version impact:** minor (extension 0.10.1: a new way to use it and new screens; no new permission).
