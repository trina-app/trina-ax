# The AI's browser can also run on the team server, when the person asks (local stays the default)

- Date (UTC): 2026-12-09 10:44 (revised after review, same day)
- Branch: `docs/plan-server-browser` (plan only); build branches `feat/server-browser-*` per phase
- Status: draft
- Where:
  - `server/src/server-browser/` (new): supervisor, queue, live view relay, archive store.
  - `server/src/chrome/` (`profiles.ts`, `store.ts`, `links.ts`, `computer.ts`, `all-sites.ts`): one more profile kind
    and its lifecycle.
  - `server/src/connectors/remote-mcp/browser.ts`: filters the new kind out.
  - `chrome-extension/` (`runs.ts`, `worker.ts`, `welcome-tab.ts`, `local.ts`, `cdp-methods.ts`): a "server mode".
  - `scripts/linux/systemd/` (new `trina-browser@.service` and its slice), `native/cmd/mycel-ctl` (plan and unit),
    `shared/src/cloud-protocol/files.ts` (`browserSlots`, `browserMemoryMiB` in `PlanFile`, MIT).
  - `web/` (the live view and one Settings row), `scripts/system/packages.json` (one new group).
  - Why: scheduled runs with the laptop closed, and people who ask for it, need a browser that does not live on their
    computer.
- Version impact: minor. A new optional feature behind a switch that is off at first, a migration, a new package group
  and a new unit (a root update); nothing removed, nothing changes for people who never ask for it.

## Goal

Today the AI's browser is the person's own Chrome (Trina AX in Chrome) or the desktop app's browser. When the laptop is
closed, a scheduled run that needs a site fails. Some people also want a task to run "somewhere else".

After this change, a person can say "서버에서 돌려줘", or put a site on their server browser, and the AI uses a Chrome
on the team server for it. The person sees that browser live inside Trina, logs in there themselves (password, 2FA,
captcha), and hands it back to the AI. The login stays for next time. Local stays the default everywhere.

Owner decisions this plan follows (final): local is the default; the server browser only on request; the person sees
it live and logs in themselves, nobody else types or sees the password; the session persists per person; only that
person can use it, encrypted at rest with a per-person key; one "로그아웃/지우기"; one honest line that server root
could read it while it runs; no copying cookies from the local Chrome; Windows, Mac, Linux and web parity for viewing.

## What the person sees (lean: one row, one card, no new buttons in the composer)

Removed or not added: no "where to run" switch in the composer, no per-chat toggle, no per-task toggle in P1, no
separate "server sites" page. The server browser is one more row in Settings › AI browser, with the same site list
every profile already has.

Name (en.ts is the source; the other four languages follow): **"Browser Trina uses for you (team server)"** /
"Trina가 대신 쓰는 브라우저 (팀 서버)"; short form in steps and the AI's words: "server browser" / "서버 브라우저".

1. **First use.** The person says "서버에서 해줘", or presses "Add a browser on the team server" / "팀 서버에 브라우저
   추가" (one link at the end of the profile list in Settings › AI browser). One card, once:
   - Title: "Use a browser on the team server" / "팀 서버 브라우저 쓰기"
   - Body (4 lines):
     - "A Chrome that runs on your team's server. Scheduled tasks work even when your laptop is closed." /
       "팀 서버에서 도는 Chrome이에요. 노트북이 꺼져 있어도 예약 작업이 돌아요."
     - "You log in yourself. Trina never sees or types your password." /
       "로그인은 직접 하고, Trina는 비밀번호를 보거나 입력하지 않아요."
     - "Passkeys and security keys don't work there." / "패스키와 보안 키는 거기서 쓸 수 없어요."
     - "Whoever runs the server could in theory see it while it runs. Keep sites like your bank in your own Chrome." /
       "서버를 운영하는 사람은 실행 중인 내용을 이론상 볼 수 있어요. 은행 같은 곳은 내 Chrome에서만 쓰세요."
   - Buttons: "Create" / "만들기", "Cancel" / "취소". The AI cannot press it. ASKS.md entry.
2. **Live login, the turn ends.** When a site needs a person (a login page, 2FA, a captcha or a bot check), the AI
   calls `browser_handoff` and **its turn ends there**, with a card in the chat that opens the live browser. The
   AI's run slot is free while the person logs in. The person clicks and types in the view like a normal page.
   Only that person sees the live picture; others in a shared chat see "Ann is logging in on the server browser" /
   "Ann이 서버 브라우저에서 로그인하는 중" and no picture.
