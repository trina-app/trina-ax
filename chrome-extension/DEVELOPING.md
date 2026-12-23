# <app> in Chrome: developer notes

The product page for people is [README.md](README.md). This file is for developers: how it works, building, testing,
guards and releases.


A browser extension that lets the team's AI use the person's own Chrome (also Edge and Brave) when they ask it to:
the sites they are already signed in to, in tabs they can watch. It works for every install type (hosted teams, the
office Mac, a self-hosted server), because the extension connects out to the team's own address. Design:
[docs/decisions/20261128-trina-in-chrome.md](../docs/decisions/20261128-trina-in-chrome.md).

The name, icons and words come from the branding at build time (`PRODUCT` in `shared/src/product.ts`,
`editions/trina/branding/chrome/`). The store listing text for the Trina edition is in [store/](store/).

## Build

```sh
bun chrome-extension/build.ts          # chrome-extension/dist/ (load this folder unpacked)
bun chrome-extension/build.ts --zip    # also chrome-extension/release/<artifactBase>-chrome-<version>.zip
bunx tsc -p chrome-extension/tsconfig.json --noEmit
bun test tests/unit/chrome-ext-*.test.ts
```

The version is `EXTENSION_VERSION` in `build.ts` (semver, plain numbers: the Web Store needs them). A change to anything
the zip is built from needs `bun run chrome:bump patch|minor|major` in the same PR (`chrome:check` and a guard test say
so). Releases have their own tag `chrome-v<version>`: [docs/RELEASE-CI.md](../docs/RELEASE-CI.md) section 16.

## Install for QA (unpacked)

1. Build (above).
2. Open `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`).
3. Turn on **Developer mode** (top right).
4. **Load unpacked** and pick the folder `chrome-extension/dist`.
5. Pin the extension (puzzle icon › pin) so its icon and badge stay visible.

Use a test profile and test data only (QA team on qa.trina.app). Never a customer's team.

## How it works

- **Connect (pairing, PKCE).** Open the team in a tab and click the extension's icon. The popup offers "Connect to
  <that address>" (or another address) and a name for this browser profile ("Work mail"); each profile is its own
  link; a typed address may leave out `https://`. Chrome asks to allow that one address (optional host access). The
  extension first asks `<team>/api/health` whether a team answers there (no answer, or another website: the popup says
  so at once and opens no tab), then makes a secret verifier and opens
  `<team>/connect-chrome?challenge=<sha256(verifier)>`. The signed-in team page shows the team and the account and
  asks Connect / Cancel; Cancel moves that tab to `/connect-chrome/done#cancelled` (the extension closes it and the
  popup is back on Connect, as when the tab is closed); Connect moves it to `/connect-chrome/done#code=…`. The extension reads the code from
  that tab's address, closes the tab and spends it with the verifier (`POST /api/chrome/redeem`). The link token is kept
  only in `chrome.storage.local`. A copied address or code is useless without the verifier.
- **Connection.** One WebSocket to `<team>/api/chrome/ws`; the token goes in the first frame. A ping every 20 s keeps
  the worker awake; an alarm reconnects within a minute after Chrome put it to sleep. Close code 4401 (the link was
  revoked in Settings) forgets the token. One attempt at a time: a worker that wakes calls `connect()` from several
  events at once, and only the current socket's close changes anything. A downloaded update is applied
  (`runtime.reload()`) once no task is going on (no call, no run with a call in its last ten minutes), since the ping
  keeps the worker from stopping. `pair.html#wake`:
  the desktop app opened a closed profile for the AI; the page minimises its window or closes itself
  (docs/decisions/20261207-browser-profile-opens-itself.md).
