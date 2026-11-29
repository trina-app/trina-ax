# Trina in Chrome: "Allow all sites in this profile", and fewer site cards

- Date (UTC): 2026-11-29 01:27
- Branch: `fix/chrome-profile-allow-all`
- Status: in progress
- Where: server/src/chat/tools.ts (browser calls in a profile), server/src/tools/url-gate.ts (the address card),
  server/src/connectors/remote-mcp/browser.ts (MCP apps), server/src/chrome/ (store, routes), shared/src/api (chrome,
  chats, ws), chrome-extension/src/calls.ts + sites.ts, web (site card, Settings › Browser). Why: the owner, about the
  Chrome site card: "이걸 진짜 매번 매번 띄울꺼야???".
- Version impact: minor (a new per-profile setting, a new card answer, a migration; extension 0.3.x → 0.4.0: it reads
  `anySite` for a profile)

## Goal

A person can answer the Chrome site card once with "이 프로필에서 모든 사이트 허용" and is never asked about a site in
that profile again (chats, scheduled runs, MCP apps). Rule A: final until they change it in Settings › Browser.

## Scope

In:
- Per profile one of three: ask for each new site (default for new links), allow all sites, only these sites
  (`chrome_links.all_sites`, migration 466; only_listed stays).
- The Chrome site card and the address card of a call in a profile offer "이 프로필에서 모든 사이트 허용" (only where
  the team allows "Allow all websites" and Always; never in a confidential chat).
- All sites: the server sends `anySite` with the profile's calls (the extension reads it; banking, payment and crypto
  sites still need the person's own Allow, hard blocks stay); an older extension's `site_needed` is answered by the
  server without a card; the address check opens plain addresses as under "Allow all websites" (①d), in the person's
  scheduled runs too.
- Shared chats: the shared-chat notice and change card stay; the site card follows ①d's shared-chat rule.
- Settings › Browser: per profile "사이트마다 묻기 / 모든 사이트 허용 / 이 사이트만".
- MCP apps: the same setting, and the ask page offers it.
- Fewer cards without it: a site's registrable domain covers its subdomains (checked), an address the person typed counts
  (checked), an Always in one chat holds in every chat (checked, test).

Out: changing the person's account-wide "Allow all websites" (it still opens nothing in a profile).

## Steps

1. Migration, store, API (ChromeLink.allSites, PATCH allSites), routes, audit.
2. Shared `sensitiveSite` (one list for the extension and the server); extension honours `anySite`; `chrome:bump minor`.
3. Server: profile.allSites in chat tools, url-gate, askChromeSite (card option + decision `all`), MCP.
4. Web: site card button, Settings › Browser mode row; six languages via ui-polish.
5. Tests: unit (server, extension, web), e2e with the real extension in throwaway profiles.
6. Decision file, changes file, docs/CONNECTIONS.md if touched.
