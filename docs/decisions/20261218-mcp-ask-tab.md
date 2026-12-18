# An outside AI app's site ask opens as a tab in the browser profile it uses

- Date: 2026-12-18
- Status: accepted
- Supersedes: the link-only part of "Asks" in [20261128-mcp-browser-tools](20261128-mcp-browser-tools.md)
- Branch: feat/mcp-ask-tab (the owner, 2026-12-18, after a claude.ai session pasted a bare `/browser-ask/<id>` link and
  needed "go on" after the person allowed; plan [20261218-0648-mcp-ask-tab](../AGENTS/plan/20261218-0648-mcp-ask-tab.md))

- **Ask:** for outside apps (claude.ai, Codex, Claude Code over Trina AX MCP) the site ask should open as a tab in the
  Chrome profile the AI uses, not only as a link in the AI's text. The person decides there and the AI goes on by itself.
- **Rule:** when an MCP app's call makes a new ask (a site, an address, an office address) in a profile whose extension
  said `ask-tab` (0.18.3 and later; 0.18.2 was never released) and is online, the server sends that profile `ask.open` with the ask's id once. The
  extension opens `<its own team origin>/browser-ask/<id>` as a tab of the profile's last focused normal window
  (a new window when there is none); it never opens an address the frame carries. The AI is told a tab
  opened there and to call the same tool again at once; that call waits for the decision (#1533, within one call's
  wait budget). No tab could open (the profile is not online, an older extension): the link in the text as before. The
  notice in the person's open Trina windows stays. The page decides, as before: the app never does. The tab opens in the
  person's own window, never in an AI task's window (a run's), leaves any tab group, and opens once per ask id. It is
  the active tab and brings its window to the front at most once a minute; inside that minute it opens inactive (only
  in the tab strip), since Chrome raises the window for an active tab. The answer that
  says the person has not decided yet keeps the link, so a closed tab still leaves a way to decide.
- **Apps that declare URL elicitation get the tab too** (amended 2026-12-18 after the real-Chrome walk of 0.18.2; the
  owner's rule that Codex works as well as Claude Code): `codex exec` declares it but shows nothing, so with the tab
  skipped its call waited 3 minutes with no tab and no link. A second place to decide is far better than none. The
  elicitation wait is cut to what is left of the call's 50 s budget (Codex's tool timeout is 60 s); after it, the same
  "not decided yet" answer with the link.
- **Known:** another browser-control tool the person runs in the same profile could click the ask page; that was already
  true of the link.
- **Why the team page and not the extension's own window:** the decision and what Always keeps stay in one place, the
  signed-in team page the person already uses for these asks; the extension only shows it. A profile not signed in to
  the team goes through the sign-in first, like any team link.
- **Left out:** Trina's own chat (its in-chat card already asks there); closing the tab after the decision.
- **Tests:** `tests/unit/remote-mcp-browser.test.ts` (sent once, only with `ask-tab`, the wording, the older extension's
  link), `tests/unit/chrome-ext-link.test.ts` (the extension says `ask-tab`, builds the address from its own origin, a bad
  id opens nothing, no window: a new one).
- **Version impact:** extension 0.18.3, the first release with the tab (0.18.2 carried it first but was never released;
  the real-Chrome walk's fixes went into 0.18.3); server patch.
