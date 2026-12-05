# The free-roam demo's hosting gate moves to a private operations repository

- Date (UTC): 2026-12-05 00:39
- Branch: `demo/gate-private`
- Status: done
- Where: `demo-gate/`, its plans and CI job; comments in `server/`, `scripts/demo/`, `shared/`, `web/`, `tests/`. Why:
  `demo-gate/` is operator tooling for one hosted service (demo.trina.app), like the Mac hosting that was already private
  ops; it is not part of the product (see docs/REPOSITORY-RULES.md)
- Version impact: none, operator tooling only: `demo-gate/` is not in any release bundle and no shipped behaviour changes

## Goal

The demo gate (landing, per-visitor instance pool, reverse proxy, model upstream, the Linux host's install and deploy
scripts) is maintained in a private operations repository from now on. The public repository keeps what the product
itself needs: the server's free-roam demo kind (`server/src/demo/`), the snapshot builder (`scripts/demo/free-roam/`),
the web's free-roam screens and the scripted demo.

## Scope

In:
- Delete `demo-gate/` and the plans that are only about the gate.
- Remove `test:demo-gate` (package.json), the CI step, the test-all entry and `demo-gate` from tsconfig's include.
- Comments that point at `demo-gate/...` files say "the demo gate" instead; neutral wording about the gate's AI
  credential ("the demo gate holds the AI credential").
- `changes/demo-gate-private.md`.

Out:
- No behaviour change on a free-roam instance: its "Demo AI" stand-in connection keeps its kind (the live gate and the
  snapshots built for it expect it; a change needs its own PR and a live check).
- Git history is not rewritten.

## Steps

1. Import `demo-gate/` and the gate-only plans into the private repository; its deploy overlays the gate onto a public
   app commit, so the Linux host's paths do not change.
2. Delete them here; remove the scripts, CI step, tsconfig entry; fix comments and links.
3. `bun run typecheck`, `bun run test:unit` (demo areas), `bun run check:docs`, `bun run check:prepush`.

## Decisions

none (an operations move; docs/decisions/20261119-demo-free-roam-a.md still describes the demo kind).

## Risks

The next deploy of the live demo must stage from the private repository (it overlays its `demo-gate/` onto the app
commit). A stage made from a public commit after this change has no `demo-gate/` and `stage.sh` refuses it, so nothing
half-installs.

## Tests

`bun run typecheck`, `bun run test:unit`, `bun run check:docs`, `bun run check:prepush`.

## Result

As planned. `demo-gate/` and ten gate-only plans are in the private operations repository; its deploy script lays its
`demo-gate/` over a public app commit, so the host's paths and `tddeploy` stay as they were. Here: the folder, the
plans, `test:demo-gate`, the CI step, the test-all entry and the tsconfig include are gone; comments and the three demo
decisions name "the demo gate" instead of its files. The "Demo AI" stand-in connection is unchanged.
