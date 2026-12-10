# Free-roam demo: a named leadership-only file, and "switch person" between Mina and Daniel

- Date (UTC): 2026-12-05 08:03
- Branch: `feat/demo-named-file-switch` (public trina-ax); `feat/switch-person` (private demo gate repo)
- Status: done (PR open)
- Where: `scripts/demo/steepling/`, `scripts/demo/company/`, `scripts/demo/free-roam/`, `shared/src/api/demo.ts`,
  `server/src/routes/demo.ts`, `web/src/components/demo/`, `web/src/lib/freeRoam.ts`, `web/src/i18n/`. Why: the demo's
  only permission scene ("Show me the management folder" → "can't find") reads like a missing folder, not like access
  control.
- Version impact: minor. The free-roam demo gets a second person and a person switch (a new web control, the demo
  file's schema allows two people); nothing changes outside demo mode.

## Goal

A visitor sees in one minute: (1) a real file exists, because a colleague said so in a room; (2) as the new hire, the
AI can't find it among her folders and says nothing about it; (3) as the CEO, the same question gets the file's
contents. No product rule changes: the product never names what you can't open (decision
`20261122-demo-permission-scene.md`, Rules 1–3). A person in a room tells that the file exists, not the product.

## Scope

In (the review's "simpler version": scene A and a minimal scene B):

- A file with no year in its name in the CEO's folder, per locale: en `shared/Leadership/Salary bands.xlsx`, ko
  `shared/대표/연봉 테이블.xlsx`, and the same idea in ja, zh, es, id. Committed `.xlsx` assets per locale, through the
  content's existing `{ asset }` files (no generator at build time). No month names or dates in it.
- Daniel's message in #Everyone names the folder and the file and says it is leadership-only for now. Plain text, no
  attachment, no `{file:}` link.
- Home's chip "Show me the management folder" is replaced by a chip asking to summarize that file (the same words in
  every locale; it is the demo's `sameQuestion`). As Mina: "can't find" and the folders card. As Daniel: the bands.
- Grace Kim (office and finance) owns the team. Daniel is a plain member: write on the CEO's folder, read on each other
  team's group folder (one read rule per group folder, not one on `groups`). The owner or an admin is never a demo
  person (`routes/demo.ts` keeps `role === 'member'`; content.ts keeps "the owner is never a demo person").
- Two demo people in a free-roam demo: newHire (Mina) and ceo (Daniel). The demo gate decides which ones each copy
  has: it cuts each copy's demo.json `personas` to its `pool.switchPersonas` (newHire only when that is empty).
- "Switch person" in the free-roam bar, only when the instance has more than one person: a small sheet with the two
  names; a pick is a same-origin form POST to the gate's `/__demo/switch` (`who=<key>`). Every failure comes back as a
  303 to `/?switch=failed`; the web shows `demo.free.switchFailed` once and drops the parameter.
- Daniel's Home: one or two past chats of his (content `chats`), so it is not a first-time Home; chips: the same
  question first, then his own.
- Per-tab storage the app keeps across a switch is keyed by the person.

Out: per-person stats, a canary `--switch`, any folder-sharing scene (Daniel, a member, cannot share the CEO's
folder), sharing the file to Mina, a third person, a bigger question budget.

## Steps

1. This plan.
2. Content (6 locales): strings (file name, Daniel's message, chip, Daniel's intro and chats), committed `.xlsx`
   assets, make.ts (owner swap to Grace, Daniel member with rules, personas newHire + ceo, checks, recentHidden).
3. Schema (`DemoFile`: a free-roam demo has newHire and at most one more), content.ts (free roam keeps newHire + ceo),
   build-snapshot (hygiene and verification for two people: Mina closed on the file, Daniel opens it; Daniel's Home has
   past chats), API summaries and `bun run docs:api`.
4. Web: switch button + sheet, `?switch=failed` notice, Home chips per person, i18n in every app language.
5. Tests: demo-company-seed (owner Grace, Daniel member, file per locale, message, chip), schema, the switch refuses
   owner/admin and works for both members, leak parity as Mina for the hidden file vs a missing one (read, list, glob,
   grep, query_data, unzip_file, copy_files, edit_office, the chat file-attach API, search, Recent), web unit tests.
6. Decision `docs/decisions/20261205-demo-named-file-and-switch.md`; `changes/demo-switch-person.md`.
7. Gate repo: `pool.switchPersonas` (default `[]`), persona trimming of demo.json, `POST /__demo/switch` (same origin,
   the visitor's own live instance, key in switchPersonas, rate limit per instance, gate key server-side, the visitor's
   instance cookies forwarded with `cookiesForInstance` and never the gate's own visitor cookie), `inst.persona =
   'newHire'` in `resume()` and `start()`, tests.
8. Local snapshot (en, ko), real UI at 1440 and 390; independent review; batch to dev (house rule).

## Rebuild and deploy (gate README "Deploy and rollback")

1. After the batch merges to `dev`: note the trina-ax commit; gate repo PR merged, HEAD clean on `origin/main`.
2. Operator machine: `sh demo-gate/linux/stage-remote.sh <host> <trina-ax dev commit>`.
3. Host as root: `tddeploy prebuild --stage /var/tmp/trina-demo-stage --expect <app>@<gate>` (not 03:45–06:00).
4. Set `pool.switchPersonas: ["newHire","ceo"]` in `gate.json` (check it after install).
5. `tddeploy deploy --stage … --expect <app>@<gate>` in a quiet hour, then `tddeploy status`.
6. Walk scenes A and B on the live demo in en and ko.

## Rollback

- Fast: `pool.switchPersonas: []` in gate.json and restart the gate: each copy has Mina only, no button.
- Full: `tddeploy rollback --expect <old app>@<old gate>`.
- Public repo: revert the commits in a new PR (no migration, no data).

## Decisions

New: `docs/decisions/20261205-demo-named-file-and-switch.md`. Amends `20261122-demo-permission-scene.md` (the scene's
chip) and `20261119-demo-free-roam-a.md` (one person → newHire plus at most one); Rules 1–3 stay.

## Result

Built as planned (A + the small B). Grace Kim owns the team; Daniel Okoye is a member with write on Leadership and
read on every team folder; "Salary bands.xlsx" (ko "연봉 테이블.xlsx") ships per locale as a committed asset; Daniel's
#Everyone message names it; the last Home chip asks to summarize it. The free-roam copy carries Mina and Daniel; the bar
has "Switch person" (a form POST to the gate, `/?switch=failed` on a failure).

Checked: demo unit tests, tests/security, web unit tests, typecheck, check:prepush; snapshots built and verified for en
and ko (incl. the switch to Daniel); a local gate walk at 1440 and 390 in en and ko (Mina's chips, the switch sheet,
Daniel's Home with no first-time panel, Daniel opens the file and Mina gets 404, back to Mina with her chat, the failed
switch notice). Found on the walk and fixed: on a phone the sheet's history entry sent Daniel back to Mina's chat, so
the sheet now closes first and the form goes once the history settles; the tab's saved places are cleared on a switch.

Not done here: the AI's real answer to the chip (Mina's refusal, Daniel's summary) was not run with a live model; the
tools under it are covered by tests/unit/demo-named-hidden-file.test.ts. Per-person stats, a canary switch and the
sharing scene are out of scope.
