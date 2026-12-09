# The AI's browser can also run on the team server, when the person asks (local stays the default)

- Date (UTC): 2026-12-09 10:44
- Branch: `docs/plan-server-browser` (plan only); build branches `feat/server-browser-*` per phase
- Status: draft
- Where: `server/src/server-browser/` (new: supervisor, live view, profile store), `server/src/chrome/profiles.ts`
  (one more profile kind), `chrome-extension/` (unchanged code, loaded into the server Chrome), `web/` (live view and
  one Settings row), `scripts/system/packages.json` (one new group). Why: scheduled runs with the laptop closed, and
  people who ask for it, need a browser that does not live on their computer.
- Version impact: minor. A new optional feature, a migration and a new package group (a root update); nothing removed,
  and nothing changes for people who never ask for it.

## Goal

Today the AI's browser is the person's own Chrome (Trina AX in Chrome) or the desktop app's browser. When the laptop is
closed, a scheduled run that needs a site fails. Some people also want a task to run "somewhere else".

After this change, a person can say "서버에서 돌려줘", or put a site on their server browser, and the AI uses a Chrome
on the team server for it. The person sees that browser live inside Trina, logs in there themselves (password, 2FA,
captcha), and hands it back to the AI. The login stays for next time. Local stays the default everywhere.

Owner decisions this plan follows (final): local is the default; the server browser only on request; the person sees
it live and logs in themselves, nobody else types or sees the password; the session persists per person; only that
person can use it, encrypted at rest with a per-person key, with one "로그아웃/지우기"; one honest line that server root
could read it while it runs; no copying cookies from the local Chrome; Windows, Mac, Linux and web parity for viewing.

## What the person sees (lean: one row, one card, no new buttons in the composer)

Removed or not added: no "where to run" switch in the composer, no per-chat toggle, no per-task toggle in P1, no
separate "server sites" page. The server browser is one more row in Settings › AI browser, with the same site list
every profile already has.

1. **First use.** The person says "서버에서 해줘", or presses "서버 브라우저 추가" (one link at the end of the
   profile list in Settings › AI browser). One card, once:
   - Title: "서버 브라우저 만들기"
   - Body (3 lines): "팀 서버에서 도는 Chrome이에요. 노트북이 꺼져 있어도 예약 작업이 돌아요." / "로그인은 직접 하고,
     Trina는 비밀번호를 보거나 입력하지 않아요." / "서버 관리자는 이론상 실행 중인 내용을 볼 수 있어요. 은행 같은
     곳은 내 Chrome에서만 쓰세요."
   - Buttons: "만들기" / "취소". (The AI cannot press it. ASKS.md entry.)
2. **Live login.** When a site needs a login (the AI hits a login page, a 2FA step, a captcha or a bot check), the AI
   stops and a card shows the live browser in the chat: the page, a read-only address line drawn by Trina (not by the
   page) and one button "다 했어요, Trina에게 넘기기". The person clicks and types in it like a normal page. Only that
   person sees the live picture; others in a shared chat see "Ann이 서버 브라우저에서 로그인하는 중" and no picture.
3. **Hand-back.** "다 했어요" (or closing the card) gives control back. The AI's turn goes on from the page as it is. While
   the person has control, the AI's calls on that tab wait; the AI never reads the page during the login.
4. **Choosing local or server.** Three ways, all existing patterns:
   - say it in the chat ("서버에서", "내 Chrome에서"): the AI passes `profile`;
   - put a site on the server row's site list (Settings, or "Always" on a site card while the server browser runs):
     that site then goes to the server by the existing pin rule, scheduled runs too;
   - nothing said: local, as today. The server is never picked as a fallback.
5. **Settings row.** "서버 브라우저 · 연결됨" with the site list, "열어 보기" (the same live view, to log in ahead of
   time) and "로그아웃/지우기". Wording follows the two states of
   [20261207-browser-two-states](../../decisions/20261207-browser-two-states.md); a waiting queue shows as
   "연결됨 · 순서 기다리는 중".
