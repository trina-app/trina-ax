# The desktop app sets up Trina AX in Chrome for Claude Code, Codex and the Claude app by itself

- Date (UTC): 2026-12-08 10:48
- Branch: `feat/app-sets-up-chrome-local`
- Status: done
- Where: `desktop/` (the app ships and runs the local helper), `web/src/components/settings/ChromeLink.tsx` (one row),
  `web/src/i18n`. Why: the owner, 12-08, "트리나 앱 깔면 같이 되게 해줘": one install, like Aside, instead of a second
  installer for the person's own AI apps.
- Version impact: minor (the desktop app sets up a new connection by itself and Settings › AI browser gets a new row).

## Goal

Installing or updating the Trina AX desktop app also sets up "Trina AX in Chrome" for the person's own AI apps
(Claude Code, Codex, the Claude app). No admin rights, no terminal, no dialog. A person who never heard of the separate
installer gets the same result.

## Scope

In:
- The app carries the local helper (`chrome-extension/local`, the program the separate installer installs) on Mac
  (both processors), Windows x64 and Linux x64/arm64. It is the already-built, already-signed file of a published
  `chrome-v<version>` GitHub Release, pinned by version and sha256 (`desktop/native/chrome-local/helper.json`), fetched
  and checked by the dist scripts (`desktop/scripts/chrome-local-fetch.ts`). No new build and no workflow change: the
  release jobs already run the dist scripts.
- On each start (primary instance, the switch on) the app runs the helper's own `install --profiles=check` when it has
  not yet, after an app or helper update, when the program is missing, or a day after the last run (an AI app installed
  since). The same code as the separate installer: nothing forked.
- One copy: the program stays `~/.trina-chrome/bin/trina-chrome` (`%LOCALAPPDATA%\trina-chrome\bin\trina-chrome.exe`).
  The newer of the app's copy and the installed one runs the install (a Linux package's `/opt/trina-chrome` counts as
  installed). An older separate installer run later still works; the next app start brings the newer program back.
- Off: the newer program's `uninstall` (exactly what install added: host manifests or HKCU keys, our MCP entries, our
  unchanged skill, the folder). Windows uninstall of the app (not an update): the same, only when the app made the
  setup (a mark file in the helper's folder). Mac and Linux have no uninstall hook: the setup stays and keeps working.
- Settings › AI browser: one row "Use in Claude Code · Codex · the Claude app" with a switch (on by default) and one
  line under it: the apps it was added to, or "No AI apps found". Desktop app only (bridge `chromeLocal`).
- Mac signing: the two Mac programs keep the Developer ID signature, hardened runtime and entitlements the chrome
  release gave them (`signIgnore`, skipped by the ad hoc afterPack pass); the app's signature seals them and
  notarization checks them with the app. Windows: the signed exe is not signed again (win-sign.ts skips a file with a
  valid timestamped signature of ours).

Out:
- Changes to the extension or the helper (team mode and standalone already run side by side in one profile:
  `chrome-extension/src/local.ts` `autoLocal` does not look at the team link, and the helper strips team fields).
- Removing the setup on Mac or Linux when the app is deleted (no hook exists).
- A download of the helper at run time.

## Steps

1. Plan (this file).
2. `helper.json` pin and `desktop/scripts/chrome-local-fetch.ts`; dist scripts; electron-builder configs (extraFiles,
   x64ArchFiles, signIgnore); win-sign skip; NSIS uninstall step.
3. `desktop/src/main/chrome-local.ts` (no Electron import): find the app's program and the installed one, compare
   versions, run install/uninstall with a CLI-friendly PATH, keep the switch and the last run in userData, read the
   result from the helper's `state.json`. main.ts and preload wiring, bridge type `chromeLocal`.
4. The Settings row and its words in the six languages.
5. Unit tests (fake helper program, made-up HOME), docs: decision, CONNECTIONS.md, changes file.
6. Real check: a packaged Mac build with `MYCEL_DESKTOP_USER_DATA` and a made-up HOME (fake Claude Code and Codex);
   Windows QA laptop if reachable.

## Decisions

- New: `docs/decisions/20261208-app-sets-up-chrome-local.md`. Amends the **setup** rule of
  [20261202-chrome-local-installer](../../decisions/20261202-chrome-local-installer.md) (the app is a second way in; the
  installer stays).

## Risks

- Size: each desktop download grows by the helper (Mac about +130 MB unpacked for two processors, Windows and Linux
  about +110 MB). Called out in the PR.
- Mac notarization with pre-signed helpers: checked by the next `mac-app.yml` run; the PR says so.
- The person's CLI configs: only through the CLIs' own `mcp add/remove` and the helper's own merge, which leave every
  other entry; tests use a made-up HOME only.
- No migration, no server change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, unit tests
`tests/unit/e-desktop-chrome-local.test.ts` (new), the chrome-local and desktop config tests, and the web unit test for
the row.

## Change after review (the owner on PR #1266, 2026-12-08)

Do not bundle the helper: the app carries only the pin (`helper.json`) and, on first run or when the pin changes,
downloads only this computer's file from the release, checks size and sha256 before running anything, and retries at
the next start or the hourly check when offline (Settings: "Sets itself up once you're online"). Reverted: the dist
scripts' fetch, the Mac signing of bundled helpers, the win-sign skip and the packaging rules. Reason: about +190 MB on
a Mac and +110 MB on Windows and Linux per download; the app needs the network anyway, and the pin in the signed app
keeps one trust path.

## Result

PR #1266. First version bundled the helper; after the owner's review the app carries only the pin and downloads the
one file it needs (chrome-v0.13.4, the newest published chrome release). No extension change, no workflow change.
Real checks, each with a made-up HOME/profile and the download really from the release: a packaged Mac arm64 build
(the real Claude Code connected to the downloaded helper) and a Windows build on the QA laptop. First start set
everything up, switch off removed exactly that. Open: the NSIS uninstall step is not walked by hand.
