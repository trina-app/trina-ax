# Listed apps on the computer: find their command-line tool where it installs itself, and tell "app without its tool" apart

- Date (UTC): 2026-12-02 04:24
- Branch: `fix/local-app-known-paths`
- Status: done
- Where: desktop/src/common, shared/src/api, server/src/integrations/connections, web. Why: the desktop app finds and
  starts the program; the server and the page say what is wrong (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a fix to how an existing connector finds its program and what it says when it can't; no new
  feature or setting

## Goal

On a real Windows PC the Aside browser was installed (`C:\Program Files\Aside\Application\Aside.exe`, Start Menu
`Aside.lnk`) but the Aside CLI (`aside.exe`, what the Aside connector runs as `aside mcp`) was not. Trina said "Install
Aside on this computer first … aside.com/download", which is wrong for someone who has Aside. Windows' program search
was also weaker than the Mac's: no `~\.local\bin`, and a CLI installed after the desktop app started stayed invisible
until a restart (the app's PATH is fixed when it starts).

## Scope

In:

1. A listed app (LOCAL_APP_PRESETS) may name `knownPaths` per system: where its tool installs itself. `~` is the home
   folder; on Windows `%VAR%` is the variable's value, with Windows' own folder when LOCALAPPDATA, APPDATA or
   USERPROFILE are not set, and the path is skipped when another variable is not set. Tried after PATH. Aside: its own
   Windows order (`%ASIDE_CLI_INSTALL_DIR%\current\aside.exe`, `%LOCALAPPDATA%\Aside\CLI\current\aside.exe`,
   `~\.local\bin\aside.exe`, `~\.aside\bin\aside.exe`), on the Mac `~/.aside/cli/Aside CLI.app/Contents/MacOS/aside`
   (where Aside CLI puts itself; `~/.local/bin/aside` links there and was already searched) and `~/.aside/bin/aside`.
   The spec keeps `aside`: the confirm key (localCommandKey), the preset match and Aside's own extras are unchanged.
2. Windows: at check time the user's and the system's PATH are read again from the registry (`reg.exe query`, started
   from System32 by its full path, no shell, a few seconds at most, kept for a minute), `%VAR%` expanded. `~\.local\bin`
   is searched on Windows too.
3. Windows: a listed app may name the program it expects (`windowsProduct`: the ProductName in the .exe's version
   information; Aside: `Aside CLI`). An .exe found by that name whose version information says something else is
   skipped, so the Aside browser's `Aside.exe` is never started with `mcp`. The version information is read from the file
   (its PE resources) without running it; an .exe whose version information cannot be read is skipped too.
4. Not found, but the app itself is installed (Windows: a Start Menu shortcut with its name; Mac: its .app bundle in
   /Applications or ~/Applications): the desktop app says so (`LocalResult.appInstalled`, an optional field, so an
   older server ignores it). The server stores `local_cli_missing`, gives the AI the words to pass on, and the page
   says "Aside is installed, but its command-line tool isn't. Open Aside › Settings › Developers to install it, then
   try again." (en.ts first, then ko, id, ja, es, zh).

5. Added during the work (the owner): ego lite gets the same, from data only. Its Mac paths
   (`~/.local/share/ego/active_version_dir/Helpers/ego-browser`, the app framework's `Versions/Current/Helpers`) were
   seen on an installed Mac and in its install guide; its Windows folder and its .exe's ProductName could not be
   confirmed from a real source, so neither is declared (its setup adds the folder to the person's Path, which the
   registry read finds). Its Start Menu shortcut and Mac bundle mark the app as installed.
6. The note links to the app's own guide, a preset field `cliHelpUrl`: Aside https://aside.com/developers ("Install
   the CLI from Aside's Developer settings"), ego lite https://lite.ego.app/document/en/docs/ego-browser ("If the
   command cannot be found, finish browser onboarding"). No screenshots.

Out: other programs' version information (only listed apps name one); a typed command keeps today's lookup (PATH, then
the usual folders) and gets the fresh registry PATH like every command.

## Steps

1. shared: preset fields `knownPaths`, `windowsProduct`, `app` (shortcut and bundles); `LocalResult.appInstalled`.
2. desktop/programs.ts: candidates instead of the first match; known paths; `%VAR%` expansion with checks; registry
   PATH; PE version-information reader with bounds checks. local-apps.ts: `locate(spec)` uses them; `~\.local\bin`.
3. server: cause `cli_missing` → reason `local_cli_missing`, words in six languages, AI words.
4. web: the Aside page's note for `local_cli_missing`; Check again shows for it.
5. Unit tests with a fake program host; decision file; changes file.

## Decisions

docs/decisions/20261202-local-app-known-paths.md (known paths, registry PATH, the .exe identity check read from its
version information without running it). Builds on docs/decisions/20261124-windows-local-apps.md.

## Risks

Security: no shell anywhere (reg.exe by full path from SystemRoot, which must be a local drive path, else C:\Windows);
no file is run before its identity is read from its bytes; an expanded `%VAR%` must be a full local path (no share, no
relative value, no `%` left), and every found path still passes the share check. The PE reader reads at most a few MB
and checks every offset. No migration. Five app languages + English: new words in each.

## Tests

`bun run typecheck`, `bun run check:prepush`, unit tests: tests/unit/e-local-apps-windows.test.ts and the other
local-apps, programs and desktop tests. New tests: Windows known path found, registry PATH, browser exe refused, app
installed without its tool → new reason and words, Mac unchanged plus its known path.

## Result

Built as planned, with items 5 and 6 added. Tests: tests/unit/e-local-apps-known-paths.test.ts (16), the web page's
note and link (web/test/unit/local-app-page.test.tsx). The PE reader is tested with a built file and 200 random byte
changes (never throws).