6. **Delete.** "로그아웃/지우기" asks once ("서버 브라우저의 로그인과 기록을 모두 지울까요?") and then stops the
   browser, deletes the profile and its key generation, and removes the row. Account deletion and team removal do the
   same.

## Scope

In (P1): one server profile per person on Linux team servers (hosted and self-host), the live view on web and desktop
(Mac, Windows, Linux), login hand-back, encryption at rest, idle stop, a team-wide slot queue, the existing browser
tools and site rules, scheduled runs through the site pin.

Out: see "What we will NOT build" and the later phases.

## How it fits (reuse first)

- **One more profile kind.** The server browser is a row in `chrome_links` with `kind = 'server'` (new column, default
  `'chrome'`), owned by one person. Its site list, "Only these sites", "Allow all sites in this profile", the Always
  answers, `pickProfile`, the AI's profile list and `list_browser_profiles` all work unchanged. The AI names it
  `profile: "server"` (a fixed id like `app`, never a uuid collision).
- **The same tools by running the real extension.** The server starts Chrome for Testing (full build, same version as
  the pinned `chrome-headless-shell`) with the bundled Trina AX in Chrome extension loaded. The extension links to the
  team server over a loopback-only link endpoint, exactly like a person's Chrome. So `shared/src/browser-tools.ts`,
  the extension's tool code (`tools.ts`, the one CDP door `cdp.ts`), its hard blocks (`guard.ts`), runs as windows and
  tab groups, and the 4-runs-per-profile limit are reused, not rewritten. The supervisor hands the link token to the
  extension's service worker over its own CDP pipe; no pairing page, no team session in that Chrome.
- **Routing rule change in `pickProfile`.** The server profile behaves like `app`: it is never chosen by "the only
  open one" or as a fallback. It is chosen only when named, when it is this run's last profile, or when its site list
  holds the address (the existing pin rule). "Ready" means "a slot is free or can be waited for"; a stopped server
  browser is started by the existing `wake` path (start instead of "open on the person's computer").
- **Scheduled runs.** No new control: a site on the server row runs there. If the person's local profile that holds a
  site is not connected, the run is refused as today; there is no silent move to the server.
- **The login hand-off.** One small tool, `browser_handoff {profile, reason}`, server profile only. It posts the live
  card and waits up to 15 minutes (the turn shows "로그인을 기다리는 중"), then returns a fresh outline. The extension's
  result for a call on the server profile adds "this page asks for a person (login, 2FA, captcha, bot check): call
  browser_handoff" when it sees a password field, a known captcha frame (reCAPTCHA, hCaptcha, Turnstile) or a known
  challenge page (title and status). Tool lists in the tests (`c-tools`, `i-wiring`, `b-browser`) gain it.
- **Not touched:** the local-run and folder area (being simplified now), the desktop pane, the MCP apps' browser tools
  (they do not see the server profile in P1).

## Technical choices

### Headless or Xvfb: headful Chrome for Testing under Xvfb (decided by a P0 measurement)

| Option | Extension | Bot checks and sign-in | Cost |
|---|---|---|---|
| `chrome-headless-shell` (pinned today) | no (old headless has no extensions) | worst: a different browser build | lowest |
| Chrome for Testing `--headless=new` | yes | the user agent says `HeadlessChrome`; Google sign-in and Cloudflare are known to treat headless more harshly | no X server |
| Chrome for Testing headful under Xvfb | yes | the same browser as a desktop Chrome | one Xvfb (tens of MB) |

- Cited: Chrome's "new headless" is the real browser (Chrome for Developers blog, 2023) and old headless left the
  `chrome` binary in Chrome 132 as `chrome-headless-shell`, which loads no extensions. Branded Google Chrome ignores
  `--load-extension` since Chrome 137; Chrome for Testing and Chromium still take it. Chrome for Testing publishes
  linux64 and linux-arm64 builds we can pin with sha256, as we already do for the shell.
