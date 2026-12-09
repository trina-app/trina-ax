# Local Claude Code and the docked folder panel are removed; the T3-style AI picker stays

- Date: 2026-12-09
- Status: accepted
- Supersedes: [20261208-dev-mode-local-claude](20261208-dev-mode-local-claude.md),
  [20261208-local-claude-team-tools](20261208-local-claude-team-tools.md),
  [20261208-local-claude-checkpoints](20261208-local-claude-checkpoints.md),
  [20261208-folder-side-panel](20261208-folder-side-panel.md),
  [20261209-folder-panel-floating](20261209-folder-panel-floating.md), and the Local Claude Code parts of
  [20261208-engine-picker-t3-style](20261208-engine-picker-t3-style.md)
- Branch: chore/remove-local-claude-code (plan:
  [docs/AGENTS/plan/20261209-0328-remove-local-claude-code.md](../AGENTS/plan/20261209-0328-remove-local-claude-code.md);
  the owner, 2026-12-09)

- **Ask:** the owner: the product must not get too complicated, and the team focuses on UI/UX next. Remove Local Claude
  Code entirely. Keep only the AI picker's redesign. The folder panel goes back to what it was before these changes, in
  place, size and look.
- **Rule, removed:** the `local-claude` engine (engine id, Admin › AI providers row and switch, its server turn, the dev
  routes `/api/dev-agent/*` and `/api/dev-proxy`, the `mdv_` dev tokens of family `dev`, the `ai.devmode` audit, its
  team tools over MCP, its checkpoints / Changes card / diff / Undo, its "Always allow" rules `devagent:*` and their
  Settings rows, its per-chat permission mode, its question cards); the desktop app's dev agent and its
  `DEVAGENT_RUN_CALL` / `DEVAGENT_STOP_CALL`, `DesktopBridge.checkpoints` (`DEV_CHECKPOINTS_BRIDGE_VERSION`), the
  checkpoint refs; the picker's Ask / Auto-edit / Full access footer, the laptop mark, the engines list's `local`, the
  levels Extra high and Max (only Local Claude Code used them); "Local Claude Code" from Home and a new chat. The folder
  panel's docked column and floating card, its Git section, and `desktop/src/common/git-safe.ts` / `main/git-summary.ts`
  (only the Git section and the checkpoints used them): the panel is the card under the chip again, as before
  20261208-folder-side-panel.
- **Rule, kept:** the AI picker of 20261208-engine-picker-t3-style for the server engines: engine rail, model search,
  ⌘1–4, favourites, the reasoning column (Low · Medium · High, `efforts` on GET /api/engines), and the server engine's
  Auto mode in its footer. Its T3 Code credit in NOTICE stays (the layout still follows T3's). From the UI fixes PR: menus
  inside the window (`lib/popoverFit.ts`), the Auto sheet by its pill (`run-card-place.ts anchoredRect`), and the Claude
  Code session lists showing only terminal sessions (20261208-claude-sessions-terminal-only; it belongs to "Continue
  from Claude Code", not to Local Claude Code). From 20261209-folder-chip-icon: the chip's icon, the panel's line on
  what linking does, who sees the files, and "Programs the AI left running" only when something runs, in the panel as
  it was. Claude Code's own tool names still label the steps of answers saved before (`shared/src/step-labels.ts`).
- **Rule, data (migration 483, data only):** chats of `local-claude` become `claude-code`, their model back to the
  default unless it is a server alias (opus, sonnet, haiku), their CLI session dropped; messages and turns of
  `local-claude` read `claude-code`; a stored `xhigh` / `max` becomes `thorough` (the server engines ran it as High) on
  chats, turns and a person's prefs (a level the prefs schema cannot read would drop every preference); a person's
  default engine `local-claude` is dropped; `card_always_allow` rows `devagent:*`, `chat_card_approvals` rows
  `devagent_mode` and `proxy_tokens` of family `dev` are deleted; `engines.enabled` loses its `local-claude` key (the
  parser ignores it as well); stored steps lose `approval` (its permission cards: commands, edit diffs, question answers)
  and `changes` (its checkpoints' file lists). The store already reads an unknown engine as Claude Code, so a row an
  older build writes after a rollback renders too.
- **Rule, reading old rows:** `ChatStore.viewSteps` drops `approval` and `changes` from every stored step for every
  viewer (`withoutRemovedStepFields`), so a step written by 0.47.x after a rollback never reaches the other people of a
  chat shared later. `UserPrefs.engine` reads an unknown engine as absent (`.catch(undefined)`, as `effort` already did),
  so a saved `local-claude` never hides the person's other preferences.
- **Rule, versions:** pane versions 7 (`TERMINAL_BRIDGE_VERSION_DEV_AGENT`) and 8 (`_DEV_ASK`) are retired, never
  reused: desktop apps 0.47.x report them and the server compares with `>=`. The next pane version step is 9
  (`tests/unit/e-browser-tools.test.ts` pins it). The desktop app reports `TERMINAL_BRIDGE_VERSION_AUTO` (6) again, so
  a 0.47.x server never offers Local Claude Code to it; this server never sends a dev-agent call to any app, so a 0.47.x
  app keeps working with it.
- **Why:** one more engine with its own permissions, proxy, checkpoints and panel layout was more product than the team
  wants to carry while it works on UI/UX.
- **Left out:** removing the checkpoint refs (`refs/mycel/checkpoints/*`) a 0.47.x app may have left in a person's own
  repository; the app never touches them again and `git update-ref -d` removes them.
- **Tests:** `tests/unit/b-remove-local-claude-migration.test.ts`, `tests/unit/b-removed-step-fields.test.ts`, `tests/unit/b-engine-picker-t3.test.ts`,
  `tests/unit/e-browser-tools.test.ts`, `web/test/unit/model-picker.test.tsx`, `web/test/e2e/engine-picker-t3.spec.ts`,
  `desktop/e2e/terminal.spec.ts`, `desktop/e2e/folder-sync.spec.ts`, `desktop/e2e/folder-new-link.spec.ts` (#1288's sending
  state, ported to the restored panel's question).
- **Version impact:** minor (0.x): a shipped, off-by-default engine and its API are removed and a data migration runs;
  the admin note says what changes.
