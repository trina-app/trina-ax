# Browser profiles: what "Once" covers, "Only these sites" everywhere, phones by device, a no for the session, links know their profile

- Date: 2026-11-30
- Status: accepted
- Supersedes: none (changes: the site rules of a profile ([20261128-trina-in-chrome](20261128-trina-in-chrome.md),
  [20261130-browser-one-card-and-stop](20261130-browser-one-card-and-stop.md)); MCP asks
  ([20261128-mcp-browser-tools](20261128-mcp-browser-tools.md)); app-led linking
  ([20261128-chrome-app-led-linking](20261128-chrome-app-led-linking.md)))
- Branch: fix/chrome-qa-run2 (QA run 2, 11-29: A-04, A-06, A-22, A-26, A-76, B-04, B-08, A-07/A-75 findings)

- **Ask:** the second full QA run found: "Once" for Wikipedia asked again for the next Wikipedia page in the same chat;
  "Only these sites" still opened a typed address and gave an AI-chosen one the normal card; a web chat from an iPhone
  drove the person's Chrome; "Don't allow" on the MCP approval page was followed by a new link on the next call;
  Settings hid the wrong profile row, the MCP list showed linked profiles as "not connected", connect_browser_profile
  said "not connected yet" after a link, and a relink left the old link as a second row.
- **Rule, "Once":** "Once" on a profile's site card allows that site (its registrable domain and subdomains) in that
  profile for the rest of the chat, in a private chat (one answer per site per chat, url-gate ①f's chat row), and for
  the rest of the answer in a shared or confidential chat (nothing is kept for a chat there). Nothing is kept for good:
  another chat asks again. "Open" on an address card (an address that is not plain) opens that address only.
- **Rule, "Only these sites":** a profile limited to its own list opens only its listed sites, on every path: an address
  the person typed, one the AI chose, a page's link, a script's address, an MCP app's call. The refusal comes before any
  card (no card asks for a site the profile would refuse). The extension hears the profile's list only, nothing the chat
  allowed or the person typed. An office-network address (an IP or a local name) still gets the office card; an office
  *name* is not looked up first, so it is listed to be used. A listed site's plain address opens with no card.
- **Rule, phones:** a turn whose window runs on a phone or tablet browser never uses the person's linked profiles. The
  device type decides (the window's User-Agent when it connected: iPhone, iPad, iPod, Android, other "Mobile"
  browsers; or Chromium's `Sec-CH-UA-Mobile: ?1`), never the window's width; the native phone app never did (its sessions are `mobile`). An iPad in desktop
  mode reads as a computer, as for Apple's banner.
- **Rule, a no in an MCP session:** "Don't allow" on the approval page is kept for the app's MCP session (an hour, or
  until the connection ends). The next call for the same site, address or office address there is told "the user
  refused …; do not ask for it again" with no new link. A new session (a new task) may ask once more; Settings › Browser
  can allow the site at any time.
- **Rule, a link knows its profile:** the desktop app keeps a random id for the computer
  (`<userData>/chrome/computer-id`; on Windows in the local, not roaming, app data, so a roaming profile never gives two
  computers one id) and names the profile it opened for a pair code: `<computer>:<browser>/<dir>`
  (ChromeAppProfile). The page asks for the code with it (`POST /api/chrome/pair` `appProfile`); the link keeps it
  (`chrome_links.app_profile`, migration 469). Settings › Browser, list_browser_profiles and connect_browser_profile
  match a link to the computer's profile by it first; such a link is never matched to another profile by name. Links
  made from the extension's own icon (no key) are matched by account and name as before. A code for the same profile of
  the same computer renews that profile's link (its sites and settings kept) instead of a second row.
- **Why:** each was a class, not one case: one consent layer (the chat's) leaked past the profile's own limit; width is
  not a device; an ask with no memory of its answer invites the AI to ask again; names collide ("Your Chrome" in three
  profiles), a folder does not.
- **Security:** the own-list check only narrows what opens. The refusal memory is per connection and session, in memory.
  `appProfile` comes from the person's own signed-in page: it can only rename which of their own links a code renews
  (anyone holding their session could link a browser anyway); it carries no path, only the folder name.
- **Connect from the extension:** one Connect click starts one pairing (the worker serializes it); the team's Cancel ends
  it at once; an address that is not a Trina AX team (its `/api/health` does not answer as one) or does not answer gets
  a plain error before any tab opens (a sign-in gate in front of a team, a redirect, 401 or 403, counts as a team: the
  tab shows it); Connect pressed again after a failed check checks again; a bare domain is accepted.
- **Office addresses over MCP:** a plain office address (an IP or a local name with no site name, no long or
  random-looking part) asks only the office question when that question will be asked; one already allowed as an office
  address keeps the address card, as before.