- Measured in this repo (`server/src/system/cgroups.ts`): the headless shell prints a page at 89 to 285 MiB peak and
  Debian Chromium at 243 to 486 MiB. A full browser on a heavy logged-in site will be higher; P0 measures it.
- Recommendation: headful under Xvfb (one Xvfb per browser, `-screen 0 1280x800x24`, no listening TCP, its socket in
  the browser's private runtime folder). P0 runs both modes on 10 fixed sites (Google, Microsoft and Naver sign-in, a
  Cloudflare-protected page, Coupang, a Korean bank login page, Notion, Slack web, GitHub, a plain test site) and
  records memory peak, CPU, and whether login and the challenge pass. If `--headless=new` passes the same sites, we
  take it (one process less).
- Flags: `--disable-gpu`, `--renderer-process-limit=3`, `--disk-cache-size=52428800`, `--no-first-run`,
  `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding` (so a background run window still
  draws for the live view), `--remote-debugging-pipe` (no debugging port), `--proxy-server` (below), the Chrome
  sandbox on (never `--no-sandbox`), site isolation on.

### Live view: CDP screencast in our own viewer

| Option | Good | Bad |
|---|---|---|
| CDP `Page.startScreencast` + `Input.*` | no extra daemon; per tab, so the person sees the page only, not the Chrome menus or `chrome://` pages; frames only when the page changes, with ack flow control; goes through our existing HTTPS and WebSocket (hosted tunnels work); one canvas for web, desktop and phone; Korean IME by sending the viewer's composed text (`Input.insertText`, `Input.imeSetComposition`) | native popups are not in the frames (a `<select>` list, permission prompts, alerts), we draw those ourselves |
| noVNC / x11vnc on Xvfb | shows everything | a second daemon and port per person; shows the whole Chrome window (settings, other tabs); Korean IME over VNC keysyms is poor; more bandwidth |
| WebRTC | lowest delay | an encoder plus TURN for hosted teams; far more parts than a login needs |

Recommendation: CDP screencast. JPEG quality 60, at most 1280 px wide, one frame in flight (ack before the next),
the last frame kept and sent first on reconnect. Gaps we fill: a `<select>` shows our own list (read from the element,
the choice set by the element ref); `Page.javascriptDialogOpening` shows a small Trina dialog; file choosers use the
existing upload tickets; HTTP auth shows a Trina prompt; a page's new window becomes a tab in the viewer; permission
prompts are denied by default (`Browser.setPermission`). Mouse, wheel and key events map to a fixed set of `Input.*`
calls on the server; the viewer never sends raw CDP. Paste works (`Input.insertText`), so a password manager on the
person's computer still helps.

### Where the browser runs and how it is isolated

- Outside srt (srt refuses unix sockets, which Chrome needs), in its own transient systemd unit per browser in a new
  leaf `S/browser` (like `S/print` and `S/video`), `DynamicUser=yes` so each person's Chrome is a different uid,
  `MemoryHigh`, `MemoryMax`, `MemorySwapMax=0`, `CPUQuota`, `TasksMax=256`, `OOMPolicy=kill`, `PrivateTmp`,
  `ProtectHome`, read-only `/opt/trina`. Chrome's own sandbox needs user namespaces: on Ubuntu 24.04
  (`apparmor_restrict_unprivileged_userns`) the image ships an AppArmor profile for the pinned binary, checked in P0.
- Network: Chrome goes through a small egress proxy with `--proxy-bypass-list=<-loopback>` (so loopback also goes
  through it). The proxy resolves names itself and refuses loopback, private, link-local, metadata
  (169.254.169.254, fd00:ec2::254), CGNAT, multicast and IPv4-mapped forms of them, after every redirect and on every
  connection (no DNS rebinding). The one loopback exception is the browser link port: a separate port that serves only
  the extension's WebSocket and needs the link token. The office card never applies on the server ("this computer" is
  the server).
- Hard blocks on top of the extension's: a managed `URLBlocklist` policy for `file://`, `chrome://`, `devtools://`,
  `view-source:` and `chrome-extension://` except our own; downloads go to the run's folder with the existing caps and
  are offered as chat attachments, never opened.

