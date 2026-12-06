# New teams start with an API key; subscription sharing is an opt-in

- Date: 2026-12-06
- Status: accepted
- Supersedes: the shared-subscription default (owner decision 2026-10-29, "on") in [AI 연결: 팀 자격 증명 풀](../DECISIONS.md#ai-연결-팀-자격-증명-풀-featcloud-cred-2026-10-22)
- Branch: feat/api-key-first-default (the owner, 2026-12-06)

- **Ask:** "당분간은 기본값으로는 api 키 우선을 선택하게 하고 그 구독 공유는 옵션으로만 주자" — for now, new teams pick an
  API key first; sharing one Claude or ChatGPT plan with the whole team is only an option.
- **Rule:**
  - `PRODUCT.sharedSubscriptionsDefault` is `false`: a team with no saved `credentials.sharedSubscriptions` does not share
    a subscription. An explicit saved value (on or off) always wins, as before.
  - Existing teams keep what they had. Migration `140_a_shared_subscriptions_keep.sql` saves `true` where people exist
    (`users` not empty) and nothing was saved: before this change an absent setting meant on. A fresh database runs the
    migration before anyone exists and saves nothing, so a team set up after the update starts off. A restored old
    backup has people and gets `true` (its old value). Chosen over "only where a shared subscription connection exists":
    that rule would switch off sharing for a team that relied on the old default but had not connected a plan yet
    (half-way through the welcome step, or with a connection deleted and about to be added again), which changes
    behaviour for an existing team without anyone choosing it.
  - The welcome step's AI connection and Home's no-AI line show "Connect with an API key" first, marked Recommended.
    The Claude and ChatGPT subscription ways follow: while sharing is on, as before; while it is off, only for the owner,
    and choosing one asks the existing "Enable subscription sharing?" warning (provider terms, account limits), saves
    sharing on with the acknowledgement, then opens the sign-in. An admin (Admin › Team settings' switch is the
    owner's) sees only the key way while sharing is off. "Connect AI" in a chat opens the list of ways, the API key first
    (it preselected Claude).
  - Personal connections (a member's own plan) are unchanged.
  - Public and in-product text never calls sharing the default or recommends it: README, docs and the warning text
    ("Sharing is on for new teams" removed in every language).
- **Why:** a company API key is the way that matches every provider's terms for team use; one plan answering for a
  whole team is allowed only by some plans. The owner wants the safe way first and sharing as a deliberate choice.
- **Left out:** turning sharing off for existing teams; changing the Admin › AI providers dialog (its list already puts
  the API key first).
- **Tests:** `tests/unit/a-shared-subscriptions-default.test.ts` (fresh DB off, migration keeps existing teams on,
  saved values untouched), `tests/unit/a-credentials-policy.test.ts`, `tests/unit/a-credentials-api.test.ts`,
  `web/test/unit/connect-ai.test.tsx` (order, Recommended on the key, owner opt-in with the warning, admin without),
  `welcome.test.tsx`, `home-no-ai.test.tsx`, `member-welcome.test.tsx`, `web/test/e2e/no-ai.spec.ts`.
- **Version impact:** minor (a visible onboarding change and a new default for new teams; docs/RELEASE-CI.md
  "Version numbers").
