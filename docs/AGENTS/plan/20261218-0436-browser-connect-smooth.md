# The AI waits for a browser profile that just dropped, and an MCP app's site ask goes on by itself

- Date (UTC): 2026-12-18 04:36
- Branch: `fix/browser-connect-smooth`
- Status: done
- Where: server (`server/src/chrome/`, `server/src/realtime/browser-relay.ts`, `server/src/chat/`,
  `server/src/connectors/remote-mcp/browser.ts`). Why: the profile's connection and the MCP site ask live in the core
  server (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a fix to existing browser behaviour with no new setting, API or migration

## Goal

A report of 2026-12-18 (an AI app connected to the team over the MCP connector, the person's Chrome on Windows through
the extension, checking a billing page):

1. The AI said the browser tools were "still connecting" and could not open the page.
2. To allow the site, the AI pasted a bare `/browser-ask/<id>` link; after allowing, the person had to come back and type
   "go on".
3. It asked for the site at all.
4. Mid-task "the browser is disconnected again", and the AI gave up.

What changes for the person: a profile whose connection dropped a moment ago (the extension reconnects within a minute:
`chrome-extension/src/link.ts`) counts as connected; a call waits up to 30 s for it instead of failing at once. An MCP
app that gets a site ask tells the person the link and calls again at once; that call waits for their decision and goes
on by itself (no "go on" needed). Point 3 was expected with the records the person had (no "Always allow" for all
profiles, none for this profile; the extension was 0.17.1); nothing changes for it here.

## Scope

In:
- `ChromeLinks` remembers when a link's socket closed (not by Disconnect or a revoke); `reconnecting(linkId)` and
  `waitOnline(linkId, ms, signal)`.
- The relay waits for a reconnecting linked profile before it fails a call with "not connected" (one place for Trina's
  own AI and the MCP apps; Claude Code and Codex alike).
- Profile pick (chat and MCP), the turn's profile list and `list_browser_profiles` count a reconnecting profile as
  connected.
- The MCP site/address/office ask: a second call that meets the same open ask waits up to 40 s for the decision (under
  Codex's 60 s tool timeout) even when the app has no URL elicitation; the answer and the connector guide tell the AI to
  give the link and call again at once.

Out:
- An ask card inside the MCP app's own chat (claude.ai and others show only text; URL elicitation is already used where
  the app supports it). Showing the ask in the browser profile itself is a design question for the owner.
- What the AI app says at its own session start while it loads the connector's tools.

## Steps

1. `chrome/links.ts`: `droppedAt`, `reconnecting`, `waitOnline`; `RECONNECT` (`recentMs` 2 min, `waitMs` 30 s).
2. `realtime/browser-relay.ts`: wait in `call` for a reconnecting linked profile.
3. `chat/turn.ts`, `chat/tools.ts`, `connectors/remote-mcp/browser.ts`: reconnecting counts as connected.
4. `connectors/remote-mcp/browser.ts`: the repeat call waits for the open ask; new wording.
5. Unit tests: links reconnect wait, relay wait, MCP repeat-ask wait.
6. `changes/browser-connect-smooth.md`.

## Decisions

None new. Keeps [20261207-browser-two-states](../../decisions/20261207-browser-two-states.md) (connected or not
connected; a profile that is reconnecting is connected) and [20261128-mcp-browser-tools](../../decisions/20261128-mcp-browser-tools.md)
(the app never decides; the page does).

## Risks

- A profile that really went away makes a call wait up to 30 s before the same "not connected" answer as before.
- The repeat ask holds an MCP call up to 40 s; the per-session queue already allows one call at a time.
- No migration, no new permission, no UI text.

## Tests

`bun run typecheck`, `bun run check:prepush`, unit tests for chrome links, the browser relay, the MCP browser tools and
the chat browser tools.

## Result

Built as planned, with two changes: a server restart does not count as a drop (a link seen just before a restart was
counted as reconnecting even when it had never connected, which made a closed profile look connected for 2 minutes);
the repeat ask waits 40 s, not 45 s, to leave the call's own time under Codex's 60 s. Tests:
`tests/unit/browser-reconnect.test.ts` (new) and `tests/unit/remote-mcp-browser.test.ts` (repeat ask). PR #1533.

Review fixes (PR #1533): a reconnecting profile its desktop app can open is woken at once, not waited for (the turn keeps
`opens` from the live set); one MCP call's waits (reconnect, wake, the repeat ask, the relay's reconnect wait) share one
50 s budget (`MCP_CALL_BUDGET`); after a wait the MCP call reads the connection, the person, the links and sites again;
Disconnect or the person's sessions ending while the socket is down end the reconnecting state; `list_browser_profiles`
says connected for a dropped profile only for its first 15 s unless its desktop app opens it. Tests for each in
`browser-reconnect.test.ts` and `chrome-profile-open.test.ts`.
