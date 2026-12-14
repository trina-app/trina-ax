# Chrome local: a copy of the program outside the person's own folder never repoints their AI apps or browsers

- Date (UTC): 2026-12-11 05:20
- Branch: `fix/chrome-local-config-repoint`
- Status: done
- Where: chrome-extension/local (the local program). Why: the helper's setup and the MCP start live there (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch (a bug fix in the local program; it ships with the next `chrome-v` tag, whose version on dev,
  0.16.16, has not gone out yet, so no extension bump: the local program is not in the extension's fingerprint)

## Goal

QA on 2026-12-11 ran a copy of the chrome-v0.16.10 program from a throwaway folder
(`~/w/trinaqa-1211/home/.trina-chrome/bin/trina-chrome`) with its own Chrome for Testing. The person's real
`~/.codex/config.toml` `[mcp_servers.trina-chrome] command` was rewritten to that copy (mtime 00:48:46Z, the second the
copy's helper first answered the extension). Root cause, in code:

1. `pathsOfProgram` takes any `<folder>/.trina-chrome/bin/trina-chrome` as the program's own folder, so the copy's helper
   used `program` = the copy.
2. The extension asked that helper `local.setupApps` (state.json had no `apps: true`). `host.ts` ran `setupApps` with
   `home = homeOf(paths)` = the throwaway folder, so the "is the existing entry ours?" check read
   `<throwaway>/.codex/config.toml` (none), while `codex mcp add`, run with the process's real HOME (Chrome had no
   CODEX_HOME), overwrote the person's real entry with the copy's path. The program did not ignore CODEX_HOME: it was
   not in Chrome's environment.
3. The same class: an MCP start of such a copy writes the helper manifests in the person's real browsers' folders
   (`registerHost`) pointing at the copy. QA was spared only because MYCEL_CHROME_DATA_DIRS pointed elsewhere.

The `claude_desktop_config.json` change (00:57:11Z) was not ours: the helper looked for it under the throwaway home
(absent), and the file never held the copy's path.

## Scope

In: the helper's `local.setupApps` and the MCP start's `registerHost` act only when the program runs from the person's
own folder (`baseFor(home)`: ~/.trina-chrome, %LOCALAPPDATA%\trina-chrome) or is the Linux package. Anywhere else the
helper answers "nothing set up" and changes nothing; the MCP still serves. `install` / `setup` are unchanged (they copy
the program into the person's folder and register that path, honouring CODEX_HOME and CLAUDE_CONFIG_DIR via the
inherited environment).
Also in (review): `uninstall` from a copy (the CLI, or `local.uninstall` on Windows / with CODEX_HOME in Chrome's
environment) removes only an AI-app entry that is exactly the copy, and not the person's skill; the MCP start of a copy
does not refresh the person's skills; `ownInstall` compares paths resolved through links (a symlinked HOME is still
the person's own install).

## Steps

1. `ownInstall(paths, home, sys, env)` in paths.ts.
2. host.ts `local.setupApps`: refuse unless ownInstall.
3. main.ts `mcp`: registerHost only when ownInstall.
4. Unit tests: a helper running from another folder leaves the real Codex/Claude settings as they are; ownInstall cases.
5. changes/chrome-local-config-repoint.md.

## Decisions

None new: this restores what docs/decisions/20261202-chrome-local-installer.md says (setup puts the program in the
person's folder and registers that one; `local.setupApps` is for the Linux package and Set up again).

## Risks

Dev and e2e setups that run the helper from a temp HOME still match (`baseFor(os.homedir())` follows HOME). A copy run
on purpose from elsewhere (QA) no longer self-registers: QA registers it by hand in throwaway settings.

## Tests

`bun run typecheck`, `bun test tests/unit/chrome-local-*.test.ts`, `bun run check:prepush`.

## Result

`ownInstall` in paths.ts gates host.ts `local.setupApps`, main.ts `mcp` (registerHost, refreshSkills) and install.ts
`uninstall`. Tests in tests/unit/chrome-local-host.test.ts reproduce the QA case (a copy's `local.setupApps` ran
`codex mcp remove/add` with the copy's path; now nothing) and the copy's uninstall. typecheck, chrome-local unit tests
and check:prepush (Bun 1.3.12) pass.
