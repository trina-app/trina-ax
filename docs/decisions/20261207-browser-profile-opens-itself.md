# A closed browser profile opens by itself when the AI needs it; one connection per extension

- Date: 2026-12-07
- Status: accepted
- Supersedes: none. Amends [20261129-mcp-connect-browser-profile](20261129-mcp-connect-browser-profile.md) (the server
  may ask the desktop app to open a linked profile, not only to link one) and
  [20261130-browser-relink-and-phone](20261130-browser-relink-and-phone.md) (a relink closes the old token's socket as
  replaced, not revoked)
- Branch: feat/chrome-auto-open-profile (the owner, 12-07: the AI said it could not reach the Mac's Chrome profile and
  asked them to open Chrome; the profile, once open, connected and dropped again for minutes)

- **Ask:** when the AI needs one of the person's linked browser profiles and it is closed, the desktop app on the
  computer that holds it opens it, waits for its extension and the call goes on. No question, no confirm dialog. The
  window stays out of the way. Mac, Windows and Linux alike.
- **Rule:**
  - A link knows its profile (`app_profile`: `<computer>:<browser>/<folder>`, kept since 20261205). A desktop window
    whose device says the same computer id is that computer's app. Only that app is asked (`chrome.computer` op
    `open`); a window of another computer, a web page or a phone never is.
  - Asked when a browser call is refused only because its profile is closed: the profile the call names, the closed
    profile whose sites hold the address, or (no profile open at all and no app browser) the one this answer used last,
    else the only closed one on this computer that can open. Several and none named: the AI asks as before.
  - The same for the in-app AI (chat) and the person's own MCP apps: the person's own link, for their own call.
  - The app opens the profile with the browser's own `--profile-directory` (an argument list, no shell). A running
    browser opens the extension's page `pair.html#wake` there (extension 0.13.0 and later; an older one gets a plain
    window); the page closes itself when the profile has another window, else minimises its window, since a profile
    with no window does not run its extension. A browser that is not running starts on the profile and nothing more.
    No pair code, no nonce: the link is not renewed. The app's window takes its focus back when it had it.
  - The server waits up to 25 s for the link to come online, one attempt per link at a time, at most 3 openings per
    link per 10 minutes (a profile that never connects is not opened again and again). Two calls for one profile share
    one opening; each stops waiting on its own Stop at once. Each opening is in the audit log
    (`chrome.profile_open`, with its outcome).
  - The profile list in the AI's prompt says such a profile "opens by itself" (only while a desktop app of that
    computer that can open it, 0.43.0 or later by its window's version, is open), so the AI just calls the tool instead of
    asking the person to open Chrome. The chat's check reads the live connection, not the turn's start, so a profile
    opened during an answer is usable in that answer.
- **Root cause of the flapping (fixed with it):** the extension's worker calls `connect()` from its top level and from
  the event that woke it (an alarm, onStartup, onInstalled) in the same moment. `connect()` checked "no socket" before
  `await loadLink()`, so both passed and two sockets authenticated with one token. The server replaced the first
  (4409), and the first socket's `onclose` cleared the shared ping timer and set the extension offline although the
  second socket was the live one. With no pings the MV3 worker slept after 30 s, its socket died, and the next alarm
  raced again. Reproduced with a temp Chromium profile and the dev server: every cold start opened two sockets and the
  survivor sent no ping for 30 s. Now `connect()` is one attempt at a time, each socket pings on its own and only the
  current socket's close changes anything.
- **Also:** a relink while connected (the app's "Open" button, the pair page) renews the token of the same link; the
  server closed the old socket as revoked, and an extension that saw it before its pair page saved the new token forgot
  the new link. The server now closes it as replaced, and the extension, on any close, keeps a newer token it finds in
  its storage and connects with it. A link closed as replaced by another install with the same token (a copied profile
  folder) waits 30 s before trying again, so two copies do not take the link from each other every second.
- **Also:** Chrome applies a downloaded extension update only when the worker stops, which the 20 s ping never allows
  while Chrome runs (a profile kept 0.10.3 for a week). The worker reloads itself on `onUpdateAvailable` once no task
  is going on: no call running and no run with a call in its last ten minutes (the same idle limit that closes a run's
  window), checked again on each minute's alarm. A reload clears session storage, where a task's window, tab group and
  the secret guard's state live, so it never lands between two steps of a task.
- **Not:** no new button or setting. The Settings "Open" button keeps its relink path.
- **Later:** [20261207-browser-two-states](20261207-browser-two-states.md): a profile this rule opens reads Connected
  for people and the AI (no "Closed", no "opens by itself" line); else Not connected with one reason.
  [20261207-windows-cold-start-wake](20261207-windows-cold-start-wake.md): a browser that is not running also gets
  the wake page once it is up, and the app takes its focus back on Windows too.
