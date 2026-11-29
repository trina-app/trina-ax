# Trina AX in Chrome: fixes from the final full-flow QA (2026-11-29)

- Date (UTC): 2026-11-29 16:59
- Branch: `fix/chrome-final-qa`
- Status: done
- Where: server (chat tools, url-gate, chrome, remote MCP), chrome-extension, desktop (local engines), web (Settings › Browser, MCP pages). Why: the final QA run of Trina AX in Chrome found bugs and rough edges on every path (web chat, side panel, Claude Code, Codex).
- Version impact: minor: new desktop setup for local engines and a new extension version (0.8.0); the rest are fixes.

## Goal

A person who is not a developer uses their own Chrome with Trina AX from the web chat, the side panel, Claude Code and
Codex without a double question, a stuck refusal, a 30-minute pause they did not ask for, mixed languages, raw paths or a
terminal.

## Scope

In (bugs first):
1. Web chat asked twice for one site: an address card (raw percent-encoded address, radio list) and then the site card.
   Root: a call in one of the person's browser profiles had two consent layers for a plain address. Now a plain address
   (plainBrowserAddress, the MCP rule) is the profile's to decide: one site card (the site only, four answers). An address
   that can carry data out (a random-looking part, long query, echo) still shows in full first.
2. MCP search_browser_history stayed refused after the person allowed history: a profile where the person said no is
   now still searched without the window (so a permission given since works at once), a successful search clears the no,
   and a window nobody answered in time is not a no (the extension says needed, and draws attention to its window).
3. Quitting Chrome paused an MCP app's browser work for 30 minutes as if Stop was pressed: run.stopped says closed when
   the run's window closed; only a pressed Stop pauses.
4. Panel Connect screen after Disconnect: the heading in the browser's language over a block in the team's language.
   The panel's status carries the remembered team language.
5. Panel steps: team paths in words (as the web's step list) and the page the person is on in the panel's own tab
   counts as allowed (no site card for the page they asked about).
UX: (a) one button sets up Claude Code and Codex Trina AX MCP from the panel through the desktop app (no terminal), Codex
tool approval mode; (b) MCP approval link at once, Trina window notice wording; (c) ask page "이 사이트 항상 허용
(domain)"; (d) Settings › Browser: one site control per profile; (e) one profile naming; (f) a "연결됐어요" confirmation
after Connect and a heads-up before Chrome's own permission dialogs; (g) MCP consent page: the browser box first when
asked, plain words; (h) browser answers in 해요체; (i) an unknown key or modifier gets an accurate error.

Out: an extension store release (separate, release owner).

## Steps

1. Server: url-gate 'profile' result, history, run.stopped closed, MCP approval link.
2. Extension 0.8.0: history ask answer, closed runs, panel locale, panel step words, current page site, Connect
   confirmation, setup button.
3. Desktop: engine.setup (claude/codex mcp add + login, Codex approval mode).
4. Web: Settings › Browser one control, ask page, consent page, naming.
5. Tests per item, ui-polish review ko/en 1440/390, independent review.

## Decisions

- docs/decisions/20261130-browser-one-card-and-stop.md (one card in a profile, the panel's page, Stop vs closed, history no)
- docs/decisions/20261129-browser-settings.md (one site choice per profile, one profile name)
- the Set up rule in docs/decisions/20261129-chrome-local-engines.md (sub-plan 20261129-1708-chrome-local-setup.md)

## Risks

No migration. Extension protocol: run.stopped gains an optional field; old servers ignore it. Security: the address
card stays for addresses that can carry data; the side panel's own page site is never an office, banking or blocked one.

## Tests

Unit tests per item (tests/unit/chrome-*, url-gate, remote MCP browser, local engines, panel), typecheck, check:prepush.

## Result

All five bugs and nine UX items done in one branch (bug fixes first, then three UX branches merged: ux/local-setup,
ux/mcp-pages, ux/browser-settings, then a ui-polish pass). Extension 0.8.0. An independent review found the site card
showed only the site (now the whole address in words), the panel page site covered subdomains and limited profiles (now
that host exactly, not in a limited profile), and an unanswered history window could reopen every call (now two
minutes); all fixed with tests. Not tried live: `claude mcp login` / `codex mcp login` started by the desktop app.
