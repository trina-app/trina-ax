# A listed app's program is looked for where it installs itself, and only the right program is started

- Date: 2026-12-02
- Status: accepted
- Supersedes: none
- Branch: fix/local-app-known-paths (a real Windows PC with the Aside browser and no Aside CLI)

- **Ask:** on Windows, Trina said "Install Aside on this computer first" to someone who had Aside: the browser was
  installed, its command-line tool (`aside.exe`, what the connector runs as `aside mcp`) was not. Windows' search for
  the program was also weaker than the Mac's.
- **Rule:**
  - A listed app (LOCAL_APP_PRESETS) declares data, no per-app code: `knownPaths` per system (`~` is home; on Windows
    `%NAME%`, with Windows' own folder when LOCALAPPDATA, APPDATA or USERPROFILE are unset, any other unset name skips
    the path), `windowsProduct` (the ProductName its .exe must have), `app` (its Start Menu shortcut name and Mac .app
    bundles) and `cliHelpUrl` (the app's own page on installing its tool). Known paths are tried after PATH, only for
    the preset's exact command. The spec keeps its bare command, so the confirm key (localCommandKey) and the preset
    match never change with where the program was found.
  - Windows: PATH is read again from the registry (system, then the person's) by `reg.exe` from System32 by its full
    path, no shell, 3 s at most per key; kept a minute, read again when a check finds nothing. `~\.local\bin` is
    searched on Windows too.
  - Windows: a preset's `windowsProduct` is checked on every .exe or .com found for it. The version information is read
    from the file's PE resources by a bounds-checked reader (at most 8 MB of the resource section), never by running
    it. A file whose ProductName is another, or cannot be read, is skipped and named in the error. A .cmd shim is not
    checked (it has no version information; npm-installed CLIs keep working).
  - Not found, but the app is there (its shortcut or bundle): the desktop app answers `appInstalled: true` beside cause
    `not_found` (an optional field: an older server reads the answer as before). The server stores
    `local_cli_missing`; the page shows the app's own steps and a link to `cliHelpUrl`; the AI is told never to say
    "download it again".
  - An expanded variable must give a full local path: a value with `%`, `;`, `"`, a control character or a share
    prefix, or a result that is not a drive path, is dropped. SystemRoot is used only when it is a drive path, else
    C:\Windows.
- **Why:** the Aside CLI installs itself in its own folder and PATH entries reach only programs started after the
  install; a case-blind `aside` can match the Aside browser's `Aside.exe`, which must never be started with `mcp`.
- **Data, as confirmed:** Aside on Windows: its own CLI lookup order (`%ASIDE_CLI_INSTALL_DIR%\current`,
  `%LOCALAPPDATA%\Aside\CLI\current`, `~\.local\bin`, `~\.aside\bin`), ProductName `Aside CLI`; on the Mac
  `~/.aside/cli/Aside CLI.app/Contents/MacOS/aside` (where `~/.local/bin/aside` links on an installed Mac). ego lite on
  the Mac: `~/.local/share/ego/active_version_dir/Helpers/ego-browser` and the app framework's `Versions/Current`
  (seen on 0.6.4, and its install guide). ego lite on Windows: its setup adds its folder to the person's Path (its
  guide), found by the registry read; the folder and its .exe's ProductName were not confirmed from a real source, so
  neither is declared.
- **Left out:** version checks for programs the person types; Linux app detection.
- **Version impact:** patch.
