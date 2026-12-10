# Simple member UI, Phase 1b: composer, Settings, removals

- Date (UTC): 2026-12-09 17:42
- Branch: `feat/simple-member-ui-1b`
- Status: done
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
   by-date list; the stored sections and view stay on the server); Sent files leaves the nav and menus (no ⌘K action)
   but stays a page at `/sent-files`, reached from the admin's clean-up notice, the storage-full message and one row in
   Settings › Usage › 저장 공간 ("보낸 파일 정리"); ⌘K without the MCP type. ⌘K's Scheduled type: already gone in 1a (checked).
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
picker), the weekly suggestion never picked, ⌘K types without MCP, Sent files reached from Usage (no redirect), the flat history, the Files
panel's project rows, the Connectors' first cards. `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`.
A local UI walk at 1440 and 390 as owner, admin, member and guest.

## Result

Built as scoped. Differences from the plan, each to keep something people use or to follow the code as it is:

- Dev environment sites stay the person's own (no admin counterpart exists), in 고급, not in Admin.
- The phone's 트리나에게 허용한 것 now shows the Auto switch too (it was hidden in the folded phone page), so a member
  without the AI picker can turn Auto on from a phone.
- The weekly suggestion's `kind: 'schedule'` stays in the contract; the web app ignores it from an older server.
- History: the stored sections and view choices stay on the server and in the account's prefs; nothing reads them.
- Guest invites: owners and admins keep "Invite a guest" in a group chat's people list, a project's members and the
  invite step's guest line; members no longer see it. After review the server enforces it too: `POST /api/guest-invites`
  answers a member 403 `staff_only` (tests/security/guest-invite-staff-only.test.ts); an accept still checks only
  `inviteMakerOk`, so a member's earlier link keeps working (and can still be renewed or cancelled).
- Drive panel (after review): only team projects go inside 팀 폴더; personal projects (users/…) keep their 프로젝트 폴더
  section, and someone with no team folder (a guest) gets a plain 프로젝트 heading.
- ASKS.md revoke paths name Settings › 고급 › … for Allowances, AI browser, AI apps and AI command internet.
- Room apps: already handled in 1a (#1303), nothing more here.
- Sent files (coordinator, after review of the first push): removing the page broke the admin's "Ask people to clean
  up" flow and the storage-full message, so the page stays at `/sent-files` (no redirect) and only leaves the nav and
  menus (the ⌘K action). It is reached from the clean-up notice, the storage-full message and a new row in Settings ›
  Usage › 저장 공간, "보낸 파일 정리". The notice's words are unchanged.
- The docs site pages (Away, the history filter and sections, Files you sent) are a separate docs-only PR.