- **Tasks.** Every call names its run (a chat, a scheduled run, an AI app's MCP session, or one `task` of such a
  session: agents working at once over one connection each pass their own). Each run gets its own background window
  (never focused; Chrome raises a window when a page in it opens a tab or a popup, and `focus-guard.ts` then gives the
  focus straight back to the person's window) with one tab group "<app> · <task>"; it sees and drives only that group's
  tabs, and the helper lets only the session that used a run id first send calls for it. Calls of one run that need a
  window at once share one. At most 8 runs have a window at once (6 of AI apps on this computer): a new run takes the
  window of a finished run (the server's or app's `run.end`; that run is told on its next call), never one whose work
  goes on, else waits up to 45 s, then says busy (docs/decisions/20261223-chrome-runs-per-task.md). Runs
  whose helper port or team link went away count as finished. An MCP app's run
  closes when the server says its session ended (two minutes without a call); any run's window closes after 10 minutes
  without a call. Closing a task's window stops that task.
- **Title mark.** A tab the AI acts on says so in its title, `[<brand>] <title>` (brand: the first word of
  `PRODUCT.shortName`; never a profile name since 0.16.10, `docs/decisions/20261210-chrome-title-mark-plain.md`), so
  Chrome's Window menu on a Mac shows the AI's windows. A script in an isolated world keeps it while the site rewrites
  its title; a panel run's tabs get their real title back when it ends (or 11 minutes after their last call). The wake
  window (`pair.html#wake`) is marked too. Tool results, history search and the panel's page strip it, the
  `[<brand>|<name>] ` form of 0.15.0–0.16.9 too (`src/title-mark.ts`; plan
  `docs/AGENTS/plan/20261209-0806-chrome-trina-title-prefix.md`).
- **What a page can tell.** The extension adds as little as it can to what a site sees (a bot check reads it): no page
  script is injected into the page's own world (the page script runs in an isolated world, and nothing is added to the
  document before the page's own scripts), the DevTools Runtime domain is never enabled (console lines come from Log), the
  page is told it is focused and visible (the task window never is), and clicks, typing and wheel turns arrive as a
  person's devices send them (`src/input-events.ts`: the pointer moves over the page first, a key goes down and up for each
  letter, a wheel turns in ticks). What stays: Chrome's own "started debugging this browser" bar (it also makes the
  window's content a little shorter) and the debugger attach itself. Findings: [docs/decisions/20261129-chrome-extension-fingerprint.md](../docs/decisions/20261129-chrome-extension-fingerprint.md).
- **Settling.** No call sleeps a fixed time. After an action (click, keys, typing, a form value, a scroll) the call
  waits for a load it started, then until the page waits for no new request and its DOM has not changed for 250 ms
  (1.5 s at most), and says the new address when the page moved. navigate returns once the document is ready and quiet
  (or at the load event); a bot check page ("Just a moment...") gets up to 25 s to let the browser through. `wait`
  ends early once the page has loaded and stopped changing.
- **Sites.** The server sends with each call the sites this profile may use. A call on any other site does nothing and
  answers `site_needed`; the server asks the person in the chat and sends the call again. Hard blocks no server value
  lifts: the team's own addresses, this computer, extension stores, non-web
  pages, and office-network addresses without the office card (also a public name served from a private address).
  Rules: `src/sites.ts` (unit-tested).
- **Guards.** Requests from a driven tab to the team's addresses fail (CDP Fetch). After the AI runs a script in a
  page, that page's requests to sites nobody allowed fail until it navigates. Password and payment-card fields are
  typed into like any other (what the person gave; a result names the field's kind and length, never its value:
  docs/decisions/20261130-browser-like-claude.md). The extension runs a fixed list of DevTools Protocol methods (`src/cdp-methods.ts`, checked by a test):
  never cookies or site storage.
