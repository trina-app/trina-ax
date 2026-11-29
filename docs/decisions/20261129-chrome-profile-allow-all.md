# "Allow all sites in this profile": one answer, and the AI never asks about a site in that browser profile again

- Date: 2026-11-29
- Status: accepted
- Supersedes: the line of [the AI's browser in the person's own Chrome](20261128-trina-in-chrome.md) "Rule, profiles"
  that "Allow all websites" opens nothing in a profile, for the profile's own new choice only (the person's
  account-wide "Allow all websites" still opens nothing there)
- Branch: fix/chrome-profile-allow-all (the owner, 2026-11-29, about the Chrome site card: "이걸 진짜 매번 매번
  띄울꺼야???"; plan [20261129-0127-chrome-profile-allow-all](../AGENTS/plan/20261129-0127-chrome-profile-allow-all.md))

- **Ask:** the site card ("AI가 내 브라우저 프로필 'Chrome on Mac'에서 drive.google.com를 쓰려고 해요") comes back for
  every new site. Rule A (Always allow is final) and Claude Code as the floor: one answer should end it for that profile.
  #753 removed an "Allow all websites" answer from this card because it did not apply to a profile; this one does.
- **Rule, the choice:** each linked profile is in one of three: ask for each new site (the default for new links),
  allow all sites, only these sites (`chrome_links.all_sites`, migration 466; never together with `only_listed`).
  "이 프로필에서 모든 사이트 허용" on the chat's Chrome site card, on the address card of a call in that profile (with
  the "Allow all websites" risk sentence), and on an MCP app's ask page turns it on; Settings › Browser shows per profile
  "사이트마다 묻기" (off = all sites), not shown while "이 사이트만" is on. Final until the person changes it there.
  Audited (`ai.always_allow` kind `chrome_all_sites`; `chrome.link_update` allSites).
- **Rule, where it holds:** in every chat and the person's scheduled runs and MCP apps, while the team lets people
  allow things for good (Admin › Team AI settings: Always allow and Allow all websites; off: not offered, not used, the
  row kept); never in a confidential chat. The server sends `anySite` with the profile's calls (extension 0.4.0 reads
  it); an older extension's `site_needed` is answered by the server without a card. The address check opens a plain
  address in that profile as under "Allow all websites" (①d); a long query, a random-looking part or an echo still asks.
- **Rule, what stays:** banking, payment and crypto sites still get the site card (one list for the extension and the
  server: `shared/src/sensitive-sites.ts`), without the "all sites" answer; the extension's hard blocks (the team's own
  addresses, account-security and password pages, OAuth consent, stores, this computer, office addresses without the
  office card) and the refusal of payment fields; the scheduled run's "no script in the person's Chrome".
- **Rule, shared chats:** the shared-chat browser notice and the change card where others wrote stay as they are
  (decision 20261128-trina-in-chrome "who drives"); the site card follows ①d's rule for shared chats (it holds there
  for the asker's own calls).
- **Fewer cards without it (checked):** a site's Always keeps its registrable domain (google.com covers
  drive.google.com); an address the person typed in the chat opens without the site card; an Always in one chat holds
  in every other chat of the person (tests).
- **Why not reuse the account-wide "Allow all websites":** it is about the AI's web reads and the desktop browser; a
  profile has the person's real cookies, so its choice is its own and changing it touches no other profile.
- **Tests:** `tests/unit/chrome-profile-all-sites.test.ts`, `tests/unit/remote-mcp-browser.test.ts` ("Allow all sites
  in this profile"), `web/test/unit/chrome-link.test.tsx`, `tests/e2e/chrome-extension.test.ts` (the real extension in
  throwaway Chromium profiles).
- **Version impact:** minor (a new per-profile setting and card answer, a migration; the extension 0.3.4 → 0.4.0).
