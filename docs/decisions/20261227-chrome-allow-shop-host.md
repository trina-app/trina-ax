# The AI may open the public shop (shop.trina.app) in the person's Chrome

- Date: 2026-12-27
- Status: accepted
- Supersedes: none (narrows the team block of [the AI's browser in the person's own Chrome](20261128-trina-in-chrome.md) by one host)
- Branch: fix/chrome-allow-shop-host (the owner, 2026-12-27: remove the block on the shop)

- **Ask:** the AI may not open shop.trina.app, a public shop and not a team page, because the hosting service's whole
  domain is a team host.
- **Rule:** exactly the host `shop.trina.app` is left out of the service domain's block, on the server and in the
  extension. It is an ordinary site: the person is asked before it is first used. The domain itself, team addresses,
  console, relay and every other name under it (www.shop, a.shop, xshop) stay blocked. A team that has that very
  address in its server configuration (public origins, allowed hosts, tunnel, Tailscale name) keeps it blocked. A
  Chrome that is only linked through that address does not: the server's list replaces the extension's on hello
  (`chrome-extension/src/link.ts`), and only history search adds the linked address.
- **Rule, the name:** `shop` is a reserved team name (relay names and the control plane's list), so no new team gets
  the shop's address. Teams that may already hold the name were not checked.
- **Why:** the block exists so the AI can never press its own cards in a signed-in team page; the shop has none.
- **Left out:** "Always" on the site card (a kept site is a registrable domain, here the whole service domain).
- **Release:** server and extension both; the extension matches subdomains of what the server sends by itself.
- **Tests:** `tests/unit/chrome-ext-sites.test.ts`, `tests/unit/chrome-team-hosts.test.ts`,
  `tests/unit/chrome-shop-guard.test.ts`.
- **Version impact:** patch.
