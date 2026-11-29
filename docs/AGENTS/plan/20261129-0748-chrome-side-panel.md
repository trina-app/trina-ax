# A chat with Trina in Chrome's side panel, about the page the person is on

- Date (UTC): 2026-11-29 07:48
- Branch: `feat/chrome-side-panel`
- Status: done
- Where: chrome-extension/ (the panel), server/src/chrome/ and server/src/auth/ (the panel's sign-in from the link),
  server/src/chat/turn.ts + tools.ts (the panel's turn acts in that profile's tab). Why: the owner wants what Aside and
  Claude in Chrome have: talk to Trina right inside Chrome about the page you are on, with no sign-in per profile.
- Version impact: minor (a new surface of the extension, a new endpoint, a migration; nothing removed). Extension: minor
  (`chrome:bump minor`, a new permission `sidePanel` without an install warning).

## Goal

A person who linked a Chrome profile opens Trina in Chrome's side panel (toolbar icon, or Alt+Shift+T / ⌥⇧T), picks
one of their recent Trina chats or starts one, and asks about the page in front of them. Trina's answer streams in the
panel; when it needs the browser it acts in that same profile, on the tab they are looking at, with the cards and
permissions they already know. It is the same chat as in the app (one history), linked back to it. The AI is the
team's Trina AI (whatever engine the team uses); nobody signs in to Claude or Codex per profile, and the profile needs
no sign-in to the team either: it uses the link it already has (also a profile linked through the desktop app).

## Scope

In (PR 1, the team's Trina AI):
- **Opening.** Linked: the toolbar icon opens the side panel (`chrome.sidePanel`, openPanelOnActionClick); the
  shortcut `Alt+Shift+T` too. Unlinked: the icon opens the popup as today (Connect, incl. app-led linking), and the
  panel, if open, shows "연결" (Connect) which opens the same flow. The popup's linked screen (name, tasks with Stop,
  Disconnect) opens from the panel's ⋯ menu.
- **Sign-in from the link (server).** `POST /api/chrome/panel-session` with `Authorization: Bearer <link token>`
  returns a short session (12 h, its sha256 in `sessions` with `chrome_link_id`). It works only for the panel's
  endpoints (`auth/panel-endpoints.ts`, deny by default, like the guest list; raw routes refused except `/api/ws`),
  ends with its link (Disconnect, 30 days unused, sign out everywhere: ON DELETE CASCADE + its sockets closed), and is
  never listed as a device. A guest: 403. At most 3 live per link (the oldest goes). Audited `chrome.panel_session`.
  Answered cross-origin to extension origins only with a bearer token (no cookies), as redeem is.
- **Chat.** Chat list (recent: `GET /api/chats`), New chat, messages (`/messages`), send, Stop, streaming over
  `/api/ws` with the bearer subprotocol (a window of the person, as the phone's). Cards: `ask_user` and `browser_site`
  (Once / Always / all sites / No) in the panel; `connect_service` and `dev_env_site` say "Open in Trina" (link). Steps
  as short lines. Answer text as safe Markdown (DOM nodes, never innerHTML). "Open in Trina" opens `<team>/chat/<id>`.
- **This page.** A chip "이 페이지" (on by default when the panel opens on a web page, off after sending): the message
  starts with a short quote block of the tab's title, address and selected text (selection read with the debugger in
  an isolated world, at most 4000 characters; never on a hard-blocked page: there only title and address are sent; the
  extension's own pages and the team's pages: nothing). It is part of the message text, so the app shows it too.
- **Attach.** "Attach this page" (its text as `page.md`, read the same way) and "Screenshot"
  (`chrome.tabs.captureVisibleTab`, else CDP `Page.captureScreenshot`) upload with `POST /api/uploads`.
- **The AI acts here.** A turn from the panel's window: the server routes its browser calls to that panel's profile
  first (`chromeCurrent`), tells the AI it is in that profile's side panel, and marks the calls `run.here`. The
  extension then uses the person's own window for that run: the tab they are on joins a tab group "Trina · <chat>"
  in that window (as Claude in Chrome does), new tabs open in that group, nothing new is focused; ending the run
  ungroups the tabs and lets the debugger go, never closes the person's window. Without `here` nothing changes (the
  background window per task). Site rules, cards, "Allow all sites in this profile", hard blocks, Stop: unchanged.
