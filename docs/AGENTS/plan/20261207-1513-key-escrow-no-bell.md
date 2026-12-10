# The hosting service's routine key backup goes to the activity log only, not the bell

- Date (UTC): 2026-12-07 (see file name)
- Branch: `fix/key-escrow-no-bell`
- Status: done
- Where: trina-ax core (`server/src/system/cli.ts`, migration `143_a_hosting_key_notice_quiet.sql`, `web/src/i18n/`).
  Why: the activity log and the Inbox are core features (docs/REPOSITORY-RULES.md)
- Version impact: patch — one notice is no longer sent and one activity-log line reads plainer; no new feature

## Goal

Launch QA (2026-12-07, screenshots w19, w30): a brand-new hosted team has one unread bell notice on day one, "트리나
호스팅이 팀의 AI 로그인 키를 보관용으로 복사했어요". It comes from `admin.js credentials-escrow-out`
(`server/src/system/cli.ts`), which the control plane runs for **every** hosted team as soon as the server reports a
credentials key (trina-cloud `src/backups/escrow.ts`, docs/control-plane.md step 7), and again after each rekey. It is
routine hosting setup, not something the owner did or must act on, and a stranger reads "copied your AI sign-in key"
as a leak. The text is made in trina-ax (web i18n), not in the control plane.

## Scope

In:
- `credentials-escrow-out` keeps its audit line `hosting.key_escrow` and stops creating the `hosting.key_copied`
  Inbox notice (`hostingCopied(..., null)`), like the daily offsite backup.
- Migration 143 (data only, reader 1): `UPDATE hosting_notices SET suppressed = 1 WHERE event_type =
  'hosting.key_copied'`, so teams made before this build lose the unread bell (suppressed rows are not listed or
  counted). No rows are deleted. Highest A migration on dev is 142.
- The activity-log label `audit.act.hosting.key_escrow` in plain words, six languages, e.g. ko "트리나 호스팅이 서버를
  옮기거나 복구할 때 쓰려고 AI 연결 정보를 안전하게 백업", en "Trina hosting backed up your AI connection details
  safely, for moving or restoring the server".
- `changes/key-escrow-no-bell.md`, decision `docs/decisions/20261207-key-escrow-no-bell.md` (narrows the 2026-11-12
  archive entry "호스팅이 팀의 것을 복사하면 활동 기록과 알림을 남긴다" for the key only).

Out (unchanged): the escrow itself (the CP still copies and keeps the key); `hosting.exported` (a full export is a
one-off the owner should hear about) and `relay.address_moved` notices; the `hosting.key_copied` event type and its
strings stay (enum and table CHECK list; old clients may still parse it). The control plane is not touched or deployed.

## Risks

- Migration number: 143 in A's range; no open PR uses 1xx. Data-only UPDATE, older builds read it the same way.
- A real key change (rekey) is also no longer in the bell; it is still in the activity log, and rekey is an operator
  action the hosting service does, not a team-visible risk.

## Tests

`tests/unit/g-hosting-copy-notices.test.ts` (escrow: audit line, no notice; old notice suppressed by the migration),
`web/test/unit/hosting-notices.test.tsx`, `bun run typecheck`, `bun run check:i18n`, `bun run check:docs`,
`bun run check:prepush`, `MIGRATIONS_BASE=origin/dev bun run check:migrations`.

## Result

Built as planned: escrow keeps its audit line and makes no notice; migration 143 suppresses old key notices; audit
label reworded in six languages; decision docs/decisions/20261207-key-escrow-no-bell.md; changes/key-escrow-no-bell.md.
Plan review and code review by separate agents (approved). PR: see the branch's pull request.
