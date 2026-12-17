# Chrome Web Store › Privacy practices

Answers for the developer console's "Privacy practices" tab. Keep them true to the code (`chrome-extension/src/`,
`chrome-extension/local/`); change them in the same PR as a change of permissions or of what is sent.
Permission lines updated for 0.18.0 (every permission asked at install, none at run time;
docs/decisions/20261217-chrome-ext-one-prompt.md). Written for 0.10.x: the extension works in two ways, with the user's Trina AX team, or alone with an AI app on the
same computer (Claude Code, Codex, Claude). Re-check every line against the 0.10 code before pasting.

## Single purpose

Let the user's own AI operate tabs of this browser when the user asks it to: the AI of the user's Trina AX team (in
their team's chat), or an AI app on the same computer such as Claude Code, Codex or Claude, through a small helper
program the user installed. The AI opens pages, reads them, clicks and types, and attaches files the user chose in the
team chat, in a separate window per task that the user can see and stop; and, when the user asks it to find a page they
visited, it looks it up in this profile's history.

## Permission justifications

- **debugger:** The AI reads and operates the tabs of its own task windows through the Chrome DevTools Protocol: it
  reads the page's text and structure, takes screenshots, clicks and types, and blocks requests to the user's team
  address and (after the AI ran a script on a page) to sites the user has not allowed. It is attached only to tabs in
  the AI's own task windows while it works (Chrome shows its "started debugging this browser" bar), detached after a
  minute without work, and limited by a fixed list of protocol methods; it never reads cookies or site storage.
- **tabGroups:** Each task's tabs are put in a named tab group ("Trina AX · <task>") so the user sees which tabs the AI
  uses, and the AI only uses tabs in its own group (also tabs the user drags into it).
- **storage:** Keeps the link to the user's team (its address, the link token, the team and account names) in
  local extension storage, and the running tasks' window ids in session storage. Nothing is synced.
- **alarms:** Reconnects to the team within a minute after Chrome put the extension's service worker to sleep, and
  closes a task's window after ten minutes without work.
- **activeTab:** When the user clicks the extension's icon, the popup reads the address of the tab in front to offer
  "Connect to <that team address>". Nothing else of the tab is read.
- **nativeMessaging:** Used for three things, all on the user's own computer, all with programs the user installed.
  (1) Standalone use: the extension talks to the small helper program the user installed with the one setup command
  (`trina-chrome`, registered with Chrome as a native messaging host for this extension's id only). The helper relays
  the browser calls of the AI app the user runs on the same computer (Claude Code, Codex, Claude) to the extension and
  the results back. It listens on a socket only this operating-system user can open, opens no network port and talks
  to no server. The user turns it on per browser profile ("Use with Claude Code or Codex" or "Connect all
  profiles"), sees which app is connected ("Claude Code connected") and can disconnect it. Which sites the AI may use
  is decided only by the extension from its own storage, never by the helper or the AI app. (2) Linking this profile
  through the user's own Trina AX desktop app on the same computer, when the user presses Connect for this profile in
  the app: the extension sends the app a one-time number the app put in the pair page's address and a hash of a secret
  only the extension keeps, and gets back a one-time code for the user's team. (3) The side panel's choice of an AI
  running on the same computer (Claude Code or Codex through the desktop app), which sends the panel's question and the
  answer between the extension and the app. Nothing else goes over native messaging. Chrome starts these programs only
  for this extension's id.
- **identity, identity.email (required from 0.18.0, asked at install):** Only to name this browser profile after the
  Google account it is signed in to, so the user and their AI can tell several profiles apart. The email
  (`chrome.identity.getProfileUserInfo`) is read only on the Connect screen and sent to the user's own team server
  once, at linking; the user can type another name instead. No sign-in, no tokens: the extension never uses
  `getAuthToken` or any Google API. It was optional before 0.18.0 and asked in a second Chrome prompt at Connect; users
  with several browser profiles asked for one prompt at install and none after it, as other browser-agent extensions do.
- **history, sessions (required from 0.18.0, asked at install):** Only when the user asks their AI in their own chat to
  find a page they visited before ("the page I saw last week"). Holding the permission does not let the AI read
  anything by itself: the first such request opens a small window of the extension that says what it is for, and only
  its Always allow (or the same answer on the team chat's first site question) lets the user's own team AI search.
  Chrome's install dialog shows "Read and change your browsing history on all your signed-in devices"; `sessions`
  adds no line. Before 0.18.0 both were optional and Chrome asked again in every browser profile. The extension only reads: it calls
  `chrome.history.search` / `getVisits` with the user's words and time range and `chrome.sessions.getRecentlyClosed`
  for tabs closed recently; it never adds, changes or deletes history and never reads other devices' tabs. It sends
  the matching pages' title, address, last visit time and visit count to the user's own team server, as the answer to
  that one request; banking, payment, crypto, sign-in and account-security pages, the team's own pages and non-web
  addresses are left out, and secret-looking parts of addresses (tokens, codes, session ids) are removed first.
  In standalone use the same list goes to the user's AI app on the same computer instead of a team server, under the
  same filters. Incognito windows are never in the history. The user can turn it off per profile in their team's Settings ›
  AI browser: every search in that profile is then refused (Chrome keeps the permission, the extension does not use it).
- **sidePanel:** The extension's chat opens in Chrome's side panel when the user clicks the
  extension's icon or presses its shortcut (0.6.0). It signs in with this profile's existing link to the team (no new
  sign-in) and talks only to the team server, or, when the user picks a local AI in the panel (Mac, desktop app), to
  that app on the same computer. The panel has a labelled "answering AI" menu, a "+" to attach a screenshot or a file
  (team AI only) and folds its steps once an answer ends. Only when the user leaves "This page" on (or presses Screenshot), the tab
  in front's title, address (without its query) and selected text (or a screenshot of it) are attached to that message
  for the user's team.
- **Host permissions (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`; required from 0.18.0, asked at
  install):** A Trina AX team can live at any https address (hosted or the organization's own server), so the
  extension cannot name it in advance. Used to read the team's connect page address in the tab Connect opened (for the
  one-time code) and to talk to the team server (link, WebSocket, file downloads for file_upload), and nothing else.
  Chrome's install dialog adds no line for them: the `debugger` permission already shows "Read and change all your
  data on all websites". No content scripts; no other site's data is read through host permissions; pages the AI works
  on are reached through the debugger on the AI's own task tabs. Before 0.18.0 the same patterns were optional and
  Chrome asked for the team's address at Connect in every profile.
- **Remote code:** No. All code ships in the package. The extension evaluates JavaScript in a web page only when the
  user's AI calls its `javascript_tool` on a site the user allowed; that code is data the AI sends for that one page,
  it never runs in the extension's own context, and the user sees each call in the chat (team) or in their AI app
  (standalone). In standalone use the same holds: the code comes from the user's own AI app, runs only in the page, only
  on a site the user allowed in this profile, and never on banking, payment or crypto sites even if allowed.

## Data usage (what the extension handles)

Check these types in the form (the same answers for both ways of use; only where the data goes differs):

- **Website content:** Yes. Text, structure and screenshots of pages in the AI's task tabs are sent to the user's own
  team server, or, used alone, to the user's own AI app on the same computer, only as the answer to the user's own AI
  request in their chat or app; from the side panel also the text the
  user selected on the page or a screenshot they took, only with that message.
- **Web history:** Yes, limited: the addresses of the tabs the AI drives (its task windows, or the tab the user asked
  about from the side panel) are sent with the AI's results, and the title and address of the tab in front when the
  user sends a side-panel message with "This page" on. From 0.6.0, and only after the user allowed the optional `history` permission: the title, address, last
  visit time and visit count of the pages that match the user's own request to find a page they visited (at most 100
  per request; banking, payment, account and team pages left out), sent to the user's own team server for that one
  request. From 0.18.0 the permission is given at install, but nothing is read until the user said yes once in Trina AX
  (the history window, or the first site question in their chat). The user's other tabs are never read.
- **User activity:** No (the extension does not monitor clicks, keys or scrolling of the user; it only sends the AI's
  own input events to its task tabs).
- **Personal communications:** No collection by the extension itself. If the user asks the AI to read a web mail page,
  that page's content is website content sent to the user's own team, as above.
- **Authentication information:** Yes, limited: when the user gives a password, a one-time code or an API key in their
  team's chat and asks the AI to sign in or enter it, the extension types it into the page the user named (it comes
  from the user's own team server, for that one action). It never reads passwords, cookies or site storage, never
  reads a password field's value back, and keeps nothing of what it typed. Its own link token is kept locally and sent
  only to the user's team.
- **Personally identifiable information:** Yes, limited: the name and the Google account email address of this
  browser profile are sent to the user's own team server once, at linking, so the user and their AI can tell the
  profiles apart. Linked through the desktop app, the app reads them from the browser's own profile list; linked in
  the profile, the extension reads the email on the Connect screen ("Know your email address", in Chrome's install dialog
  from 0.18.0) and sends it to the team once, at linking.
- **Health, financial and payment information, location:** Not collected by the extension. (Banking, payment and
  crypto sites need the user's explicit permission per site.)

Where the data goes: with a team, only to the team server the user connected (their organization's own Trina AX
address, hosted or self-hosted). Used alone with Claude Code, Codex or Claude, only to that app on the user's computer
through the local helper (no network port, no Trina server); from there the app passes what the user's request needs to
the AI provider the user chose (Anthropic, OpenAI), as with any tool of that app. In standalone use the site rules
(allowed sites, "all sites" in this profile) are kept in the extension's local storage in that profile and are never
sent anywhere; the helper and the local MCP server log no page text, typed text or addresses. The extension sends nothing to the developer or to third parties itself. In team use the team's server passes what
the AI needs for the user's request (for example a page's text or a screenshot) to the AI model provider the team
chose, which processes it only to produce the answer, as the privacy policy's "Trina AX in Chrome (browser extension)"
section says.

## Certifications (tick all three)

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

## Privacy policy

https://trina.app/privacy (what the developer console names; its section "Trina AX in Chrome (browser extension)", in
Korean and English, covers the extension).
