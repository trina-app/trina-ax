# Trina in Chrome: take shop.trina.app (our public shop) out of the team block

- Date (UTC): 2026-12-27 14:15
- Branch: `fix/chrome-allow-shop-host`
- Status: done
- Where: trina-ax server and chrome-extension. Why: the shop is not a team page, but the block on the hosting
  service's domain covers it (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a page that was blocked by mistake opens as an ordinary site.

## Goal

The AI in the person's Chrome can open shop.trina.app, after the person allows the site as for any other site
(owner, 2026-12-27).

## Scope

In: exactly the host `shop.trina.app`, only as an exception to the hosting service's domain entry, in the server
checks and in the extension.
Out: trina.app, team addresses, console, relay and every other name under trina.app (www.shop, a.shop, xshop) stay
blocked; a team's own configured address stays blocked; "Always" on the site card (the site it would keep is the
whole domain, so it is still not offered for this host); the desktop browser and the dev environment's lists.

## Steps

1. One constant and one helper in `shared/src/service-hosts.ts`.
2. Use it in `coversTeam`, `keepUrl` (server) and `isTeamHost` (extension).
3. Tests for every opened and every still blocked address; extension version bump on the branch that releases.

## Decisions

docs/decisions/20261227-chrome-allow-shop-host.md

## Risks

A release of the server and of the extension is needed: the server sends `trina.app` to the extension, which matches
every subdomain itself. History search shows shop pages from then on (query values stay redacted).

## Tests

`bun run typecheck`, `bun test tests/unit/chrome-*.test.ts`, `bun run check:docs`.

## Result

Built as planned. The extension version is bumped only on the branch based on dev (extension releases come from dev;
main still has an older version number).