- **Secrets stay on their site** (`src/secrets.ts`, `src/taint.ts`; plan
  `docs/AGENTS/plan/20261206-0832-chrome-secret-taint-guard.md`). Secret-looking values in what the AI is given (page
  text and outlines, script results, network bodies, the page behind a screenshot, and a page's outline and text before
  the AI's script runs there) are recorded
  per run with the site that showed them, in memory and `chrome.storage.session` (never a log; a notice shows a masked
  prefix). A tool input that would take one to another site (navigate's address, javascript_tool code, typed text,
  form_input, with what was typed into the document before; a paste after a copy on the secret's site) is refused
  before anything runs, and before any site question. The check covers every run's secrets. While secrets are on record, every request of the AI's tabs (frames, workers,
  pages the AI never scripted, between calls too) is paused and its URL and body checked, and one that carries a secret
  to another site fails. Found as is, URL-encoded, base64, hex, in either case and split over query, form or JSON values.
  Same site (registrable domain) is fine, and the secret's own unscripted page sends what it likes. No question ever,
  also with "Allow all sites": the AI's result says it was blocked, and the popup shows a notice with "Allow these two
  sites" (that secret, from its site to that site, for this browser session).
- **Stop.** The popup lists the tasks working now, each with Stop. Closing Chrome's "started debugging this browser"
  bar stops all of them. A stopped task's window closes (its tabs' debugger goes with it, so the bar goes once no other
  task holds a tab), and the server is told (`run.stopped`, for a chat's run only when its hello said `runStops`): that
  chat's answer does nothing more and the AI asks what to do next. Only the stopped answer's calls are held, so the next
  message works at once. Disconnect closes every task's window. The chat's Stop cancels the call from the server.
- **History.** `history` and `sessions` are optional permissions (no install warning). The AI's
  `search_browser_history` sends `history.search` (only to a version whose auth frame said `features: ['history']`);
  the first one opens `history.html`, whose Allow shows Chrome's prompt (Don't allow is focused); a search with
  `ask: false` answers `needed` instead. Ending the link drops the permission. Pages go back as title, address, last visit and visit count, without the team's, account, banking and
  payment pages and with secret-looking query values removed (`src/history-filter.ts`, unit-tested). Settings ›
  Browser's switch off (`history.access`, `historyOff` in hello) drops the permission. Design:
  [docs/decisions/20261129-browser-history-search.md](../docs/decisions/20261129-browser-history-search.md).
- **Side panel.** While the profile is linked the toolbar icon (and Alt+Shift+T on a Mac, Ctrl+Shift+Y on Windows and Linux: Alt+Shift+T is Chrome's own key there) opens Chrome's side panel
  (`panel.html`): a chat with the team's AI as that person, the same chats as the app. The worker signs it in with the
  link token (`POST /api/chrome/panel-session`: a 12-hour session that reaches only the chat endpoints and ends with
  the link; the token never leaves the worker), and the panel uses the team's chat API and `/api/ws` with it. "This
  page" attaches the tab's title, address (no query) and selected text as a file; Screenshot attaches a PNG. A turn
  sent from the panel works on the tab the person is on (`run.here`: that tab joins the task's group in their own
  window; no script runs in it; the window is never closed). The screen talks to an engine interface
  (`panel-engine.ts`; the Trina engine is `panel-trina.ts`). Design:
  [docs/decisions/20261129-chrome-side-panel.md](../docs/decisions/20261129-chrome-side-panel.md).
- **Language.** The popup and the pair page speak the person's language the server sends in hello (their own, else the
  team's), else the browser's (`src/i18n.ts`; the tables are `src/messages.ts`).
- **Local engines (side panel).** `src/panel-local.ts` is an engine of the side panel that answers with the person's
  own Claude Code or Codex: it talks to the desktop app (Mac) over the native helper (`engine.status`, then one
  `connectNative` port per answer, Stop = `engine.cancel`, closing the port stops it too), and the app runs the CLI with
  fixed arguments under its own sign-in and its own Trina AX MCP (`desktop/src/main/local-engines.ts`,
  [decision](../docs/decisions/20261129-chrome-local-engines.md)). Its chats stay in this profile's storage; its words
  are `src/local-messages.ts`. Live test: `tests/e2e/chrome-local-engine.test.ts`.

Files: `worker.ts` (entry), `link.ts` (connection), `pairing.ts`, `calls.ts` (dedupe, deadline, stop), `runs.ts`
(windows and groups per task), `tabs.ts` (debugger, events), `tools.ts` (the tools, ported from the desktop pane),
`guard.ts`, `sites.ts`, `popup.*`, `panel.*` (the side panel), `panel-worker.ts` (its sign-in, the page, a
screenshot), `panel-targets.ts` (which tab a panel turn uses), `panel-engine.ts` / `panel-trina.ts`, `panel-md.ts`
(safe Markdown), `history.ts` and `history-filter.ts` (history search), `history-page.ts` + `history.html` (the window
that asks), `messages.ts` (six languages).

## Limits

What the guards cannot cover from an extension (`chrome.debugger` sees one tab's own targets, not the whole browser):

- After the AI runs `javascript_tool` in a page, that page's requests to sites nobody allowed fail (CDP Fetch on the
  tab, its frames, dedicated workers and, best effort, its service and shared workers), WebSockets are blocked
  (`Network.setBlockedURLs`), `RTCPeerConnection` is removed from the page and its frames, and a window it opens is
  closed. Still open, best effort only:
  - DNS lookups: a script can make the browser resolve a name built from what it read (`<link rel=dns-prefetch>`,
    `preconnect`, or a request that is then failed after its name was resolved). The lookup itself can carry data to
    that name's DNS server.
  - WebRTC from a frame created after the script ran, or reached in a way the removal missed; WebTransport.
  - A service worker the page registered earlier, outside the tab's own targets, if Chrome does not attach it to the
    tab.
  - Navigation-time beacons sent while the page unloads may leave before the next guard check.
  - A tab or window the scripted page opens is closed as soon as Chrome reports it (`tabs.onCreated`); its first
    request can already be on its way by then.
- The secret guard knows a secret only once the AI was given it (as text, a screenshot, or the page its script runs in),
  and only values that look like keys or tokens. Each request is checked on its own: a secret a page sends in many
  small pieces over several requests, or encrypts first, is not caught. Headers, WebSocket frames of pages the AI never
  scripted, popup windows and service workers of such pages, and a tab after its debugger let go (a minute without
  calls) are not watched; a secret only reaches such a page through an input the guard already checked (same site or
  an allowed pair). A paste is checked against the site the AI last copied on; a drag between pages is not. A body the
  extension cannot read (a file or a stream) does not go to another site while secrets are on record.
- A page's own popup window (window.open with features) cannot join a tab group: it stays the person's window and the
  AI cannot use it. While the AI's script lives in the opener, such windows are closed at once.
- When Chrome takes the debugger away (the person closes the "debugging" bar, or opens DevTools on the tab), a scripted
  page is sent to about:blank so it never keeps running unguarded.
- The debugger lets go of a tab a minute after the AI's last call there (a scripted page: three minutes, then it goes to
  about:blank), at once when the task stops or its window closes, and any debugger of this extension on a tab of no
  task is let go every minute and when the extension starts. Chrome keeps its "debugging" bar a few seconds after the
  last one lets go.
- The office-network check after a page loads skips a response whose server port differs from the address's (a proxy);
  a proxy listening on exactly 80 or 443 would see its pages stopped.

## Publishing

The store item exists (0.1.0 was uploaded by hand with the listing from [store/](store/)). Later versions go out through
the tag `chrome-v<version>` and `.github/workflows/chrome-extension.yml` (Chrome Web Store API; Edge Add-ons when turned
on): how to cut one, the one-time store sign-in and the compatibility rules are in
[docs/RELEASE-CI.md](../docs/RELEASE-CI.md) section 16. The listing text, screenshots and privacy answers stay in the
dashboard (the API does not change them): update them there by hand from [store/](store/).
