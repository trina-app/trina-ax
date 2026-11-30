# "Don't ask for sites in any profile": one choice for every browser profile of the person, linked now or later

- Date: 2026-11-30
- Status: accepted
- Supersedes: nothing; adds to [20261129-chrome-profile-allow-all](20261129-chrome-profile-allow-all.md) and
  [20261129-browser-settings](20261129-browser-settings.md) (a person-level choice above the per-profile one)
- Branch: feat/browser-all-profiles (the owner, looking at the site card with "이 프로필에서 모든 사이트 허용": "모든
  프로필 모두 허용도 있는 거지? 어사이드처럼?"; plan [20261130-0213-browser-all-profiles](../AGENTS/plan/20261130-0213-browser-all-profiles.md))

- **Ask:** "all sites" was per profile, so a person with three profiles answered three cards, and a profile linked later
  asked again. Aside never asks. Rule A: one answer should end it.
- **Rule, the choice:** a person row (`user_chrome_all_profiles`, migration 471). On: every browser profile of the
  person, linked now or later, counts as "all sites" (chrome/all-sites.ts `linkAllowsAll` reads it at use; nothing is
  copied into the profiles, so each profile's own choice comes back when it goes off; a profile narrowed to its list
  meanwhile and widened again comes back as "ask"). A profile set to "Only listed
  sites" stays limited: that is the one way to narrow a profile while it is on. Final until the person changes it in
  Settings › Browser (Rule A). Audited (`ai.always_allow` kind `chrome_all_profiles`, with `via`).
- **Rule, where it is chosen:** Settings › Browser › Your browsers: one switch above the profiles, "모든 프로필에서 사이트
  묻지 않기" / "Don't ask for sites in any profile" (PUT /api/chrome/all-profiles; shown once a profile is linked).
  While it is on, a profile's choice is "Allow all sites" or "Only listed sites" ("Ask for each site" is not offered
  there). On a card: "모든 프로필에 적용" / "Apply to all profiles", a link under the buttons wherever "이 프로필에서 모든
  사이트 허용" is offered (the chat's Chrome site card, the extension's side panel, an MCP app's ask page; decision
  `all_profiles`; shown only where the server says it takes it, `allProfiles` on the card and the ask, so a newer extension
  never offers it to an older server), and one more choice "모든 프로필에서 모든 사이트 허용" on the address card of a call in a profile. A
  fifth button would crowd the card (owner-prefers-lean-ui).
- **Rule, what stays:** the same as "all sites in this profile": the team's switches (Always allow and Allow all
  websites) gate it (off: not offered, not used, the row kept; turning it off is always possible), never in a
  confidential chat, banking/payment/crypto sites still get the site card, the extension's hard blocks (account
  security, OAuth consent, the team's own pages, stores, this computer) stay. Shared chats follow
  20261129-chrome-profile-allow-all (it holds for the asker's own calls there).
- **Why not merge with the account-wide "Allow all websites":** that switch covers the app's own browser and the AI's
  web reads; folding profiles into it would widen the real-cookie profiles of everyone who turned it on for web reads
  only. The two stay apart, each one control.
- **Tests:** `tests/unit/chrome-all-profiles.test.ts`, `tests/unit/remote-mcp-browser.test.ts` ("모든 프로필에 적용"),
  `web/test/unit/chrome-link.test.tsx`, `web/test/e2e/chrome-link.spec.ts`, `tests/e2e/chrome-extension.test.ts` (the
  real extension: after the card's choice, a new site in a profile linked later opens with no card).
- **Version impact:** minor (a new person-level setting, endpoint, card answer and migration). Extension 0.8.3 → 0.9.0
  (the side panel's link); the server sends `anySite` as before, so older extensions keep working.
