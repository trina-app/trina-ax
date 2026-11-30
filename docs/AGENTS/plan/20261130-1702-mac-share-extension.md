# Trina AX in the Mac share menu (Finder, Photos, Safari → the same share-in sheet as the phone)

- Date (UTC): 2026-11-30 17:02
- Branch: `feat/mac-share-extension`
- Status: in progress
- Where: desktop/ (a macOS Share extension built next to the app, its hand-off to the running app), web/ (the share-in
  store takes from the desktop app too), shared/ (the bridge contract). Why: the owner wants Trina AX in the share menu
  everywhere, like Slack; the phone has it since #849 and the Mac was the follow-up
  (docs/decisions/20261130-share-into-trina.md "Left out").
- Version impact: minor (a new feature; an older page or an older app keeps working without it).

## Goal

Share → Trina AX in Finder, Photos, Safari (any app with the macOS share menu) opens the Trina AX app with the same
sheet the phone shows: Ask Trina, or send to one of my conversations, the team line with Switch team, and when signed
out the share waits for the sign-in. No new UI: the page's ShareInSheet.

## Scope

In:
- `desktop/native/share-extension/`: a small Swift Share extension (`<app id>.share`, sandboxed, App Group
  `<team id>.<app id>`), built by a script like chrome-host and signed with the Developer ID before electron-builder
  (which leaves Contents/PlugIns to us); embedded in the dmg build only (dist:mac:release), Contents/PlugIns.
- Hand-off: the extension copies what came (files under numbered names, never the sharer's name on disk; the
  links and text; a manifest) into the App Group container and opens `trina-ax://share-in?id=<uuid>`. The app moves
  the copy into its own data folder, checks it again (regular files only, the phone's limits: 50 MiB a file, 200 MiB and
  20 files together, names made safe by the app), keeps one share for 30 minutes, and gives it only to the team page.
- Bridge: `mycelDesktop.shareIn` (take / done / onShare). web/src/store/shareIn.ts takes from whichever app it runs in;
  the sheet's Switch team opens the desktop app's team list.
- The main app's entitlements gain the App Group (team-prefixed: no provisioning profile; notarization unchanged).

Out: Windows (its share target needs an MSIX package identity), Linux; posting straight from the extension without
opening the app.

## Steps

1. Pure hand-off code (`desktop/src/common/share-in.ts`): link parse, manifest check, ingest, take, done, expiry, start
   clean. Unit tests.
2. Main process wiring (link → ingest → page event), preload bridge, shared contract.
3. Web: the store and the sheet use the desktop bridge too. Unit test.
4. Swift extension + build.sh + electron-builder devid config (PlugIns, x64ArchFiles, entitlements).
5. Local test: a Developer ID signed build, the extension on in System Settings, share PNG / PDF from Finder and a URL
   from Safari; screenshots. Notarize the local build once to prove it passes.
6. Decision file, changes/ note, docs (RELEASE-CI.md Mac app), review, PR.

## Decisions

docs/decisions/20261201-mac-share-extension.md (new): App Group with the team prefix (no portal step, no profile),
numbered names on disk, the app's own re-check, the dmg only.

## Risks

- Signing: electron-builder skips Contents/PlugIns, so the extension must be signed before; the app's final signature
  seals it. Notarization rejects an unsigned or non-hardened nested binary: checked locally.
- The App Group on a non-sandboxed Developer ID app: a team-prefixed group needs no profile; checked by launching the
  signed app.
- Security: the app reads only the manifest and numbered regular files from its own group container (no symlinks),
  re-checks sizes, and hands them to the team page's top frame only (fromApp).

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/desktop-share-in.test.ts (new), web/test/unit share-in test,
the desktop e2e smoke, a dmg built and checked locally (desktop/ is touched).

## Result

(at the end)
