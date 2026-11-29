# The AI finds pages in the person's own browser history, behind Chrome's own prompt, never in a shared chat

- Date: 2026-11-29
- Status: accepted
- Supersedes: none (adds to [Trina in Chrome](20261128-trina-in-chrome.md))
- Branch: feat/browser-history-search (the owner, 2026-11-29: "Aside처럼 지난주에 본 그 페이지를 AI가 찾아 주고 기억하게";
  plan [20261129-0741-browser-history-search](../AGENTS/plan/20261129-0741-browser-history-search.md))

- **Ask:** "지난주에 본 그 페이지 찾아줘": the AI finds a page in the person's browsing history and can keep it as a memory,
  as Aside does. For Trina's own AI and the person's MCP apps.
- **Rule, the permission:** `history` and `sessions` are **optional** extension permissions (no install warning, so an
  update asks nothing and is not disabled: measured with `chrome.management.getPermissionWarningsByManifest` in Chrome
  158.0.8127.37; the four install warnings of 0.5.0 stay exactly the same). The first search the person asks for opens
  a small extension window (history.html) that says what it is for and what is left out; its Allow button shows
  Chrome's own prompt: "Read and change your browsing history on all your signed-in devices" (ko: "로그인한 모든 기기의
  인터넷 사용 기록 조회 및 변경"); `sessions` adds no line. Closing the window or Don't allow is a no; the AI is told not to
  ask again in that answer (over MCP: not for 10 minutes in that profile). Ending the link (Disconnect, revoked) drops
  the permission too: a later link, perhaps to another team, asks again.
- **Rule, what it reads:** `chrome.history.search` with the words and the range (plus `getVisits` so a range that ends
  before now gives the newest visit inside it) and, when asked, `chrome.sessions.getRecentlyClosed` (this computer
  only, never an incognito window's). Title, address, newest visit in the range, visit count; at most 100. Never:
  non-web addresses, the team's own addresses, account-security and password pages (the extension's hard blocks),
  banking, payment and crypto sites (`shared/src/sensitive-sites.ts`), office-network addresses; secret-looking query
  values and path parts become "…", user names and fragments with values or tokens go. The server checks the
  addresses again (web only, not the team's, not banking or payment). The AI is never told how many were left out (a
  count would say which kind of page matched). Incognito never writes to Chrome's history.
- **Rule, where:** the tool `search_browser_history` (query, when or from/to in the person's time zone, profile,
  max_results, recently_closed) is offered only in the person's own private chat from their own window, while they
  have a linked profile; never a scheduled run (nobody watches it, and a page or web result it read could ask it to
  search and send on), a shared or project chat (its answer and its prompts reach
  other people: the shared-chat browser notice is not enough for something this personal), a guest, Slack, a
  confidential, template or restricted run, or a sub-agent. Over MCP with `mcp:browser` (the person is at their app;
  the window may open). Unnamed, it searches every open profile of the person, one at a time.
- **Rule, nothing kept:** the result goes into that one tool answer. The step keeps the words searched, not the pages
  (step notes drop a search tool's result); the audit line has the count only. The engine's own session of that chat
  holds the tool answer like any other; when the chat is shared later, a turn there starts a fresh session (from the
  chat's messages) instead of resuming one whose branch searched the history. It counts as outside content like a page
  read (taint, read sources), so auto memory, the memory card and the save cards treat titles as text others wrote.
- **Rule, the switch:** Settings › Browser has one switch per profile, "Find pages in this profile's history" (default
  on: Chrome's prompt is the first yes). Off: the server refuses without asking the extension, and the extension drops
  Chrome's permission at once (`history.access`, and `historyOff` in hello for a browser that was away).
- **Rule, memory:** the prompt says history first, then the memories, for a page the person saw before. "Remember this
  page" for a page the search found would be refused by auto memory (an address from tool output), so such a memory
  goes on the memory card with its exact words when the person's own message asks to remember and every address in it
  is one the search found or the person wrote (`pageFromHistory`); their yes keeps it as theirs.
- **Rule, protocol:** new frames `history.search` / `history.result` / `history.asking` / `history.access`; the
  extension says `features: ['history']` in its auth frame and the server sends a search only to one that did (an
  older one is "too old to search history"). Older extensions skip the new server frames.
- **Why not ask at install:** a required `history` adds an install warning for everyone and disables the extension on
  update until people accept; most people never need it.
- **MCP:** an existing `mcp:browser` connection gets the tool (the owner asked for it under the existing per-profile
  rules); its results go to the person's own app and its model, as every browser tool's do. A separate consent scope
  is left as an owner decision.
- **Residual risk:** a page the AI reads can tell it to search the history and carry what it finds to a site. The
  profile's own site rules still limit where the AI can go, the address check stops long query strings, and banking
  and account pages are never in the results.
- **Store:** 0.6.0 is not uploaded while an earlier version is in review; the justification text is in
  `chrome-extension/store/history-permission.md`.
- **Left out:** other devices' tabs (`sessions.getDevices`), deleting history, the desktop app's own browser (it has no
  history of the person's), Firefox and Safari.
- **Tests:** `tests/unit/chrome-ext-history.test.ts`, `tests/unit/chrome-history.test.ts`,
  `tests/unit/remote-mcp-browser.test.ts` (search_browser_history), `tests/e2e/chrome-history.test.ts`.
- **Version impact:** minor (a new AI tool, a new optional extension permission, a setting and a migration).
