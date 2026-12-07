# Desktop app: a newer release replaces the update waiting for a restart

- Date (UTC): 2026-12-07 09:27
- Branch: `fix/desktop-update-newer-replaces-pending`
- Status: done
- Where: desktop/src/main/updater.ts. Why: the desktop updater is a desktop main-process concern (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a bug fix in the desktop app's update check with no new setting or API

## Goal

A desktop app that has downloaded an update and waits for a restart never looks at the feed again: `check()`,
`manualCheck()`, `checkWindows()` and `verifyDownload()` all return early once `ready` is set. Seen 2026-12-07 on the
owner's Mac: 0.41.0 had 0.42.0 waiting since 03:45Z, 0.43.0 was offered from 09:00Z, and "Check for updates" still said
0.42. The person restarts into 0.42 and needs a second restart for 0.43; with several releases a day this gets worse for
people who leave the app open. After this change a restart goes straight to the newest verified release.

## Scope

In:
- The timer's check and the menu's check ask the feed while an update is ready. A version newer than the ready one is
  downloaded and verified on the same path (verifyDownload, the refused set, installsVerified); only a verified newer
  update replaces `ready`. A feed that offers the ready version (or older) downloads nothing.
- The waiting update is never dropped before the newer one is verified. Windows (NSIS) and the Linux AppImage:
  electron-updater empties its `pending` folder before a new download, so the verified installer is moved to a
  `kept` folder next to it first, and the install (restart, quit, idle restart) always runs the verified file with the
  verified bytes. macOS: Squirrel.Mac keeps the staged update until it stages a newer one, which happens only after the
  newer zip is verified; a refusal leaves the staged one.
- The menu's check says what it found: the newer version downloading, or the ready one (also when the check fails).
- An idle restart waits while a newer update downloads or is checked.

Out: no new prompt, dialog or setting. The Linux .deb and the old Mac notice (no auto-install) are unchanged.

## Steps

1. updater.ts: drop the `ready` early returns; compare a found version with `ready`; keep the ready installer outside
   `pending` before a newer download (Windows/Linux); remember electron-updater's download record with the verified
   file and point it back at that file before an install; on a refusal or failed download keep the ready one.
2. Unit tests in tests/unit/office-update-desktop-updater.test.ts (Windows, Mac, Linux AppImage): ready 0.42 + feed 0.43
   → 0.43 downloaded and ready; refused newer → 0.42 stays ready and installs; feed = ready → nothing downloaded; the
   menu says the newer version.
3. changes/desktop-update-newer-replaces-pending.md.

## Decisions

None new. Follows docs/decisions/20261116-quiet-desktop-updates.md (quiet updates, no restart question).

## Risks

- electron-updater internals (`downloadedUpdateHelper` fields) are read and written; pinned at 6.8.10. A change there
  makes installsVerified refuse (nothing installs), not install an unchecked file.
- Squirrel.Mac staging a second update over a first one is documented Electron behaviour (each checkForUpdates
  downloads again) but was not run on a real Mac here.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/office-update-desktop-updater.test.ts` and the other
desktop update unit tests.

## Result

Built as planned in desktop/src/main/updater.ts: the checks no longer stop at `ready`; a found version is compared with
the ready one (same or older: nothing downloads, the menu says it is ready); before a newer download on Windows and the
AppImage the verified installer moves to `<electron-updater cache>/kept/<same name>` (if it cannot move, nothing
downloads); the verified file's electron-updater download record is remembered and put back before every install, so
a refused, broken-off or still-unchecked newer download never changes what installs; the replaced installer is deleted
once the newer one is ready, and a kept file from an earlier run once per run. Mac: Squirrel.Mac only gets the newer
zip after it is verified; a refusal (ours or Squirrel's) leaves the staged one. An idle restart waits while a newer
update downloads or is checked. 9 new unit tests (Windows, Mac, AppImage); 7 of them fail on the old code.
Not run on a real Mac or Windows install.
