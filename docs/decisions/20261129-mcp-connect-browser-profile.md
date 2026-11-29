# The person's MCP app (and Trina's own AI) links their browser profiles itself, through their open desktop app

- Date: 2026-11-29
- Status: accepted
- Supersedes: none (extends [20261128-mcp-browser-tools](20261128-mcp-browser-tools.md) and
  [20261128-chrome-app-led-linking](20261128-chrome-app-led-linking.md))
- Branch: feat/mcp-connect-browser-profile (the owner, 2026-11-29: "클로드나 코덱스로 바로 쓰더라도 프로필 연결 바로바로 할
  수 있도록 해줘야 한다", "클로드, 코덱스 사용자도 편하게 사용할 수 있어야 해."; plan
  [20261129-0129-mcp-connect-browser-profile](../AGENTS/plan/20261129-0129-mcp-connect-browser-profile.md))

- **Ask:** someone who uses Trina only from Claude Code, Codex or Claude must be able to connect a browser profile right
  there, without opening Trina's Settings.
- **Rule, the tools:** with `mcp:browser`, `list_browser_profiles` also lists the profiles of the person's computer that
  no link of theirs matches (state `not connected`, `extensionInstalled`, id `<browser>/<folder>`), read now by their
  open desktop app; linked ones say `state: connected`. `connect_browser_profile` (`profile`: a name, account or id;
  none: every one not connected, at most 5 per call) links them. Trina's own AI has the same tool in the person's own
  chat from their own window while their desktop app is open somewhere (never a shared chat, a guest, a scheduled run, Slack, a confidential, template or
  restricted run, nor a sub-agent); a profile linked there is usable in the same answer when the answer already uses
  profiles, else from the next message.
- **Rule, the path:** the server sends `chrome.computer` (list, or connect one profile) to one of the person's own open
  desktop windows (a page that said its in-app browser version) and takes `chrome.computer.answer` only from that
  window's own WebSocket, once, by a random ask id. The page runs the app's existing `chromeProfiles.list / connect`
  (app-led linking: the store page when the extension is missing, one "Add to Chrome"; else the pair page, no click,
  the pair code asked of that page with its own cookie session as before). The server then waits for the link (or for
  the extension to show in the profile's Preferences, then pairs) up to 50 s per call, under Codex's 60 s default tool
  timeout, and answers what happened or the one step the person takes. The page ignores an ask older than 60 s (a
  replayed event).
- **Rule, no desktop app:** the answer names `<team>/connect-chrome` to open in the profile the person wants (the page,
  without a challenge, now shows the two steps: add the extension, then its icon › Connect) and the store page. Also
  when the app cannot pair on its system (`unavailable`: no helper on Windows and Linux yet).
- **Rule, limits:** the token owner's own windows and profiles only; 6 connect calls per person per 15 minutes, 30 lists
  a minute (past that the list shows the linked profiles only); the pair codes' own limits stay (5 live, 10 per 15
  minutes). One audit row `chrome.connect_request` per profile asked (via, connection or chat, browser, outcome; never
  the account or the folder), and the link's own `chrome.link` row.
- **Why no click in the app first (security review question):** a newly linked profile allows no site: every site the
  app opens there still asks the person on Trina's page (`/browser-ask/<id>`), which the token cannot answer. The link
  shows the app's notice with Undo and in Settings › Browser with Disconnect. A confirm in the app would be one more step
  for the person who just asked for it (Rule A).
- **Residual risk:** a stolen `mcp:browser` token can open the person's browser profiles on their screen and link them
  while their desktop app is open (rate limited, audited, visible, with Undo); what it can do there is still only what
  the person allows on Trina's page, with one exception: an office-network address the person allowed for good (their
  office grant, while the team's Always is on) holds in every profile of theirs, a new one too. It sees the names and
  accounts of the computer's profiles.
- **Rule, review fixes (security review, 2026-11-29):** a desktop turn that ran in the app's own browser does not switch
  to profiles mid-answer (the new profile is the next message's); the wait for Add to Chrome reads only that window and
  does not spend the person's list limit; a replayed connect ask is never run; an app without the bridge lists nothing
  (the by-hand way follows); the in-app call stops with the answer and asks only the chat's own window when it is a
  desktop one.
- **Tests:** `tests/unit/chrome-computer.test.ts`, `tests/unit/remote-mcp-browser.test.ts`,
  `web/test/unit/chrome-link.test.tsx`, `tests/e2e/mcp-connect-profile.test.ts` (live: Claude Code CLI, the real helper,
  throwaway Chromium profiles).
- **Version impact:** minor (new tools, a realtime event and a client frame).