### Profile at rest

- While stopped, a profile is one archive: caches removed (`Cache`, `Code Cache`, `GPUCache`, `Service Worker/CacheStorage`),
  the rest packed and sealed with AES-256-GCM. The key is HKDF of a new 32-byte `server-browser.key` (made and checked
  like `credentials.key` in `server/src/credentials/vault.ts`, never in the database or backups) with the person's id,
  the profile id and a generation number. AAD binds the person and profile, so a blob moved to another person does not
  open. A cap of 200 MB packed; over it, the oldest history is cut first, and the person is told if it still does not fit.
- While running, it is unpacked into the unit's private runtime folder (0700, removed on stop). "로그아웃/지우기" and
  account deletion bump the generation and delete the blob, so an old backup copy no longer opens with the live key.
- Honest limit, shown once on the create card and in Settings: root on the server could read a running browser.

## Stability ("안정적으로 하려면")

1. **Supervision.** One supervisor in the server process owns every server browser: start, CDP pipe, health, stop.
   Chrome exits or the pipe closes: restart after 1 s, 5 s, 30 s; three crashes in 10 minutes mark the profile
   "잠시 쓸 수 없어요" for 10 minutes and the AI is told to use the person's Chrome or try later. A tab crash
   (`Inspector.targetCrashed`) reloads that tab once, then fails the call with plain words.
2. **One Chrome per person profile.** An `flock` on the profile's lock file in the supervisor plus a row lease in the
   database; Chrome's own `SingletonLock` stays as a third guard. A second start waits for the first; a stale lease
   (the unit is gone) is taken over and logged.
3. **Idle stop.** No browser call and no viewer for 5 minutes: close the windows cleanly, pack and seal, stop the unit.
   An open live view with no input for 30 minutes closes too ("다시 열기").
4. **Memory and CPU caps.** `S/browser` gets a share of the plan: on the 3 GiB, 1.5 CPU team plan (no swap, 2 AI runs
   at once) we start with **one server browser at a time**, `MemoryHigh` 512 MiB, `MemoryMax` 640 MiB, `CPUQuota` 60%.
   A larger plan gets more slots (`browserSlots` in the plan file, set per plan in the private core; self-host:
   one slot per 2 GiB above 2 GiB, at most 4). P0's measurement may raise the 3 GiB plan to two slots. An OOM kill in
   the leaf is a crash (above) and the AI hears "this page was too heavy for the server browser".
