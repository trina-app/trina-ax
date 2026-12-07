# No "disk differs from the plan" warning while the hosting service moves the server

- Date (UTC): 2026-12-07 10:06
- Branch: `fix/disk-plan-while-moving`
- Status: in progress
- Where: server/src/system (the disk.plan check), shared/src/cloud-protocol (notices.json), web (connection banner). Why: the check reads the
  plan and the disk, and the control plane tells the server about a move through notices.json.
- Version impact: patch (a wrong warning on an existing screen becomes the right quiet line; no new feature or setting)

## Goal

A hosted team that pays while it is still on the small server gets its new plan file at once (members, answers at a
time), while the server itself moves to a bigger one a little later (free-upgrade move: a fresh backup, then a restore
on a paid host). Until the move finishes, Admin › System › Health and the owner's Home said "The disk size (5 GB)
differs from the plan (80 GB). Contact the hosting support team." A new customer saw it right after paying.

After this change:

- While the control plane says the move is waiting or running, the disk.plan row is a quiet "step still ahead"
  (`pending: 'scheduled'`, status `unknown`: no warning, no "needs attention", no "to fix" count) with a plain line:
  "결제가 끝났어요. 더 큰 서버로 옮기는 중이에요(보통 15분 안팎). 그동안 계속 쓰셔도 돼요."
- If the move failed, or the disk stays smaller well past the expected time, the row is a warning with a calm next
  step (the hosting team knows; contact support if it is still so after a day).
- An older control plane that does not report a move: a short grace after the plan file was written (`updatedAt`,
  3 hours, the control plane's own "stuck" time for the move job) shows the quiet line; after it, the calm warning.

Members who are not the owner never see it: Diagnostics is owner-only (unchanged).

## Scope

In:
- `NoticesFile.serverMove` (optional, nullish): `{ state: 'waiting' | 'moving' | 'failed', since, expectedBy }`,
  written by the control plane. The Go check (`mycel-ctl notices-set`) ignores keys it does not know, ax-hostd's gate
  uses a non-strict object, an older server drops the key: no root or kit change.
- The disk.plan check in `server/src/system/ops.ts` uses it, with the 3-hour grace as the fallback.
- New wording in `messages-linux.ts` (6 languages).
- Unit tests: waiting, moving, done (disk grown: no row), failed, past the expected time, old control plane inside and
  past the grace.

- Added 2026-12-07 (coordinator, same move): the apps' lost-connection line. GET /api/managed/notices also gives
  `serverMove` (every role); the web app reads it every 2 minutes (shorter than the control plane's 5-minute heads-up
  before it stops the server), so it knows before the drop. While a move is underway the connection banner and a place
  that could not be read say "서버를 더 큰 곳으로 옮기는 중이에요. 잠시 뒤 자동으로 다시 연결돼요."; the app reconnects by
  itself as before. A drop with a relay or server "updating" answer (one read of /api/health when the socket drops)
  says Trina is updating. Only an unknown drop says "check your internet connection", and the owner is never told to
  "tell the team owner" (new key `conn.offlineOwner`). Six languages. The desktop and phone apps show this same web app.

Out:
- The control plane side (trina-cloud): writing `serverMove` from its move job state; its own PR.
- The desktop app's own "could not load the address" page (desktop/src, only when the page cannot load at all; during
  the move the relay answers with its maintenance page): a desktop release, not this one.

## Decisions

None new. Uses `DiagnosticCheck.pending: 'scheduled'` ("the server does it by itself soon") as it is.

## Risks

- Contract: additive optional field in notices.json, MIT folder. The control plane re-copies files.ts.
- Five-plus app languages: the new lines are in ko, en, id, ja, es, zh like the rest of messages-linux.ts.
- Server-only: no desktop or phone change; no migration.

## Tests

`bun run typecheck`, `tests/unit/disk-plan-move.test.ts`, `tests/unit/g-linux-diag.test.ts`,
`web/test/unit/connection-banner-move.test.tsx`, `tests/unit/cloud-protocol.test.ts`, `bun run check:prepush`.

## Result

(filled in at the end)