3. **Hand-back starts a new turn.** "Done, hand it to Trina" / "다 했어요, Trina에게 넘기기" posts a short message from
   the person in the same chat ("로그인했어요, 이어서 해 주세요" in their language) and that starts a new turn, which
   goes on from the page as it is. Closing the card without it posts nothing.
4. **Choosing local or server.** Three ways, all existing patterns:
   - say it in the chat ("서버에서", "내 Chrome에서"): the AI passes `profile`;
   - put a site on the server row's site list (Settings, or "Always" on a site card while the server browser runs).
     A site lives on the server **or** on local profiles, never both: adding it to one removes it from the other,
     after one line of confirmation in Settings;
   - nothing said: local, as today. The server is never picked as a fallback.
5. **Settings row.** "Connected" / "연결됨" with the site list, "Open" / "열어 보기" (the same live view, to log in
   ahead of time) and "Log out and delete" / "로그아웃/지우기". In the view the person can type an address in Trina's
   own address line (checked by the same guards as the AI's calls), and each site of the row's list is one tap away.
   A waiting queue shows as "Connected · waiting for its turn" / "연결됨 · 순서 기다리는 중". Wording follows
   [20261207-browser-two-states](../../decisions/20261207-browser-two-states.md).
6. **Delete.** "로그아웃/지우기" asks once ("Delete the logins and history of the server browser?" / "서버 브라우저의
   로그인과 기록을 모두 지울까요?"), then stops the browser, deletes its archive and crypto-shreds its key, and removes
   the row. Account deletion and team removal do the same.
7. **Phone.** A phone shows the hand-off card with "Open on a computer to log in" / "컴퓨터에서 열어 로그인하세요" and
   no live view in P1 (the card stays usable on the person's computer). Phone viewing is P2.

## Scope

In (P1, behind an admin switch "server browser", off by default until P1c is done): one server profile per person on
Linux team servers (hosted and self-host), the live view on web and desktop (Mac, Windows, Linux), the hand-off,
encryption at rest, idle stop, a team-wide slot queue, the existing browser tools and site rules, scheduled runs
through the site list.

Out: see "What we will NOT build" and the later phases.

## How it fits (reuse first)

### One more profile kind, with its own lifecycle

The server browser is a row in `chrome_links` with `kind = 'server'` (new column, default `'chrome'`), owned by one
person. Its site list, "Only these sites", the Always answers, the AI's profile list and `pickProfile` work on it.
The AI names it `profile: "server"` (a fixed id like `app`; link ids are uuids). Code that ends links today must treat
this row on purpose:

- `sweepChrome` (`chrome/store.ts`, `CHROME_LINK_IDLE_DAYS` = 30): skips `kind = 'server'`. A server profile unused for
  180 days is deleted in full (row, archive, key), with a notice to the person 14 days before.
- `unlinkAllChrome` on password change, sign out everywhere, disable (`auth/service.ts`, `chat/runtime.ts` onUserEnded):
  **keeps** the row, the site list and the archive, stops a running server browser and revokes its current token (the
  next start mints a new one). Rationale: a password change is not "forget my logins on other sites". **Delete of
  the person** runs the full delete (row, archive, key) through `onLinksEnded`.
- The extension's `unlink` frame (`chrome/links.ts`): ignored for a server link (the server-mode extension has no
  popup to send it; a frame that still arrives is logged and refused).
- Tokens: the supervisor mints a fresh link token at every start (sha256 only on the server, as today), bound to that
  one instance (`trina-browser@<16>`) and its run. How it first reaches the extension, with no handshake anyone can
  join:
  - The link port **never issues tokens**; it only checks them.
  - The unit's `ExecStartPre` copies the bundled extension into the instance's own 0700 folder (owned by the
    instance's account) and writes the token there as `server-link.json` (0600), from the key material handed to the
    unit by `LoadCredential`. Another browser account cannot read the folder; the file is not in the extension's
    `web_accessible_resources`, so no page can fetch it.
  - The extension in server mode reads it once at start (`fetch(chrome.runtime.getURL('server-link.json'))`) and moves
    the token into `chrome.storage.session` (memory only, never written into the profile, so never in an archive). An
    extension cannot delete files of its own folder, so the unit's start wrapper (running as the instance account)
    deletes `server-link.json` as soon as the link port reports the instance linked, and at most 60 s after start.
    The token is accepted from one connection at a time and only for its own instance; a token whose file outlived
    that window was already bound.
  A token has a `kind`:
  - a server token is accepted **only** on the loopback link port, never on the public `/api/chrome/ws` and never on
    the side panel endpoints (`chrome_panel_sessions`, migration 467);
  - a chrome-kind token is refused on the loopback link port;
  - a server token presented by a connection of another instance is refused (the port knows which instance's account
    connected: `SO_PEERCRED` is not available over TCP, so each instance gets its own link port number, and nftables
    lets each browser account reach only its own port).
  Each rule has a test.
- The MCP apps do not see it in P1: `linksOf` in `connectors/remote-mcp/browser.ts` and `list_browser_profiles` /
  `connect_browser_profile` and `reach()` in `chrome/computer.ts` filter `kind = 'server'` (else `reach` would call it
  "not connected" with the desktop app wording of `profiles.ts`). The in-app AI gets the server row from its own
  source with its own state ("connected", "waiting for its turn", "temporarily unavailable"). Tests for each.

### The same tools, by running the real extension in "server mode"

The server starts Chrome with the bundled Trina AX in Chrome extension loaded. So `shared/src/browser-tools.ts`, the
extension's tool code (`tools.ts`, the one CDP door `cdp.ts`), its hard blocks (`guard.ts`), and runs as windows and
tab groups are reused, not rewritten. A build flag gives the extension a **server mode**:

- no welcome tab (`welcome-tab.ts`, `worker.ts` start), no side panel (`worker.ts`), no native helper probes
  (`local.ts`), no pairing pages, no history search, no popup actions;
- the run cap is 2 (`runs.ts` `MAX_RUNS` is 8 for a person's Chrome);
- the screencast and input for the live view go through the extension's own `chrome.debugger` on the viewed tab:
  `Page.startScreencast`, `Page.stopScreencast`, `Page.screencastFrameAck`, `Input.dispatchMouseEvent`,
  `Input.dispatchKeyEvent`, `Input.insertText`, `Input.imeSetComposition` join `cdp-methods.ts` in server mode only
  (`tests/unit/chrome-ext-cdp.test.ts` covers the split).

### Routing (`pickProfile`)

- The server is chosen only when the call names it (`profile: "server"`), or when its site list holds the address.
- Last-used stickiness applies to the server only for its own sites or after an explicit `profile: "server"` in this
  run; a call to another site after that goes through the normal local rules.
- A site is on the server or on local profiles, never both (Settings enforces it; if old data has both, the local
  profile wins and the server is skipped). Today a pinned profile that is ready wins when the other pinned one is
  closed (`profiles.ts` pinned rule); for the server that would make it a fallback for a closed laptop, so the server
  never takes part in that comparison with local profiles.
- The server never inherits "Don't ask for sites in any profile" (`user_chrome_all_profiles`, `all-sites.ts`); only
  its own "Allow all sites in this profile" applies.
- Start at dispatch: `wake` fires only for a profile that is not ready, so the server profile counts as ready while a
  slot can be had, and the call's dispatch starts the browser (or queues it). A stopped server browser is not "not
  connected".
- Scheduled runs: no new control. A site on the server list runs there; a site on a local profile that is not
  connected is refused as today; there is no silent move to the server.

### The hand-off

One small tool, `browser_handoff {profile, reason}`, server profile only. It posts the card and **ends the turn**
(like `ask_user`), so no run slot is held during a login. The browser slot is held only while the live view is open
(and by normal idle rules after that). The extension's result for a call on the server profile adds "this page asks
for a person (login, 2FA, captcha, bot check): call browser_handoff" when it sees a password field, a known captcha
frame (reCAPTCHA, hCaptcha, Turnstile) or a known challenge page. A scheduled run stops at that step and sends the
person one notice with "Open" / "열어 보기"; the person's hand-back then starts a new turn in that run's chat. Tool
lists in the tests (`c-tools`, `i-wiring`, `b-browser`) gain the tool.

Not touched: the local-run and folder area (being simplified now), the desktop pane. The MCP apps' browser tools change
only by the `kind = 'server'` filter above.

## Technical choices

### Headless or Xvfb: headful Chrome under Xvfb, decided by P0

| Option | Extension | Bot checks and sign-in | Cost |
|---|---|---|---|
| `chrome-headless-shell` (pinned today) | no (old headless loads none) | worst: a different build | lowest |
| Chrome for Testing `--headless=new` | yes | user agent says `HeadlessChrome`; headless is treated more harshly | no X server |
| Chrome for Testing headful under Xvfb | yes | the same browser as a desktop Chrome | one Xvfb (tens of MB) |

- Cited, to confirm in P0: "new headless" is the real browser (Chrome for Developers blog, 2023); old headless left
  `chrome` in Chrome 132 as `chrome-headless-shell`; branded Chrome ignores `--load-extension` since Chrome 137,
  Chrome for Testing and Chromium still take it.
- Chrome for Testing is made for automation, not for people browsing; we use it because it is pinnable with sha256 on
  both architectures. P0 checks that the **full** `chrome-linux-arm64` build exists for the pinned 159.x (today only
  the shell is in `packages.json`). If it does not, or sign-in treats it worse, distro Chromium is the fallback.
- Measured in this repo (`server/src/system/cgroups.ts`): a print peaks at 89 to 285 MiB with the headless shell and
  243 to 486 MiB with Debian Chromium. A logged-in heavy site will be higher; P0 measures it.
- No debugging port and **no debugging pipe**: remote debugging switches likely set `navigator.webdriver`, which
  Google sign-in refuses. The supervisor only starts, watches and stops the process; all CDP goes through the
  extension's `chrome.debugger`. P0 checks `navigator.webdriver` and a Google login with and without the pipe.
- `--disable-gpu` gives software WebGL, itself a bot signal. P0 measures challenge results with it and with
  SwiftShader WebGL; we keep whichever passes.
- `--renderer-process-limit` does not cap cross-site frames under site isolation, so it is not part of the memory
  figure; the unit's `MemoryMax` is the only real cap.
- Other flags: `--no-first-run`, `--disk-cache-size=52428800`, `--disable-backgrounding-occluded-windows`,
  `--disable-renderer-backgrounding` (a background run window still draws for the live view), `--proxy-server` (below),
  the Chrome sandbox on (never `--no-sandbox`), site isolation on.
- Policies (managed JSON): `PasswordManagerEnabled=false`, `AutofillAddressEnabled=false`,
  `AutofillCreditCardEnabled=false`, `URLBlocklist` for `file://`, `chrome://`, `devtools://`, `view-source:` and other
  extensions, `DefaultNotificationsSetting=2`, downloads into the run's folder.

### Live view: CDP screencast in our own viewer

| Option | Good | Bad |
|---|---|---|
| CDP `Page.startScreencast` + `Input.*` (through the extension) | no extra daemon; per tab, so the person sees the page only, not Chrome's menus; frames only on change, with ack flow control; goes through our HTTPS and WebSocket (hosted tunnels work); one canvas for web and desktop; Korean IME by sending composed text (`Input.insertText`, `Input.imeSetComposition`) | native popups are not in the frames (`<select>` lists, permission prompts, alerts), we draw those ourselves |
| noVNC / x11vnc on Xvfb | shows everything | a second daemon and port per person; shows Chrome's whole window; Korean IME over VNC keysyms is poor; more bandwidth |
| WebRTC | lowest delay | an encoder plus TURN for hosted teams; far more parts than a login needs |

Recommendation: CDP screencast. JPEG quality 60, at most 1280 px wide, one frame in flight, the last frame sent first on
reconnect. Gaps we fill: a `<select>` shows our own list; `Page.javascriptDialogOpening` shows a small Trina dialog;
file choosers use the existing upload tickets; HTTP auth shows a Trina prompt; a page's new window becomes a tab in the
viewer; permission prompts are denied. Mouse, wheel and keys map to a fixed set of input calls; the viewer never sends
raw CDP. On a Mac viewer, Cmd shortcuts are sent as Ctrl (copy, paste, select all, undo), since the server Chrome is
Linux. Paste works (`Input.insertText`), so the person's own password manager on their computer still helps.
Passkeys and security keys cannot work (no authenticator on the server); the card says so.

### Where the browser runs and how it is isolated

- **Unit.** A root-installed template `trina-browser@.service` in its own slice `<ID>-browser.slice`, installed by the
  root update with the other units. The server asks for an instance through the same polkit pattern as the run
  template `trina-dev@.service` (`devenv/srt/system.ts`), with only start and stop allowed on `trina-browser@<16>`.
  Each instance runs as one account from a fixed pool of named accounts (`<id>-br1` … `<id>-br<slots>`), not
  `DynamicUser`: named accounts work with the nftables rules (which match accounts) and with file ownership.
- **Memory carved out of the plan.** `PlanFile` (MIT, `shared/src/cloud-protocol/files.ts`) gains `browserSlots` and
  `browserMemoryMiB`; `mycel-ctl apply-plan` sets the slice's `MemoryMax` to `browserSlots × browserMemoryMiB` and
  takes that amount out of the turn budget (`system/limits.ts`: `turnBudgetMiB = memoryMiB − reserveMiB −
  browserSlots × browserMemoryMiB`). So the browsers never overcommit a plan with no swap. On the 3 GiB plan with
  `browserSlots = 1` and 640 MiB, the turn budget shrinks by 640 MiB; P0 checks that two runs at once still fit, else
  the plan's `maxConcurrency` drops or the slot stays at 0 there (open question 2).
- **Each instance:** `MemoryHigh` = 80% of `browserMemoryMiB`, `MemoryMax` = `browserMemoryMiB`, `MemorySwapMax=0`,
  `CPUQuota=60%`, `TasksMax=256`, `OOMPolicy=kill`, `PrivateTmp`, `ProtectHome`, `ProtectSystem=strict`, read-only
  `/opt/trina`, its state folder writable.
- **Chrome's sandbox** needs user namespaces; on Ubuntu 24.04 (`apparmor_restrict_unprivileged_userns`) the image ships
  an AppArmor profile for the pinned binary. Checked in P0.
- **Network, two walls.**
  - Proxy: Chrome goes through an egress proxy (`--proxy-server`, `--proxy-bypass-list=<-loopback>`). It reuses
    `tools/web-fetch.ts` (`isPublicAddress`, `resolveTarget`, `pinnedRequest`): names resolved by the proxy, the
    connection pinned to the checked address, every redirect and connection checked (no DNS rebinding). It refuses
    non-public addresses, the server's own public exit addresses (`tools/egress.ts`) and the team's own host names.
    The one loopback exception is the browser link port, which serves only the server-kind WebSocket.
  - Kernel: an nftables rule for the browser accounts allows only `127.0.0.1:<egress proxy port>` and
    its own instance's `127.0.0.1:<link port>` (one port per instance), like the engine accounts' rule (INSTALL-LINUX.md). A Chrome bug that skips the proxy
    still reaches nothing.
- The office card never applies on the server ("this computer" is the server).

### Profile at rest

- **Where it lives while running:** a 0700 state folder on disk owned by the instance's account
  (`/var/lib/<id>/browser/<instance>/`), not `/run` (tmpfs counts against memory).
- **Pack and unpack inside the unit.** `ExecStartPre` unseals the archive into the state folder; `ExecStopPost` drops
  caches (`Cache`, `Code Cache`, `GPUCache`, `Service Worker/CacheStorage`), packs, seals and wipes the folder. The
  data key reaches the unit through a file descriptor (systemd `LoadCredential` from a root-only path written by the
  server through the helper, removed after start), never in the environment or an argument. The server process never
  reads the plaintext folder.
- **After a crash or `kill -9`:** `ExecStopPost` still runs; it packs whatever survived, then deletes it. At every
  start, the unit first sweeps leftover plaintext of its instance folder (pack if no newer archive exists, else
  delete).
- **Keys:** each profile has a random 32-byte data key, sealed with the server's `server-browser.key` (made and checked
  like `credentials.key` in `server/src/credentials/vault.ts`) and stored outside the database and outside backups.
  The archive is AES-256-GCM with AAD binding the person and the profile. "로그아웃/지우기" deletes the data key
  (crypto-shred): every copy of the archive anywhere is then unreadable.
- **Backups and exports:** archives are left out of backups and team exports, like the other secrets. Restoring a
  team on a new machine means everyone logs in to their server browser again; the Settings row says "Log in again" /
  "다시 로그인하세요".
- **Disk:** archives count in `system/disk-plan.ts` (at most 200 MB each, packed). A sweep at start deletes archives
  and keys with no row (orphans).
- Honest limit, on the create card and in Settings: root on the server could read a running browser.

## Stability ("안정적으로 하려면")

1. **Supervision.** The server's supervisor asks systemd for instances and watches them (unit state, and the extension's
   link). Chrome exits: the unit stops (pack runs), then a restart after 1 s, 5 s, 30 s; three crashes in 10 minutes
   mark the profile "temporarily unavailable" / "잠시 쓸 수 없어요" for 10 minutes and the AI is told to use the person's
   Chrome or try later. A tab crash reloads that tab once, then fails the call in plain words.
2. **One Chrome per person profile.** A database lease for the profile plus an `flock` inside the unit on the
   profile's lock file; Chrome's own `SingletonLock` is a third guard. A second start waits; a stale lease (the
   instance is gone) is taken over and logged.
3. **Idle stop.** No browser call and no open viewer for 5 minutes: windows closed cleanly, the unit stopped (it packs).
   A viewer open with no input for 30 minutes closes too ("다시 열기").
4. **Memory and CPU caps.** From the plan file (above). Self-host without a plan file: one slot per 2 GiB above 2 GiB,
   at most 4, at 640 MiB each, taken out of the turn budget the same way. An OOM kill is a crash and the AI hears "this
   page was too heavy for the server browser".
5. **Concurrency and queueing.** At most 2 runs per server profile and `browserSlots` browsers per team. A call that
   needs a busy slot waits first-in: up to 2 minutes for a chat ("waiting for the server browser" / "서버 브라우저
   순서를 기다리는 중"), 15 minutes for a scheduled run. The idle browser used longest ago is stopped first to free a
   slot. Then it fails in plain words, nothing half done. A login holds no run slot (the turn ended) and holds the
   browser slot only while the viewer is open.
6. **Captcha and bot blocks from datacenter IPs.** Never solved by a service, never routed through other IPs. A
   challenge page leads to `browser_handoff`; the person solves it in the view.
7. **Live view reconnect.** The viewer's WebSocket reconnects with backoff (0.5 s to 10 s); the screencast keeps running
   30 s after a drop and the last frame goes first. One viewer per profile; a second window takes over and the first
   shows "Open in another window" / "다른 창에서 보고 있어요".
8. **Server restart or update.** Browser instances are their own units, so a server stop does not have to pack them
   inside the server unit's `TimeoutStopSec=30`; each instance packs in its own stop step (`TimeoutStopSec=60` on the
   browser template). `system/update-wait.ts` counts running server browsers as running work: an update waits for them
   like for runs, and when it goes ahead it stops them first (they pack), then restarts the server. The Chrome pin only
   moves forward; P0 checks what Chrome does with a profile from a newer version, and if it refuses, the person is told
   to log in again.
9. **Health checks.** Every 30 s: the unit is active and the extension's link answers a ping (5 s, two misses restart
   it). `/api/health` gains a `serverBrowser` part (slots, running, queued, last crash).
10. **Metrics and logs** (P1c): starts, stops, crashes, OOM kills, queue wait p50 and p95, live view minutes, hand-offs,
    block pages per host, memory peak per instance. Logs hold host names only, never a path, query, page text, frame or
    key.

## Security model and attacks to test

Who may use it: only the owner, in their own turns (web, desktop, their scheduled runs). Never a guest, a phone turn
driving it, a restricted chat, another member, an admin, or an MCP app (P1). Tests in
`tests/security/server-browser.test.ts` and real-Chrome cases in `tests/linux/`:

1. Another member's turn names my profile id or `server`: refused as "No browser profile named …".
2. An admin opens my live view or my row through the API: refused; no admin view exists.
3. A shared chat: others get no frames and no screenshots from the hand-off; the card shows only the name.
4. SSRF from a page, the AI or the viewer's address line: loopback, the team's ports and host names, the server's own
   exit addresses, 10/172.16/192.168, 169.254.169.254, `fd00:ec2::254`, IPv4-mapped IPv6, decimal and octal IPs, DNS
   rebinding, redirects to them, WebSocket and WebRTC to them: refused at the proxy, and with the proxy bypassed (a
   raw socket from the browser account) refused by nftables.
5. `file://`, `chrome://`, `devtools://`, `view-source:`, other extensions: blocked by policy and guard, also typed in
   the viewer.
6. The viewer sends anything but the fixed input set (a raw CDP method, a key flood): refused and rate limited.
7. A sealed archive moved to another person, or any archive after "지우기": does not decrypt.
8. Person A's browser account cannot read person B's running profile (different accounts, 0700).
9. Tokens: a server token on `/api/chrome/ws` or a panel endpoint is refused; a chrome token on the loopback port is
   refused; a server token is not in the archive. A connection to the link port from another browser account, or from
   a page in the same browser, gets no token (the port issues none) and cannot use another instance's token; a page
   cannot fetch `chrome-extension://<id>/server-link.json`; the file is gone after the link comes up.
10. Lifecycle: the 30-day sweep, a password change, sign out everywhere and the extension's `unlink` frame keep the row,
    the site list and the archive; account deletion removes all three and the key.
11. A page draws a fake "Trina login" inside the view: the address line and frame are Trina's and show the real host.
12. The AI never reads a password field value (`read_page`, `find`); during a hand-off the AI has no turn.
13. Clickjacking of the viewer: `frame-ancestors 'none'`.
14. MCP: `list_browser_profiles`, `connect_browser_profile` and browser calls over MCP never show or reach the server row.

## What we will NOT build

Cookie or profile copy from the local Chrome; captcha-solving services; residential proxies or IP rotation; stealth or
fingerprint spoofing; Trina storing or typing passwords; passkeys or security keys on the server; sharing a server
profile with teammates; more than one server profile per person (P1); the person's own extensions in the server
Chrome; a full remote desktop (VNC); recording or replay; audio; the server browser for MCP apps (P1); a composer switch
for where to run; a phone live view (P1).

## Steps (smallest first)

0. **P0 spike (no product code, a measured note in the decision file).** On a 3 GiB, 1.5 CPU Lightsail box, x86 and
   arm64:
   - headful+Xvfb against `--headless=new` on 10 fixed sites (Google, Microsoft and Naver sign-in, a
     Cloudflare-protected page, Coupang, a Korean bank's login page, Notion, Slack web, GitHub, our test site);
   - `navigator.webdriver` and a Google login with and without `--remote-debugging-pipe`; `--disable-gpu` against
     SwiftShader WebGL;
   - the full Chrome for Testing 159.x exists for linux-arm64; the extension loads in it;
   - memory peak with Gmail, Naver and Coupang open; whether two runs plus one browser fit the 3 GiB plan;
   - screencast bandwidth and delay at 1280 px through `chrome.debugger`;
   - Chrome's sandbox under Ubuntu's AppArmor; pack and unpack time and size of a logged-in profile; Chrome's behaviour
     on a profile from a newer version.
   Output: the mode, the flags, `browserMemoryMiB` and the slot count for the 3 GiB plan.
1. **P1 (one PR set behind the off-by-default switch).** Package group, `trina-browser@.service` and slice, nftables
   rule, `PlanFile` fields and `mycel-ctl`, egress proxy and link port, `kind = 'server'` migration (check the highest
   number in `server/migrations/` on `dev` at build time), the lifecycle rules above, sealing inside the unit, idle stop,
   queue, health, extension server mode, the routing changes, `browser_handoff`, the viewer in `web/` (used by the
   desktop app), the create card, the Settings row, en.ts strings and the four other app languages, ASKS.md entries,
   CONNECTIONS.md row, `changes/server-browser.md`, decision file.
2. **P1c: polish, then the switch goes on.** The scheduled-run notice, a "this site often blocks the server browser;
   suggest the user's own Chrome" line after two blocks in a week, metrics, live view minutes in Admin. Then the switch
   defaults on (self-host: on with 4 GiB or more).
3. **P2 (only if asked):** a per-task "서버에서 돌리기" choice; phone viewing; MCP apps with `mcp:browser`; the office Mac
   server (`--headless=new` there, no windows on its screen); more slots per plan.

## Decisions

To write in P1: `docs/decisions/<YYYYMMDD>-server-browser.md` (the profile kind and its lifecycle, routing, the
hand-off, the live view, the unit and network walls, sealing, limits, P0 numbers). It extends, and does not replace:
[20261128-trina-in-chrome](../../decisions/20261128-trina-in-chrome.md) (a third place for the same tools),
[20261128-browser-profiles-every-turn](../../decisions/20261128-browser-profiles-every-turn.md) (the server is a
profile like `app`, never a fallback), [20261130-browser-all-profiles](../../decisions/20261130-browser-all-profiles.md)
(not inherited by the server), [20261207-browser-two-states](../../decisions/20261207-browser-two-states.md). The srt
rules of [20261123-chat-browser-render](../../decisions/20261123-chat-browser-render.md) do not change.

## Risks

- Datacenter IPs: some sites will refuse the server browser whatever we do. Mitigation: hand-off, the hint, "내
  Chrome에서만". We say it plainly.
- Memory on the 3 GiB plan: the slot comes out of the turn budget; P0 decides whether that plan gets one.
- Chrome for Testing is meant for automation; its terms or sign-in treatment may change. Distro Chromium is the fallback.
- A rollback to an older Chrome may not open a newer profile (stability 8).
- A root update is needed (unit, slice, nftables, polkit, AppArmor, packages); a server without it keeps the feature off.
- Five app languages, web and desktop on three systems; the phone shows one line in P1.
- Hosted: server root is us. One honest line; the person keeps sensitive sites local.
- Touches `pickProfile`, `sweepChrome` and `unlinkAllChrome`, which every browser path uses: the existing `chrome-*`
  and `remote-mcp-browser` tests must stay green.

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`,
  `tests/unit/system-packages.test.ts`, `tests/unit/chrome-ext-cdp.test.ts`.
- Unit: `pickProfile` server rules (never a fallback, never in the closed-laptop comparison, not under "all profiles",
  stickiness only for its own sites or after naming it); one site on one side only; slots, queue and the turn budget
  maths; sealing, AAD and crypto-shred; lifecycle (sweep, unlinkAll, unlink frame, account delete); token kinds on each
  endpoint; MCP filters; the challenge marker; the hand-off ends the turn and the hand-back starts one.
- Security: the 14 attacks above.
- Real e2e, walked by hand and scripted, on viewers Mac, Windows and Linux (desktop app) and the web (Chrome, Edge,
  Safari, Firefox): create; log in to our own test site with a password and a TOTP code in the view (Korean IME typing,
  Cmd+V on a Mac viewer pasting the password, no "save password" offer from the server Chrome, a passkey prompt shows
  it is not available); hand back; the AI reads the logged-in page; restart the server, the login is still there; a
  scheduled run with every computer closed; a challenge page stops and notifies; "로그아웃/지우기" logs out; a phone
  shows the card's line.
- Soak: 2 hours of a scheduled loop with `kill -9` of Chrome, an out-of-memory page, an update and a server restart in
  the middle; memory stays under the slice cap, no plaintext folder is left, and every run ends with an answer.

## Open questions (one recommendation each)

1. Mode: headful+Xvfb or `--headless=new`? **Recommend headful+Xvfb**, switch only if P0 shows equal sign-in and
   challenge results.
2. Slots on the 3 GiB team plan: one or none? **Recommend one** if P0 shows a logged-in site under 512 MiB peak and
   two runs still fit in the smaller turn budget; else none on that plan and one from the next plan up.
3. Trial and free teams: offer it? **Recommend yes, same as the team plan**, so people can try it; the plan file can
   set 0 later.
4. A per-task "서버에서 돌리기" in scheduled tasks now? **Recommend no**: the site list covers it; P2 only if asked.
5. When a scheduled run's local profile is not connected, fall back to the server? **Recommend no**: it would log in
   somewhere the person did not choose.
6. MCP apps (Claude Code, Codex) using the server profile? **Recommend not in P1**; add with its own decision.
7. Chrome for Testing or distro Chromium? **Recommend Chrome for Testing** if P0 finds the full arm64 build and equal
   sign-in; else distro Chromium.
8. A password change: keep the server logins or wipe them? **Recommend keep** (stop the browser, rotate the token); a
   person who wants them gone presses "로그아웃/지우기".

## Result

Filled in at the end.
