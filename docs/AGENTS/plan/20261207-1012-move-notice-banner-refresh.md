# An open page drops the "moves in about 5 minutes" notice once a hosted server move is done

- Date (UTC): 2026-12-07 10:12
- Branch: `fix/move-notice-banner-refresh`
- Status: done
- Where: web (`components/ManagedNoticesBanner.tsx`, `lib/managedNotices.ts`, `lib/serverUpdating.ts`). Why: the
  operator's notices banner is web code, shown by `Layout` on the web, in the desktop app and in the phone layout (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch. A bug fix in when the banner reads the notices again; no API, setting or new feature.

## Goal

Owner report: after a hosted team's server move, the old "In about 5 minutes your team server moves…" banner still
shows next to the "Your team server moved…" banner.

Cause: the hosting service (trina-cloud `pool-move`) kept the heads-up in the team's notices through the move and
never pushed the cleared list, so the team server itself served both (fixed in trina-cloud, its own PR). On this side,
a tab that was open through the move read the notices only every 5 minutes, so it could keep the heads-up for up to 5
minutes after the server came back.

## Scope

In:
- The banner reads the notices again when the server answers after the relay's maintenance page (the move) or an
  update (`useServerUpdating` goes from updating to not), and when the tab comes back into view, besides every 5
  minutes.
- Unit test for those reads.

Out:
- The notice texts and which notices exist (the hosting service's).

## Steps

1. `lib/serverUpdating.ts onServerBack`; `lib/managedNotices.ts keepNoticesCurrent`.
2. `ManagedNoticesBanner` uses them.
3. `web/test/unit/managed-notices.test.ts`.
4. `changes/move-notice-banner-refresh.md`.

## Decisions

none

## Risks

- One more `GET /api/managed/notices` per tab-visible and per server-back: a small read.

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun test web/test/unit/managed-notices.test.ts web/test/unit/server-updating.test.ts`.

## Result

The banner reads the notices again at once when the server is back after a move or update and when the tab is shown.
With the trina-cloud fix, a move shows the heads-up, then the maintenance page, then only "moved".
