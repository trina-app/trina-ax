# The folder panel shows the running turn's sub-agents, as T3 Code's Lineage section

- Date (UTC): 2026-12-09 02:59
- Branch: `feat/folder-panel-agents`
- Status: done
- Where: `desktop` (main/dev-agent.ts, main/terminal.ts, the panel's page), `web` (Steps). Why: the folder panel is the
  desktop app's own view; the step it points at is on the team page (docs/REPOSITORY-RULES.md).
- Version impact: minor, a new panel section and a new optional bridge event; no protocol break.
- Depends on: `feat/folder-panel-t3-content` (#1285), which this branch is made from.

## Goal

The owner: "gas samain dan cek code t3 nya" (go, make it the same, and check T3's code). T3 Code's card has a Lineage
section: the thread's agents, "Lineage · 2 running", each with its icon and a status dot, a truncated title and the
time on the right, and the finished ones folded under "Previous agents N". Our Local Claude Code turns run the CLI's
sub-agents (the Agent / Task tool); the panel should show them the same way.

## Scope

In:
- The desktop reads the sub-agents from the Local Claude Code run it already streams (main/dev-agent.ts sees every
  stream-json line): each Agent / Task call's id, description, parent, status (running, done, failed), start and end.
  Pure parser in `common/sub-agents.ts`, capped at 20 rows, titles cut at 120 characters, ids checked.
- The panel's "Agents" section after Git, before Running; hidden with none. Heading "Agents · N running" while some run.
  Rows: icon with a status dot, the description truncated, the elapsed time (running) or the duration (done) on the
  right; nested sub-agents indented. Finished ones under "Earlier agents N", collapsed.
- A row's click: the team page scrolls to that sub-task step and opens it (a new bridge event, only for an id the panel
  shows for the chat on screen, after the panel's 1-second wait).

Out: Stop per agent (the CLI runs sub-agents inside one process: no way to stop one); sub-agents of server-side
engines (the page's steps; later, through the bridge); a hover card.

## Steps

1. Plan (this commit).
2. `common/sub-agents.ts` + unit test; DevAgent `onSubAgents`; Terminal keeps the list per chat; FolderPanelView
   `agents`.
3. The panel's block, CSS, i18n in every locale; `ui:term-agent-open` → `bridge:terminal-agent-open`.
4. Web: the step opens and scrolls into view.
5. Decision, changes note; e2e and screenshot.

## Decisions

[docs/decisions/20261209-folder-panel-agents.md](../../decisions/20261209-folder-panel-agents.md).

## Risks

- The page is never trusted for the list: it comes from the CLI's own output on this computer. The click sends only an
  id the panel shows for the chat on screen.
- Five app languages (`bun run check:i18n`).

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`; unit
`tests/unit/e-sub-agents.test.ts`; desktop e2e folder-side-panel; web unit for the step focus.

## Result

Built as planned. The list comes from the CLI's own lines (`common/sub-agents.ts`, DevAgent `onSubAgents`), is kept per
chat in main/terminal.ts and goes to the panel as `FolderPanelView.agents`; a row's press goes to the page as
`terminalChat.onAgentStepOpen` (web: `lib/stepFocus.ts`, Steps). Added: an unpacked-only e2e hook
(`MYCEL_DESKTOP_TEST_SUB_AGENTS`) since the e2e has no Claude Code. Agents come before Claude Code sessions too.
