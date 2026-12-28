# A test copy of the desktop app does not update itself

- Date (UTC): 2026-12-16 02:27
- Branch: `fix/test-copy-no-self-update` (stacked on `fix/test-copy-home-isolation`, #1522)
- Status: done (PR into dev)
- Where: desktop/src/common/update.ts, desktop/src/main (updater.ts, main.ts), tests. Why: found in the review of #1522.
- Version impact: patch (a fix in desktop code; the installed app's updater behaves as before)

## Goal

A packaged copy with its own data folder (`MYCEL_DESKTOP_USER_DATA`) neither checks for, downloads nor installs updates.
Read in the code, not seen in a run: `updateMode` does not know the data folder, so such a copy updates like the installed
app. On Windows the installer it runs would replace the installed app. On a Mac the app Squirrel.Mac opens again may no
longer have the variable: it would then use the person's real data folder and set up the Chrome helper.

## Steps

1. `updateMode` gets one more input, the own data folder: a packaged app with one is `off`, also when a mode is forced.
   `off` already means no timer, no menu item and no check. updater.ts passes it.
2. main.ts: such a copy does not act on an update record in its data folder either (a copied folder can hold one).
3. Correct the by-hand check in docs/decisions/20261208-app-sets-up-chrome-local.md: since #1522 it no longer runs the
   setup.

## Decisions

None: the rule is the one of common/link-handler.ts.

## Risks

- The installed app: every call without the variable gives the mode it gave before (tests for the three systems).
- e2e: menu.spec.ts and update.spec.ts run an unpacked app with its own data folder and a forced mode; the rule is for
  packaged apps only. The Linux install check sets the variable but tests no update from inside the app; the Windows one
  removes it.

## Tests

Unit: office-update, office-update-desktop, office-update-desktop-updater, desktop-update-guard, g-mac-app, g-linux-app,
e-desktop-*; `bun run typecheck`, `bun run check:prepush`; e2e in CI.

## Result

Built as planned. The two new tests fail without the fix: the mode for each system, and the real updater class against a
fake electron-updater (no check, no download, no install handler). No app was started and no real installer ran.
