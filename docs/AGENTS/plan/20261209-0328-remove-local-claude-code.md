# Remove Local Claude Code and the docked/floating folder panel; keep the T3-style AI picker

- Date (UTC): 2026-12-09 03:28
- Branch: `chore/remove-local-claude-code`
- Status: done
- Where: server/, web/, desktop/, shared/, docs/. Why: the owner dropped the feature on 2026-12-09 so the product stays
  simple and the team can focus on UI/UX (see docs/REPOSITORY-RULES.md)
- Version impact: minor, a shipped engine (0.47.0) is removed and a migration cleans its data

## Goal

Local Claude Code (engine `local-claude`, shipped off by default in 0.47.0) goes away completely, and so do the folder
panel's docked/floating layout and its Git section. The folder panel looks and sits as it did before #1269. The AI
picker redesign (engine rail, model search, ⌘1–4, favourites, reasoning levels, the server engine's Auto footer) stays.

## Scope

In:
- Revert #1282, #1280, #1277, #1272, #1269, #1268 and the Local-Claude parts of #1264, #1267 and #1271.
- Keep from #1267: menus inside the window, the Auto sheet by its pill, terminal-only Claude Code sessions (they belong
  to "Continue from Claude Code", #1258).
- Keep from #1271: the general picker. Drop the Ask / Auto-edit / Full access footer, the laptop mark, the `local`
  engine list, the Local Claude Code question cards and efforts only Local Claude Code used.
- Keep #1283 (folder chip icon), adapted to the folder panel as it was.
- A migration: `local-claude` chats become `claude-code`, `devagent:*` always-allow rows and `dev` tokens go, and the
  Local-Claude-only tables are dropped. Old answers still render as a plain Claude answer.
- Pane / bridge version numbers stay as they are (never lower); the constants that only gated the dev agent go, and
  the next new constant takes a higher number.
- An older desktop app (0.47.x) that still reports the dev-agent pane version gets no dev-agent calls.
- One decision file superseding the Local Claude Code and folder panel decisions; a changes note; unreleased change
  notes of removed features are deleted.

Out: anything not built by these PRs.

## Steps

1. Plan (this commit).
2. Revert the pure-removal PRs, newest first; trim #1271/#1267/#1264 by hand.
3. Migration, settings parser tolerance, older-app guard.
4. Decision file, superseded Status lines, changes note, docs/CONNECTIONS.md, NOTICE wording.
5. Leftover grep, checks and tests; PR into `dev`.

## Decisions

New: `docs/decisions/20261209-remove-local-claude-code.md`. Supersedes 20261208-dev-mode-local-claude,
20261208-local-claude-team-tools, 20261208-local-claude-checkpoints, 20261208-folder-side-panel,
20261209-folder-panel-floating, and the Local Claude Code parts of 20261208-engine-picker-t3-style.

## Risks

Migration number (highest on dev is 708). Released 0.47.x apps report pane version 7/8. Six locales. Desktop e2e port
19151 is shared.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`, `bun run test:unit`, web unit
tests, the picker e2e, the desktop terminal/folder panel e2e.

## Result

Built as planned: the reverts of #1282, #1280, #1277, #1272, #1269 and #1268, then the rest of #1264 and the Local
Claude Code parts of #1267 and #1271 by hand; migration 483; pane versions 7 and 8 retired (a guard in
`tests/unit/e-browser-tools.test.ts`). The superseded decision and plan files are kept, with their Status lines pointing
at `docs/decisions/20261209-remove-local-claude-code.md`. Not in the plan: the Chrome extension's shared inputs changed,
so it is bumped to 0.14.1 (`bun run chrome:bump patch`), as #1264, #1271 and #1272 did; old answers' Claude Code tool
steps keep their plain labels (`shared/src/step-labels.ts`) but show the generic step icon.
