# Playwright and Chrome DevTools as apps on the computer, on Windows too

- Date (UTC): 2026-12-03
- Branch: `feat/npx-presets-windows`
- Status: done
- Where: shared/, web/. Why: a Mac or Linux person can connect Playwright and Chrome DevTools from Settings ›
  Connectors; a Windows person did not see them ("Not on Windows yet") (parity plan
  [20261203-0700-windows-parity](20261203-0700-windows-parity.md), G5).
- Version impact: minor (two listed apps appear on Windows).

## Goal

The two npx presets show and run on Windows the same as on a Mac.

## Scope

In: drop `notOn: ['win32']` from both presets; card words without "Not on Windows yet" and without Homebrew (nodejs.org
on every system) in six languages; docs/CONNECTIONS.md. The reason they were held back (npx is `npx.cmd`, which does
not start with `shell: false`) was fixed for every npm program by `readNpmShim` (desktop/src/common/programs.ts): the
shim is read and node.exe starts with npx's script, never through cmd.exe.
Out: nothing else in the launch path changes.

## Decisions

[20261203-npx-presets-windows](../../decisions/20261203-npx-presets-windows.md).

## Risks

Low: the same lookup and launch rules every Windows local app already uses; no cmd.exe.

## Tests

`tests/unit/local-app-presets.test.ts`; web typecheck; check:i18n. Windows QA PC (Windows 11, portable Node 22 and the
child's USERPROFILE/LOCALAPPDATA/APPDATA/npm cache in a throwaway temp folder, removed after): the desktop's own
`findProgram` + `launchFor` find `npx.cmd`, start `node.exe` directly (`via: npm`, no cmd.exe), and over MCP stdio
chrome-devtools-mcp 1.13.0 lists 33 tools, Playwright MCP 0.0.86 lists 25 tools and `browser_navigate` opens a page in
the installed Chrome; `taskkill /T` by the child's pid left nothing running.

## Result

As planned.
