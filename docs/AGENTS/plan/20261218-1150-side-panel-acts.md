# The side panel's AI acts on the page in front instead of explaining

- Date (UTC): 2026-12-18 11:50
- Branch: `feat/side-panel-acts`
- Status: done
- Where: server/src/chat/prompt.ts and shared/src/local-engine.ts (Team AX core). Why: what the AI is told about a side
  panel turn lives in the two prompts, one per engine path (see docs/REPOSITORY-RULES.md)
- Version impact: patch (the AI's instructions change for side panel turns; no new surface, setting, ask or migration).
  Extension 0.18.4 (patch): `shared/src/local-engine.ts` is one of its build inputs; 0.18.3 is #1536's

## Goal

The owner (2026-12-18), in the Chrome side panel on chatgpt.com: "여기서 mcp 추가할 수 있나?". The team's AI answered
with two options and a docs link, and did nothing on the page. Someone who opens the side panel on a page mostly wants
it done there, the way Claude in Chrome does: open the settings, click, fill.

Root cause (read on origin/dev 5f4ac87bb8):

- The Trina engine already has what it needs to act: a panel turn gets the browser tools in that profile
  (`chat/turn.ts` 1431-1433: `chromePanel`, `chromeCurrent`), its calls carry `run.here` and, unless the profile is
  limited to its own list, `pageSite` (`chat/tools.ts` 2246), the extension puts the tab in front into the task's group
  in the person's own window (`runs.ts` hereRun, `panel-targets.ts`) and lets that exact host without a card
  (`calls.ts` 156, `panelPageSite`; banking, payment, office and hard-blocked hosts excluded).
- The prompt never says to act. `panelRule` (`chat/prompt.ts` 922) says where "here" is and not to navigate the tab away;
  the browser rules (889) say "use it when the user asks to look at or do something on a website". A question ("can I add
  an MCP here?") reads as a question, so the AI answered it.
- The panel's local engines (Claude Code, Codex through the desktop app): `localEnginePrompt`
  (`shared/src/local-engine.ts` 158) only says "to look at or act in the browser, use the tools". Their MCP calls carry no
  `run.here` (`connectors/remote-mcp/browser.ts` 533), so they work in their own window and the page's site asks once.

## Scope

In:

- `panelRule`: a request or a question about this page ("can I / how do I … here") means do it on this page now, step by
  step, and say what was done; explain instead only when the person asks how, asks for steps or an explanation, or the
  page cannot be used (a refusal, a sign-in it has no password for). The usual "ask first" steps (buy, pay, send, post,
  delete for good) stay.
- `localEnginePrompt`: the same rule, and since its tools work in their own tabs, open the page's address in the
  panel's profile and act there.
- A decision file and a changes note.

Out:

- The panel's tab and its site for a local engine's MCP calls (no `run.here` there). It binds an outside MCP session to
  the person's live tab without a card: security relevant, so it goes to the owner as a question with one
  recommendation, not built here.
- Any change to site consent, the extension or Settings.

## Steps

1. `panelRule` act-first wording; prompt test.
2. `localEnginePrompt` act-first wording; local engine test.
3. `docs/decisions/20261218-side-panel-acts.md`, `changes/side-panel-acts.md`.
4. typecheck, check:prepush, `tests/unit/chrome-panel.test.ts`, `tests/unit/e-desktop-local-engine.test.ts`, prompt
   tests.

## Decisions

`docs/decisions/20261218-side-panel-acts.md` (adds to "Rule, the AI acts here" of
[20261129-chrome-side-panel](../../decisions/20261129-chrome-side-panel.md) and to
[20261129-chrome-local-engines](../../decisions/20261129-chrome-local-engines.md)).

## Risks

Words only. A page that talks the AI into acting: unchanged (the site and hard-block rules, the ask-first list and Stop
are as they were; page text stays material). Mac, Windows and Linux: the same prompts on every system.

## Tests

`bun run typecheck`, `bun run check:prepush`, the unit tests above.

## Result

Built as planned. `PANEL_ACT_RULE` in `shared/src/local-engine.ts`, used by `panelRule` (server) and
`localEnginePrompt` (desktop). The extension's fingerprint covers `shared/src/local-engine.ts`, so the extension is
bumped to 0.18.4 (after #1536's 0.18.3; whichever merges second merges dev and bumps again). The local engines' tab in
front is an open question for the owner (decision file).
