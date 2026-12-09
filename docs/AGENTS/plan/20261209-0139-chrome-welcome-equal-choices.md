# Chrome extension welcome tab: Claude Code · Codex and the team as two equal choices when the app is here

- Date (UTC): 2026-12-09 01:39
- Branch: `feat/chrome-welcome-equal-choices`
- Status: in progress
- Where: chrome-extension/ (popup.ts, popup.css, welcome.ts, messages.ts). Why: the welcome tab lives in the extension
  (docs/REPOSITORY-RULES.md)
- Version impact: extension minor (a screen change, docs/RELEASE-CI.md "어느 자리"; `bun run chrome:bump minor`), app none
  (no server, web or desktop code changes)

## Goal

The owner: when the Trina AX desktop app is on the computer (welcome pick `team`), the tab shows one big orange
"Connect to your Trina AX team" and Claude Code · Codex as a small link. People who use Trina AX come in through the app
and get linked by it anyway, so here "Use with Claude Code or Codex" should be as big as the team, and come first.

## Scope

In:
- Pick `team`: two buttons of the same size and the same style (neither is the orange primary), stacked:
  "Use with Claude Code or Codex" first, "Connect to your Trina AX team" second; then the line, Not now and the note.
  Test ids `welcome-local` and `welcome-team`.
- `welcomeTeamBody` in en, ko, ja, zh_CN, es, id: says both ways in plain words.
- Comments in welcome.ts and popup.ts; docs/CONNECTIONS.md rows that describe the tab.
- Tests: tests/unit/chrome-welcome-tab.test.ts, tests/e2e/chrome-welcome-tab.test.ts, tests/e2e/chrome-welcome-tab-windows.ts.

Out: picks `local` and `ask` (no desktop app there, the team stays the small link); the worker's choice of pick; any
release or store change.

## Steps

1. popup.ts renderWelcome: the `team` pick draws two equal `choice` buttons; css for `button.choice`.
2. messages.ts: new `welcomeTeamBody` in 6 languages.
3. Comments, CONNECTIONS.md, changes/chrome-welcome-equal-choices.md, `bun run chrome:bump minor`.
4. Unit + e2e tests updated; typecheck, check:prepush, the Mac e2e run; screenshots of the team tab in ko and en, dark.
