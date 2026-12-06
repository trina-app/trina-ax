# New teams start with an API key; subscription sharing is an opt-in

- Date (UTC): 2026-12-05 23:51
- Branch: `feat/api-key-first-default`
- Status: done
- Where: server (credentials policy, migration), shared (product default), web (welcome AI step, Home no-AI line),
  docs. Why: owner decision 2026-12-06 "당분간은 기본값으로는 api 키 우선을 선택하게 하고 그 구독 공유는 옵션으로만 주자".
- Version impact: minor. A visible onboarding change (the welcome step recommends the API key) and a changed default
  for new teams; docs/RELEASE-CI.md "Version numbers" puts a visible UI/UX change at MINOR. Existing teams keep their
  behaviour.

## Goal

A new team is asked for an API key first. One Claude or ChatGPT plan answering for the whole team (subscription
sharing) stays possible, but only when the owner turns it on and accepts the existing terms warning. Teams that exist
today keep working exactly as before.

## Scope

In:
- `PRODUCT.sharedSubscriptionsDefault` becomes `false` (absent setting = off for new installs).
- Migration `142_a_shared_subscriptions_keep.sql`: on a database that already has people (`users` not empty) and no
  saved `credentials.sharedSubscriptions` row, write `true`, so every existing team keeps the value it had (absent
  meant on). A fresh database runs the migration before any person exists and gets no row, so it follows the new
  default. An explicit saved value (on or off) is never touched.
- Welcome AI step (ConnectAiPanel) and Home's no-AI line (TeamWaysButtons): "Connect with an API key" first and marked
  Recommended. Claude / ChatGPT subscription ways follow. While sharing is off, the owner still sees them; choosing one
  asks the existing "Enable subscription sharing?" confirm (risk warning), turns sharing on with the acknowledgement,
  then opens the sign-in. Admins (who cannot use the switch in Admin) see only the key way while sharing is off.
- "AI 연결하기" (ConnectAiButton, team) no longer preselects Claude: it opens the list of ways (API key first).
- Risk warning text: drop "Sharing is on for new teams" in every locale.
- Docs: decision file, changes fragment, CONNECTIONS.md, README (all languages) and the docs that state the old default.
  `scripts/check-onboarding-docs.ts` keeps README and PRODUCT in step.

Out:
- Personal connections (a member's own plan): unchanged.
- Admin › AI providers dialog ordering beyond what it has (it already lists the API key first).
- main's README: a docs-only PR after the release.

## Steps

1. Product default + migration + policy comment.
2. Web: ways order, Recommended on keys, owner opt-in from the welcome step, ConnectAiButton.
3. i18n warning text in every locale.
4. Tests: policy default on a fresh DB, migration on an existing DB (people, no row → true; explicit false kept; no
   people → no row), web unit tests for the new order; update tests that assumed sharing on by default.
5. Docs, decision, changes fragment.

## Decisions

- New: `docs/decisions/20261206-api-key-first-default.md`, superseding the 2026-10-29 shared-subscription default in
  [AI 연결: 팀 자격 증명 풀](../../DECISIONS.md#ai-연결-팀-자격-증명-풀-featcloud-cred-2026-10-22).

## Risks

- Migration number: highest A migration on dev is 139 → 142 (140 and 141 are taken by open PRs #1094, #1103, #1106, #1113).
- Hosted teams created before the update have people → keep sharing on. Teams created after → off.
- A restored old backup has people → migration writes true (its old effective value).
- Tests that build a team and add a team subscription without turning sharing on must now turn it on.

## Tests

- `tests/unit/a-credentials-policy.test.ts`, `tests/unit/a-credentials-api.test.ts`, new migration test.
- `web/test/unit/connect-ai.test.tsx`, `home-no-ai.test.tsx`, `member-welcome.test.tsx`, `setup-return.test.tsx`,
  `setup-row.test.tsx`.
- `bun run typecheck`, `bun run check:prepush`, `bun run check:docs`.

## Result

Built as planned, with migration 142 (140 and 141 are taken by open PRs). Onboarding asks the shared terms warning
through one helper (`web/src/lib/sharedSubscriptions.ts`) that Admin › Team settings uses too (the confirm cap stays at
70). `shared/src/product.ts` is in the Chrome extension's zip, so the extension went to 0.12.10. Swept every public and
in-product text that called sharing the default: README (6 languages), FAQ, INSTALL, OFFICE, PERMISSIONS,
TROUBLESHOOTING, for-admins, for-teams, security-and-permissions, the docs site's team-setup page (6 languages),
`scripts/office/README.txt`, the warning text in 6 locales. The website copy is a separate PR in trina-ax-website.
