# An outside AI app's site ask opens as a tab in the browser profile it uses

- Date: 2026-12-18
- Status: accepted
- Supersedes: the link-only part of "Asks" in [20261128-mcp-browser-tools](20261128-mcp-browser-tools.md) for apps
  without URL elicitation
- Branch: feat/mcp-ask-tab (the owner, 2026-12-18, after a claude.ai session pasted a bare `/browser-ask/<id>` link and
  needed "go on" after the person allowed; plan [20261218-0648-mcp-ask-tab](../AGENTS/plan/20261218-0648-mcp-ask-tab.md))

- **Ask:** for outside apps (claude.ai, Codex, Claude Code over Trina AX MCP) the site ask should open as a tab in the
  Chrome profile the AI uses, not only as a link in the AI's text. The person decides there and the AI goes on by itself.
- **Rule:** when an MCP app's call makes a new ask (a site, an address, an office address) in a profile whose extension
  said `ask-tab` (0.18.2 and later) and is online, the server sends that profile `ask.open` with the ask's id once. The
  extension opens `<its own team origin>/browser-ask/<id>` as the active tab of the profile's last focused normal window
  (a new window when there is none); it never opens an address the frame carries. The AI is told a tab
  opened there and to call the same tool again at once; that call waits for the decision (#1533, within one call's
  wait budget). No tab could open (the profile is not online, an older extension): the link in the text as before. The
  notice in the person's open Trina windows stays. The page decides, as before: the app never does. The tab opens in the
  person's own window, never in an AI task's window (a run's), leaves any tab group, takes the focus at most once a
  minute, and opens once per ask id; an app that shows the page itself (URL elicitation) gets no tab. The answer that
  says the person has not decided yet keeps the link, so a closed tab still leaves a way to decide.
- **Known:** another browser-control tool the person runs in the same profile could click the ask page; that was already
  true of the link.
- **Why the team page and not the extension's own window:** the decision and what Always keeps stay in one place, the
  signed-in team page the person already uses for these asks; the extension only shows it. A profile not signed in to
  the team goes through the sign-in first, like any team link.
- **Left out:** Trina's own chat (its in-chat card already asks there); closing the tab after the decision.
- **Tests:** `tests/unit/remote-mcp-browser.test.ts` (sent once, only with `ask-tab`, the wording, the older extension's
  link), `tests/unit/chrome-ext-link.test.ts` (the extension says `ask-tab`, builds the address from its own origin, a bad
  id opens nothing, no window: a new one).
- **Version impact:** extension 0.18.2 (patch bump by the owner's number; 0.18.1 is still in Web Store review, no
  `chrome-v` tag pushed); server patch.
