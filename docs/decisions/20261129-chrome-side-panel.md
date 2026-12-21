# Trina in Chrome's side panel: the profile's link signs the panel in, and a turn from it works on the tab the person is on

- Date: 2026-11-29
- Status: accepted
- Supersedes: "Why not reuse the person's team session in the extension" and "a chat side panel" in "Left out" of
  [the AI's browser in the person's own Chrome](20261128-trina-in-chrome.md) (the link token still never becomes a full
  session); "Rule, runs and tabs" there, for a turn sent from the panel only
- Branch: feat/chrome-side-panel (the owner, 2026-11-29: a side panel chat like Aside's and Claude in Chrome's, "NO
  extra login per profile"; plan [20261129-0748-chrome-side-panel](../AGENTS/plan/20261129-0748-chrome-side-panel.md);
  product + security review round 1)

- **Ask:** talk to Trina right inside Chrome about the page you are on, with the team's own AI (whatever engine the
  team runs), in every linked profile, without signing in to the team, Claude or Codex again per profile.
- **Rule, opening:** while the profile is linked the toolbar icon opens Chrome's side panel (`chrome.sidePanel`,
  permission `sidePanel`, no install warning), and Alt+Shift+T does too; while it is not, the icon opens the popup
  (Connect, also app-led linking) and the panel shows the same Connect. The popup's linked screen (name, tasks with
  Stop, Disconnect) opens from the panel's ⋯.
- **Rule, signing in:** the panel asks the worker, which posts the link token (`Authorization: Bearer`) to
  `POST /api/chrome/panel-session` and gets a session of that person for 12 hours (`sessions.chrome_link_id`, migration
  467). The link token never leaves the worker. A panel session:
  - reaches only the panel's endpoints (`server/src/auth/panel-endpoints.ts`: chats, messages, Stop, the cards of a
    running answer, attachments) and the realtime socket. The session lookup itself refuses it anywhere else (deny by
    default, raw routes included), only by its bearer token (never a cookie), never for a guest;
  - since 2026-12-21 also reaches the person's own send queue of a chat (`GET/POST /api/chats/:id/queued`,
    `DELETE …/queued/:itemId`, `POST …/queued/send-now`, `POST …/queued/stop-sends`; not edit or the editing hold) and
    hears its `chat.queue` event, so a message sent during an answer waits as on the web
    ([plan](../AGENTS/plan/20261221-0214-chrome-panel-send-queue.md));
  - answers only the cards the panel shows (`ask_user`, `browser_site`), never makes a room's side chat;
  - hears only its chats' events on the socket (no rooms, files, people, notifications or presence) and only listens
    there (its frames other than ping do nothing: no typing, looking or presence of its own);
  - one session for every panel of the profile (the worker keeps it; a refused one is replaced once, not per window);
  - is not one of the person's devices; at most 3 live per link (the oldest ends); it ends with its link (Disconnect,
    30 days unused, sign out everywhere, a password change; rows by ON DELETE CASCADE, sockets closed at once).
    Audited `chrome.panel_session` with the link.
  - Cross-origin answers only to the extension's own ids (store, Edge, the dev id), only with a bearer token, never
    with credentials. The bearer token is the boundary (the dev id's key is public).
- **What this opens (said plainly):** a link token could already drive the person's browser profile; now it can also
  send messages as that person, so it reaches what their AI reaches (team files they may read, their connections).
  Everything the panel sends shows in the app's chat, which is the same chat. Not taken from the review: a "from
  Chrome" label on such messages in the app (lean UI; it is the person's own message, as from any of their devices).
- **Rule, this page:** a chip "This page: <title>" (on when the panel opens on a web page, off after a send, off by
  default in a shared or project chat, which then says who sees it). On, the message gets a small attached file
  `page-<host>.txt` with the tab's title, its address without query and fragment, and the selected text (at most 4000
  characters, read with the debugger in an isolated world). An attached file, not the message text: the AI reads it as
  material, never as the person's words (the prompt says so). On a page the AI never uses (the team's own, account
  security, browser pages) only title and address go, and no screenshot. "Screenshot" attaches a PNG of the tab.
- **Rule, the AI acts here:** a turn sent with a panel session (its link, carried with the turn)
  goes to that profile first (`chromeCurrent`), the prompt says the person writes from that profile's side panel and
  that "this page" is the tab they look at, and its calls there carry `run.here`. While that window's panel is open
  the extension uses the person's own window for the run: the tab that was in front when they sent joins a tab group
  "<app> · <chat>" there (a pinned tab or one in a group of their own is seen where it is, not moved); new tabs the AI
  opens (also by its own clicks while it works, never a tab the person opens between its calls) join that group; no
  window is focused or raised (the AI may bring a tab of its task to the front in that window while it works, as Claude
  in Chrome does); the run never holds one of the background-window slots. Its end (10 minutes without a
  call, Stop, Disconnect) ungroups the tabs and lets the debugger go; the person's window is never closed. No script of
  the AI's runs in the tab the person was on (letting go of a scripted page sends it to about:blank, which would take
  their page away): it opens the page in a new tab of the task for that; nor does it close that tab. Closing the window
  stops every panel run in it. Without `run.here` (another window, an older
  server, the panel closed) nothing changes. Site rules, cards, "Allow all sites in this profile", hard blocks and Stop
  are those of [the AI's browser in the person's own Chrome](20261128-trina-in-chrome.md).
- **Residual risk (owner's choice, Rule A):** with "Allow all sites in this profile" on, a page the person asked about
  can talk the AI into acting on their live signed-in tab without a card; it is the profile the person chose to allow
  everything in, and the debugging bar, the badge and Stop show and end it.
- **Rule, engines:** the panel's screen talks to an engine interface (`chrome-extension/src/panel-engine.ts`: start,
  state, events, recent chats, open, send, cancel, answer). This version ships the team's Trina AI
  (`panel-trina.ts`). The person's own Claude Code and Codex on their computer (through the desktop app, under their
  own login, never paid or held by Trina) plug in as further engines in their own PR; the screen shows a picker once
  there is more than one.
- **Left out:** voice, a phone, regenerate / edit / branches and file previews in the panel (Open in the app), a
  connect card or a dev-environment card in the panel (Open in the app), Firefox and Safari.
- **Tests:** `tests/unit/chrome-panel.test.ts` (sign-in, scope, CORS, ending, events, run.here routing, cards),
  `tests/unit/chrome-ext-panel.test.ts` (Markdown, this page, hereRun, panel ports), `tests/e2e/chrome-panel.test.ts`
  (the unpacked extension: ask about the page, the AI types and clicks in the same tab, the answer streams in).
- **Version impact:** minor (a new surface, a new endpoint, a migration; nothing removed). The extension: minor
  (0.6.0).
