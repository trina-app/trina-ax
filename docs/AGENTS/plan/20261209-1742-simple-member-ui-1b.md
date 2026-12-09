# Simple member UI, Phase 1b: composer, Settings, removals

- Date (UTC): 2026-12-09 17:42
- Branch: `feat/simple-member-ui-1b`
- Status: in progress
- Where: web (composer, Settings, history list, ⌘K, Files panel, presence), server (the weekly suggestion only). Why:
  Phase 1b of [20261209-0655-simple-member-ui](20261209-0655-simple-member-ui.md) and the decision
  [20261209-simple-member-ui](../../decisions/20261209-simple-member-ui.md) (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a visible UI change; no setting, API or stored value is removed, every old address opens)

## Goal

A member's box and Settings are short: the AI picker only where the admin lets the person pick, an Auto mark only
while Auto is on, Settings in one main list with a folded **고급** group, and the screens the plan cuts gone (Away and
presence dots, history sections and filters, the "every week?" suggestion, the Sent files page, ⌘K's MCP tab).

## Scope

In (the plan's Phase 1b, steps 1–6):

1. Composer: the picker shows as today only to a person who may pick (`canChooseEngine`), with the Auto switch in its
   footer. Without the picker, the Ask/Auto pill becomes a small **자동** tag shown only while Auto is on; it opens the
   same switch. Settings › 고급 › Allowances keeps the switch (also on a phone).
2. Settings: main list Profile, Security, Notifications, Connectors, Memory, Usage, Apps, About (+ AI providers under
   today's rule); folded **고급**: Export, Allowances, Browser, AI apps, and Dev environment sites (see Decisions).
   Connectors: Google (and what the team recommends) first, the rest behind "More services".
3. Removed from the screen: Away and every presence dot; history sections and the history filter (a flat pinned +
   by-date list; the stored sections and view stay on the server); `/sent-files` redirects to `/files`; ⌘K without
   the MCP type (and without the Sent files action). ⌘K's Scheduled type: already gone in 1a (checked).
4. Server: `onboarding/suggestions.ts` never picks the weekly suggestion; its branch in `ResultSuggestion.tsx` goes.
5. Files panel: project folders listed inside 팀 폴더 (no own section).
6. Guest invites: the "Invite a guest" rows in a group chat's people picker and a project's members are for owners and
   admins (Admin › Guests as before); members no longer see them.
7. Docs: `docs/CONNECTIONS.md` rows (AI providers, AI apps, Connectors), `changes/simple-member-ui-1b.md`.

Out: the shared-chat composer, replies and mentions (Phase 3); rooms (1a); Continue from Claude Code (removed on dev).

## Decisions

None new. Deviation, to keep a setting people use ("Settings that must not be lost"): Dev environment sites are the
person's own allowed sites and Full internet switch (no admin counterpart), so they move into 고급 rather than Admin.

## Risks

No migration. Six languages. Phone: the 나 list follows the same groups. Phase 3 edits `Composer.tsx` in parallel: the
change there stays in the `autoPill` lines.

## Tests

Unit: `settingsTabs` groups (main, 고급, own AI account, guest), the 자동 tag (shown only while on, hidden with the
picker), the weekly suggestion never picked, ⌘K types without MCP, `/sent-files` redirect, the flat history, the Files
panel's project rows, the Connectors' first cards. `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`.
A local UI walk at 1440 and 390 as owner, admin, member and guest.

## Result

Filled in at the end.
