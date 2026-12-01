# A call in a browser profile asks on one card; only a pressed Stop pauses an app; a no to history lifts

- Date: 2026-11-30
- Status: accepted
- Supersedes: none (changes: the address card for a call in a profile ([20261129-chrome-profile-allow-all](20261129-chrome-profile-allow-all.md),
  server/src/tools/url-gate.ts); what pauses an MCP app ([20261128-mcp-browser-tools](20261128-mcp-browser-tools.md));
  the history no ([20261129-browser-history-search](20261129-browser-history-search.md)))
- Branch: fix/chrome-final-qa (final QA 11-29: A-21, A-42, A-62, A-74)

- **Ask:** one page asked twice in the web chat: an address card (the AI-chosen address, percent-encoded, a radio list)
  and then the profile's site card. Quitting Chrome paused an MCP app for 30 minutes as if Stop was pressed. After one
  no (or a history window nobody saw), an MCP app's history search stayed refused for ten minutes, also after the
  person allowed it in a chat.
- **Rule, one card:** in a turn the person watches, an address the AI chose in one of their profiles that is plain
  (plainBrowserAddress, the MCP apps' rule: no random-looking part, no long query, path or fragment, no user name) and
  not an echo of what the AI sent is the profile's to decide: its site list opens it, or its site card asks (the site,
  four answers) and shows the whole address in words under the site. Not in a confidential chat, not in a profile
  limited to its own sites, not in a scheduled run. Every other address keeps the address card first.
- **Rule, the panel's page:** a turn sent from a profile's side panel may use the host of the page the person asked
  about (its address when they sent, that host exactly, not its subdomains), unless the profile is limited to its own
  sites; never an office address, a banking or payment site, the team or a hard-blocked page.
- **Rule, Stop:** `run.stopped` says `closed` when the run's window closed (the person closed it, or quit the
  browser). Only a pressed Stop (the popup, the debugging bar) pauses an MCP app's connection; after a closed window its
  next call opens a new window, or hears that the profile is not open. A chat's answer still stops either way.
- **Rule, history:** a profile where the person said no (ten minutes) or did not answer the window (two minutes) gets
  no window from an MCP app for that time, but is still searched quietly: a permission given since works at once and
  clears the no. A window nobody answered is not a no (the extension answers `needed`).
- **Why:** one consent per site is the model everywhere else (the MCP path, the desktop app); a second card for the same
  page is noise the owner rejected. The full address stays visible on the one card, so a path that carries data is still
  seen. Closing a window is not an instruction to stop an app for half an hour.