5. **Concurrency and queueing.** At most 2 runs per server profile (not 4) and `browserSlots` browsers per team.
   A call that needs a busy slot waits in a first-in queue: up to 2 minutes for a chat ("서버 브라우저 순서를 기다리는
   중"), 15 minutes for a scheduled run; the idle browser that was used longest ago is stopped first to free a slot.
   Then it fails with plain words, nothing half done.
6. **Captcha and bot blocks from datacenter IPs.** Never solved by a service, never routed through other IPs. The
   extension marks a challenge page; the AI calls `browser_handoff`; the person solves it in the live view. A scheduled
   run with nobody watching stops at that step and sends the person one notice with "열어 보기". A site that blocks the
   server twice in a week gets one line for the AI: "this site often blocks the server browser; suggest the user's
   own Chrome".
7. **Live view reconnect.** The viewer's WebSocket reconnects with backoff (0.5 s to 10 s); the server keeps the
   screencast running 30 s after a drop and sends the last frame first. One viewer per profile; a second window takes
   over and the first shows "다른 창에서 보고 있어요". The hand-back state lives on the server, so a reload does not lose it.
8. **Server restart or update.** On stop, the supervisor closes every server browser and packs it (unit stop timeout
   20 s; a profile that fails to pack keeps its previous archive, never a half one). Turns are interrupted by a
   restart anyway; the next call starts the browser again with the login kept. The Chrome pin only moves forward; a
   build rollback that would open a profile with an older Chrome starts it with a fresh profile copy test first and,
   if Chrome refuses it, tells the person to log in again (P0 checks how Chrome behaves).
9. **Health checks.** Every 30 s: `Browser.getVersion` over the pipe (5 s timeout, two misses restart it) and the
   extension's link online. `/api/health` gains a `serverBrowser` part (slots, running, queued, last crash).
10. **Metrics and logs.** Starts, stops, crashes, OOM kills, queue wait p50 and p95, live view minutes, hand-offs,
    block pages per host, memory peak per browser (`memory.peak`). Logs hold host names only, never a path, query,
    page text, frame or key.

## Security model and attacks to test

Who may use it: only the owner, in their own turns (web, desktop, their scheduled runs). Never a guest, a phone turn
driving it, a restricted chat, another member, an admin, or an MCP app (P1). Tests in `tests/security/server-browser.test.ts`
and real-Chrome cases in `tests/linux/`:

1. Another member's turn names my profile id or `server`: refused as "No browser profile named …".
2. An admin opens my live view or my Settings row through the API: refused; no admin view exists.
3. A shared chat: others get no frames, no screenshots from the hand-off, and the card shows only the name.
4. SSRF from a page or the AI: loopback, the team's own ports, 10/172.16/192.168, 169.254.169.254, `fd00:ec2::254`,
   IPv4-mapped IPv6, decimal and octal IPs, DNS rebinding, redirects to them, WebSocket and WebRTC (`--force-webrtc-ip-handling-policy`) to them: all refused at the proxy.
5. `file://`, `chrome://`, `devtools://`, `view-source:`, other extensions: blocked by policy and guard, also from the
   viewer's input.
6. The viewer sends anything but the fixed input set (a raw CDP method, a huge key flood): refused and rate limited.
7. A sealed profile moved to another person, or an old blob after "지우기": does not decrypt.
8. A renderer escape in person A's Chrome cannot read person B's running profile (different DynamicUser uids, 0700).
9. The link port: a page cannot use it without the token; the token lives only in that profile.
10. A page draws a fake "Trina login" inside the view: the address line and frame around the view are Trina's own and
    show the real host; the live card never asks for a Trina password.
11. The AI reads a password field (`read_page`, `find`, screenshot during the hand-off): values never appear, calls
    on that tab wait while the person has control.
12. Clickjacking of the viewer: `frame-ancestors 'none'` on its page.

## What we will NOT build

Cookie or profile copy from the local Chrome; captcha-solving services; residential proxies or IP rotation; stealth or
fingerprint spoofing; Trina storing or typing passwords; sharing a server profile with teammates; more than one server
profile per person (P1); the person's own extensions in the server Chrome; a full remote desktop (VNC); recording or
replay of sessions; audio; the server browser for MCP apps (P1); a composer switch for where to run.

## Steps (smallest first)

0. **P0 spike (no product code, a measured note in the decision file).** On a 3 GiB, 1.5 CPU Lightsail box (x86 and
   arm64): headful+Xvfb against `--headless=new` on the 10 sites; memory peak with Gmail, Naver and Coupang open;
   screencast bandwidth and delay at 1280 px; the extension loads and links in Chrome for Testing; Chrome's sandbox
   under Ubuntu's AppArmor; pack and unpack time and size of a logged-in profile; Chrome's behaviour on an older
   binary. Output: slot count for the 3 GiB plan and the mode.
1. **P1a: the browser on the server, no UI.** Package group, supervisor, egress proxy, link port, `kind='server'`
   migration (check the highest number in `server/migrations/` on `dev` at build time), sealing, idle stop, queue,
   health. The AI can use `profile: "server"` on sites that need no login. Unit and security tests.
2. **P1b: the live view and the hand-off.** Viewer component in `web/` (used by the desktop app), the create card,
   `browser_handoff`, the Settings row with "열어 보기" and "로그아웃/지우기", i18n in the five app languages,
   ASKS.md entries, CONNECTIONS.md row, `changes/server-browser.md`, decision file
   `docs/decisions/<date>-server-browser.md`.
3. **P1c: scheduled runs.** A notice when a run stops at a login or a challenge; the "often blocks" hint.
4. **P2 (only if asked):** a per-task "서버에서 돌리기" choice; phone viewing; MCP apps with `mcp:browser`; the office Mac
   server (`--headless=new` there, no windows on its screen); more slots per plan.

## Decisions

To write in P1b: `docs/decisions/<YYYYMMDD>-server-browser.md` (the profile kind, routing, live view, sealing, limits,
P0 numbers). It extends, and does not replace: [20261128-trina-in-chrome](../../decisions/20261128-trina-in-chrome.md)
(a third place for the same tools), [20261128-browser-profiles-every-turn](../../decisions/20261128-browser-profiles-every-turn.md)
(the server is a profile like `app`, never a fallback), [20261207-browser-two-states](../../decisions/20261207-browser-two-states.md).
The srt rules of [20261123-chat-browser-render](../../decisions/20261123-chat-browser-render.md) do not change: a run's
own headless shell is a different thing.

## Risks

- Datacenter IPs: some sites will refuse the server browser whatever we do. Mitigation: hand-off, the hint, "내
  Chrome에서만". We say it plainly, we do not hide it.
- Memory on the 3 GiB plan: one slot at first; P0 numbers decide.
- Chrome for Testing is meant for testing: Google may change its terms or its sign-in may treat it differently. P0
  checks sign-in; distro Chromium is the fallback.
- A rollback to an older Chrome may not open a newer profile (step 8 above).
- Five app languages, web and desktop on three systems; the phone shows nothing new in P1.
- Hosted: server root is us. One honest line, and the person keeps sensitive sites local.
- Touches `pickProfile`, which every browser call uses: the existing `chrome-link` tests must stay green.

## Tests

- `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, `tests/unit/system-packages.test.ts`.
- Unit: `pickProfile` server rules (never a fallback, named, pinned, last used), slots and queue, sealing and AAD,
  supervisor restart and backoff with a fake Chrome, idle stop, the challenge marker.
- Security: the 12 attacks above (`tests/security/server-browser.test.ts`, `tests/linux/` with the real Chrome and proxy).
- Real e2e, walked by hand and scripted, on viewers Mac, Windows and Linux (desktop app) and the web (Chrome, Edge,
  Safari, Firefox): create, log in to our own test site with a password and a TOTP code in the live view (Korean IME
  typing included), hand back, the AI reads the logged-in page, restart the server, the login is still there, a
  scheduled run with every computer closed, a challenge page stops and asks, "로그아웃/지우기" logs out.
- Soak: 2 hours of a scheduled loop with `kill -9` of Chrome, an out-of-memory page and a server restart in the middle;
  memory stays under the cap and every run ends with an answer.

## Open questions (one recommendation each)

1. Mode: headful+Xvfb or `--headless=new`? **Recommend headful+Xvfb**, switch only if P0 shows equal sign-in and
   challenge results.
2. Slots on the 3 GiB team plan: one or two? **Recommend one** until P0 shows a real logged-in site under 450 MiB peak.
3. Trial and free teams: offer it? **Recommend yes, one slot, same features**, so people can try it; the plan file can
   set 0 later.
4. A per-task "서버에서 돌리기" in scheduled tasks now? **Recommend no**: the site list on the server row covers it;
   add the task choice in P2 only if people ask.
5. When a scheduled run's local profile is not connected, fall back to the server? **Recommend no**: it would log in
   somewhere the person did not choose; the run fails with the usual words and the person can move the site.
6. MCP apps (Claude Code, Codex) using the server profile? **Recommend not in P1**; add with its own decision later.
7. Chrome for Testing or distro Chromium? **Recommend Chrome for Testing**: one pinned version and sha256 on both
   architectures, the same version as the existing shell.
8. Self-host default: on or off? **Recommend on when the machine has 4 GiB or more**, with an admin switch off.

## Result

Filled in at the end.
