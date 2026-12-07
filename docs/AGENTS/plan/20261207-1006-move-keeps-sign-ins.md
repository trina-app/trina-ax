# A hosted team's server move (paid upgrade, host migration) keeps everyone signed in

- Date (UTC): 2026-12-07 10:06
- Branch: `fix/move-keeps-sign-ins`
- Status: done
- Where: server (`system/cloud-admin.ts`, `system/cli.ts`), native (`mycel-enroll` restore), shared
  (`cloud-protocol/enroll.ts`, MIT). Why: the restore step of a hosted move ends every sign-in (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch. A hosted move no longer signs people out; no new feature, API or setting. The enroll answer
  gains one optional field that older kits ignore.

## Goal

Owner, launch day: "The server move after the upgrade signs everyone out. A customer who just paid must sign in again."

After a free/trial team pays, the hosting service (trina-cloud `free-upgrade-move`, and the ops `pool-move`) moves it
to a paid host: stop the server, take a fresh `final` backup of the stopped server, restore it on a new VM
(`restore-r2` → `mycel-enroll` mode restore → `admin.js restore-artifacts`). `restoreArtifacts` always calls
`endSessions`, which deletes every session row, unused invites and reset links, and revokes the team invite link. So
web, desktop, phone and the Chrome extension all fall back to the sign-in screen right after paying.

Session tokens are random, stored as SHA-256 only, and checked against the `sessions` table; no server key signs them,
the cookie is host-only on the team address, which the move keeps (the relay key moves to the new VM). So the session
rows are the only thing lost.

`endSessions` exists because an *older* copy would bring back sign-ins that were ended, revoked or changed after the
copy. A move's backup is not older: it is made from the stopped server after the freeze, nothing can write after it, so
its sign-ins are exactly the live ones.

## Scope

In:
- `restore-artifacts --keep-sign-ins`: the restore keeps the sign-ins, invites, reset links and team link of the
  backup (no `endSessions`). Without the flag nothing changes.
- `EnrollRestore.keepSignIns` (optional boolean, cloud-protocol, MIT): the control plane sets it only for a move whose
  backup is the move's own `final` backup. `verify` never carries it (enrollResponseProblem).
- `mycel-enroll` restore passes `--keep-sign-ins` when the answer says so.
- docs/BACKUP-RESTORE.md: one sentence on the hosted move.

Out:
- Every other restore (admin restore, archive restore, office restore, an ops "restore to this point") still ends
  every sign-in.
- The control-plane side (trina-cloud: set `keepSignIns` for a move) is its own PR there.
- The team link's sealed copy: its key stays on the old VM (as today), so after a move the admin cannot copy the same
  link again (the link itself keeps working; "make a new link" as after any key loss).

## Steps

1. `restoreArtifacts(dir, to, { keepSignIns })`; `restore-artifacts --keep-sign-ins` in `system/cli.ts`.
2. `EnrollRestore.keepSignIns` + the verify rule in `shared/src/cloud-protocol/enroll.ts`.
3. `mycel-enroll`: `restoreInfo.KeepSignIns`, the flag on the admin.js call.
4. Tests: server unit (sessions kept with the flag, ended without), shared enroll schema, Go enroll test.
5. changes/move-keeps-sign-ins.md, docs/BACKUP-RESTORE.md.

## Decisions

none (a narrow exception to the restore rule, for a backup that is provably current).

## Risks

- A wrong `keepSignIns` on an older backup would bring old sign-ins back. Only the control plane sets it, only for
  `restore-r2` with a move purpose and a `final` backup; the field travels in the authenticated enroll answer.
- Kit compatibility: an older mycel-enroll ignores the field (sessions end, as today); the flag reaches admin.js only
  from a kit of this version, which carries both.
- The move takes effect for teams once the new-team template carries a kit with this change.

## Tests

- `bun run typecheck`, `bun run check:prepush`, the server unit tests for backup/cloud-admin, `go test ./cmd/mycel-enroll/`.

## Result

`restore-artifacts --keep-sign-ins`, `EnrollRestore.keepSignIns`, mycel-enroll passes the flag. Tests: g-cloud-admin
(a move's final backup keeps web/phone/desktop sessions and invites; the same backup without the flag ends them),
cloud-protocol (verify refuses keepSignIns), Go TestRestoreMoveKeepsSignIns. Control plane: trina-cloud
`fix/move-keeps-sign-ins`.