- **Language.** The panel speaks the person's language (hello's locale; ko/en and the other four in messages.ts).
- **Shared chats.** Unchanged server rules (the browser notice once per place, the change card where others wrote).
- Store notes only (not uploaded: a review is pending): the `sidePanel` permission's justification and the listing's
  new line in `chrome-extension/store/`.
- Benchmark lane in the scratchpad bench (panel + Trina AI) for a later run.

Out (PR 2, right after, its own plan): an engine picker in the panel, "Trina" / "Claude Code" / "Codex": Claude Code
and Codex run on the person's own computer under their own login, through the desktop app (native messaging), with
the Trina AX MCP browser tools pointed at the same profile; plain steps when the app, the CLI or its login is missing.
Also out: voice, a phone, Firefox/Safari, regenerate/edit/branches in the panel (open the app), file previews.

## Steps

1. Migration `467_b_chrome_panel_sessions.sql`: `sessions.chrome_link_id TEXT REFERENCES chrome_links(id) ON DELETE
   CASCADE` + index. Number checked against dev (B range, 466 the highest).
2. Server: `chrome/panel.ts` (mint, end with link, close sockets), `auth/panel-endpoints.ts`, enforceAuth + session
   middleware path fence, CORS for extension origins with bearer on those paths, `AuthInfo.session.panel`, devices list
   leaves panel rows out. Contract `chromePanelSession` in `shared/src/api/chrome.ts`; `BrowserCall.run.here`.
3. Turn: panel window → that link first, `run.here`, one prompt line.
4. Extension: manifest (`sidePanel`, `side_panel.default_path`, `commands`), worker (panel session, page context,
   capture, panel targets), runs.ts (`here` runs in the person's window), panel.html/ts/css, popup embed, messages.
5. Docs: decision `20261129-chrome-side-panel.md`, CONNECTIONS.md row, extension README, changes note, store notes.
6. Tests: unit (panel session scope/ending/CORS, run.here routing, runs here-mode, panel markdown), security test,
   real-extension e2e (open panel, ask about the page, AI acts in the same tab), manual check in real Chrome with
   throwaway profiles (screenshots in scratchpad/trina-chrome/panel/).

## Decisions

`docs/decisions/20261129-chrome-side-panel.md`. Changes "Why not reuse the person's team session in the extension" of
[20261128-trina-in-chrome](../../decisions/20261128-trina-in-chrome.md): the link token still never becomes a full
session; it mints a panel session limited to the panel's endpoints. Takes "a chat side panel" off its "Left out".

## Risks

- Security: a link token now reaches chat (it could already drive the person's browser). Limited to a fixed endpoint
  list, short-lived, ends with the link, audited; no files, settings, admin, people or rooms endpoints.
- The person's own tab is driven (not a background window): only on a turn they sent from the panel; Stop and closing
  the debugging bar stop it; the tab is never closed by us.
- Migration number: 467 (component B's range; 466 is the highest b on dev).
- Extension and server versions: an older server has no panel-session endpoint (the panel says to update the team);
  an older extension ignores `run.here`.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, `bun run chrome:check`,
`bun test tests/unit/chrome-*.test.ts` and the new tests, `tests/security/chrome-*.test.ts`, the extension e2e.

## Result

Built as planned, with the two review rounds' changes:
- The panel session is refused by the session lookup itself outside the panel's endpoints (deny by default, raw routes
  included), only by its bearer token; the panel answers only `ask_user` and `browser_site` cards; its socket hears only
  its chats' events and only listens; one session is shared by every panel of the profile (no minting loop).
- "This page" is an attached file (`page-<host>.txt`, address without query), not the message text; screenshot kept,
  "attach this page" as its own button cut (the chip covers it).
- The person's tab: no script and no close there; a pinned tab or one in the person's own group is seen where it is;
  closing the window stops every panel run in it.
- The panel's screen talks to an engine interface (`panel-engine.ts`) so the local Claude Code / Codex engines (their
  own PR) plug in; the picker shows once there is more than one engine.
- Migration 467 (B range), extension 0.6.0. Checked end to end in the unpacked extension (e2e) and in Chromium's real
  side panel with a throwaway profile (Korean). PR: see the branch's pull request.
