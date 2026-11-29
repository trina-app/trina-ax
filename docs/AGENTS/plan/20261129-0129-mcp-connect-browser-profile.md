# Connect a browser profile from Claude Code, Codex or Claude (connect_browser_profile)

- Date (UTC): 2026-11-29 01:29
- Branch: `feat/mcp-connect-browser-profile`
- Status: done
- Where: server (remote MCP, chrome), shared (ws contract), web (desktop page handler, /connect-chrome), docs. Why: the
  owner, 2026-11-29: "클로드나 코덱스로 바로 쓰더라도 프로필 연결 바로바로 할 수 있도록 해줘야 한다" and "클로드, 코덱스
  사용자도 편하게 사용할 수 있어야 해."
- Version impact: minor (a new MCP tool and in-app AI tool, a new realtime event and client frame).

## Goal

Someone who uses Trina only from Claude Code, Codex or claude.ai (Trina AX MCP, #741) can link a Chrome, Edge or Brave
profile right there, without opening Trina's Settings: the AI lists the profiles of their computer that are not linked
yet and connects one (or all) with the desktop app's app-led linking (#727, #753): one "Add to Chrome" when the
extension is missing, else no click. Without a running desktop app the tool answers a short link to open in the profile.
The first run is easy: a call with nothing linked says exactly what to do next.

## Scope

In:
- `list_browser_profiles` also lists the profiles of the person's computer that are not linked (state
  `not connected`, `extensionInstalled`) when their desktop app is open; linked ones get `state: connected`.
- New MCP tool `connect_browser_profile` (`profile`: name, account or id from that list; none: every unlinked one).
- The server asks the person's open desktop windows (realtime event `chrome.computer`, answered by client frame
  `chrome.computer.answer` on that window's own WebSocket) to list (Local State) or connect one profile; the page runs
  the app's existing `chromeProfiles.list/connect`. The server waits until the link exists (or the extension is
  installed, then pairs), at most ~50 s per call (Codex's default tool timeout is 60 s), else a clear pending answer.
- No desktop app: the answer names `<team>/connect-chrome` (the page now says: add the extension, then its icon ›
  Connect to <team>) and the store page.
- The same tool for Trina's own AI in the person's own chat (not shared, guest, scheduled, Slack, restricted).
- Limits: `mcp:browser` only, the token owner's own windows and profiles, 6 connects / 15 min and 30 lists / min per
  person, audit row `chrome.connect_request` per profile (via, browser, outcome; never the email or folder).
- First run: a tool answer with nothing linked says "call connect_browser_profile" or gives the link; the Copy prompt
  for Claude Code and Codex says to tick the box and how to approve; docs page gets a 3-step quickstart and the section
  "Connect a profile from Claude Code / Codex".

Out: Windows/Linux native helper (the app answers `unavailable`, the tool then gives the store/in-profile route), a
confirm click in the app before linking (see Decisions), Firefox/Safari.

## Steps

1. shared: `ChromeComputerAsk` / answer schemas, event + client frame; move `linkOfProfile` to shared/chrome-native.
2. server: `chrome/computer.ts` (ask windows, wait for answers, rate limits, connectProfiles flow, audit).
3. remote MCP: list extension + `connect_browser_profile` tool and texts; in-app AI tool in chat/tools.ts.
4. web: live.ts handles `chrome.computer` via `desktop().chromeProfiles`; /connect-chrome without a challenge explains
   the two steps; prompts.
5. docs (mcp-connector.md, decision file, CONNECTIONS.md if needed), changes note.
6. tests: unit (computer.ts, MCP tool), e2e: real `claude` CLI + harness + ChromeProfilesHost + throwaway Chromium
   profiles; walk Codex too.

## Decisions

`docs/decisions/20261129-mcp-connect-browser-profile.md`: an MCP app may start app-led linking of the person's own
profiles without a click in the app, because a newly linked profile allows no site (every site still asks on Trina's
page) and the link shows the app's notice with Undo.

## Risks

A stolen `mcp:browser` token can link more of the person's profiles (no site allowed there: each still asks the person);
opening a browser window on the computer unasked (rate limited, audited, notice with Undo). No migration.

## Tests

`tests/unit/chrome-computer.test.ts`, `tests/unit/remote-mcp-browser.test.ts` (new cases),
`tests/e2e/mcp-connect-profile.test.ts` (live, opt-in: Claude Code CLI).

## Result

Built as planned. The schemas live in `shared/src/api/chrome-computer.ts` (not chrome.ts / chrome-native.ts, which are
in the extension's zip inputs: no extension bump). Independent security review: nothing blocking; fixed M1 (no
app→profiles switch mid-answer), M2 (install wait does not spend the list limit), replayed connect asks, no-bridge
lists, Stop for the in-app call, the chat's own window, guest re-check; the office-grant exception is written in the
decision. Live e2e (`tests/e2e/mcp-connect-profile.test.ts`, real helper, two throwaway Chromium profiles): C0 Claude
Code with no desktop app gives the /connect-chrome steps; C1 Claude Code lists, connects "Home" with no click and opens a
page in it in the same session; C2 `codex exec` connects "Work" and uses it. 3/3 pass.
