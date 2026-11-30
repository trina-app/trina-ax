# Browser: "Don't ask for sites in any profile" (one choice for every linked profile)

- Date (UTC): 2026-11-30 02:13
- Branch: `feat/browser-all-profiles`
- Status: done
- Where: server/src/chrome/ (all-sites, store, a new person row), server/src/routes/chrome.ts, server/src/chat/tools.ts,
  server/src/tools/url-gate.ts, server/src/connectors/remote-mcp/browser.ts, server/src/chrome/asks.ts, shared/src/api
  (chrome, chats), web (Settings › Browser, the Chrome site card, the MCP ask page), the extension's side panel card.
  Why: the owner, looking at the site card: "모든 프로필 모두 허용도 있는 거지? 어사이드처럼?".
- Version impact: minor (a new person-level setting, a new card answer, a new endpoint and a migration)

## Goal

One choice that stops the site question in every browser profile the person linked and every profile they link later,
like Aside. Rule A: final until they change it in Settings › Browser.

## Scope

In:
- A person row (`user_chrome_all_profiles`, migration 471): on = every profile of theirs counts as "all sites" unless
  that profile is "only listed sites" (the way to narrow one). New links inherit it (read at use, nothing copied).
- Settings › Browser › Your browsers: one switch above the profiles, "모든 프로필에서 사이트 묻지 않기". While it is
  on, each profile's choice is "all sites" or "only listed sites" ("ask for each site" is not offered there). The
  account-wide "AI가 열 수 있는 사이트" (the app's own browser, the AI's web reads) stays apart: merging would widen
  profiles for people who turned that on for web reads only.
- The Chrome site card: a small link "모든 프로필에 적용" under the buttons, where "이 프로필에서 모든 사이트 허용" is
  offered (a fifth button would crowd it). The address card of a call in a profile: one more choice. The MCP ask page:
  the same link. The extension's side panel card: the same link.
- What stays: banking/payment/crypto sites still get the site card, hard blocks stay, team switches (Always allow +
  Allow all websites) gate it, never in a confidential chat, shared chats follow 20261129-chrome-profile-allow-all.
- Audited (`ai.always_allow` kind `chrome_all_profiles`).

Out: merging with the account-wide "Allow all websites".

## Steps

1. Plan (this file).
2. Migration, store, `linkAllowsAll` reads the person row, endpoint PUT /api/chrome/all-profiles, links list says it.
3. Card answers: chat site card `all_profiles`, address card, MCP ask, panel.
4. Web: Settings switch, site card link, ask page link; six languages; ui-polish at 1440/390, ko/en.
5. Tests: unit (server, web), e2e with the real extension (after the choice, a new site in a second profile opens with
   no card).
6. Decision file, changes file, docs:api.

## Result

Built as planned. Settings › Browser has one switch above the profiles; the site card, the side panel and the MCP ask
page have "모든 프로필에 적용" as a link under the buttons; the address card has one more choice. The real-extension e2e
also had stale refs from the outline change (ref_1/ref_2 → the page's real refs) and a Stop wording, fixed in passing.
Extension 0.8.3 → 0.9.0 (the panel link). Decision: docs/decisions/20261130-browser-all-profiles.md.
