# Claude Code and Codex in the Chrome side panel on Windows and Linux, as on a Mac

- Date (UTC): 2026-12-03 07:14
- Branch: `feat/local-engines-winlinux`
- Status: done
- Where: desktop (main/local-engines.ts, common/local-engine.ts, common/local-apps.ts envFor, native/term pairing),
  chrome-extension (panel-local.ts and its words). Why: the parity plan's PR-B (gap G2, `20261203-0700-windows-parity.md`
  on its own branch)
- Version impact: desktop **minor** (a feature on two more systems); Chrome extension **minor** (the panel's screen
  changes off a Mac)

## Goal

A Windows or Linux person picks Claude Code or Codex in Trina's Chrome side panel and gets what a Mac person gets: the
same steps, the same Set up button, the same answers, no terminal for Trina itself. Today the app makes `LocalEngines`
only on a Mac, `look()` says `unsupported` on Windows, and the panel says "Only on a Mac for now".

## Scope

In:
- the app makes `LocalEngines` on darwin, win32 and linux (not store builds);
- Windows lookup through programs.ts (`findProgram`/`windowsCandidates`: drive-letter paths, PATHEXT order, never a
  bare or extensionless file, no `\\` shares, the registry's Path), no POSIX folders on Windows, never a folder inside
  Downloads (any system); the CLIs' own Windows folders: `%USERPROFILE%\.local\bin` (Claude Code native),
  `%LOCALAPPDATA%\Microsoft\WinGet\Links` (WinGet), `%APPDATA%\npm` (npm), `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`
  (Codex's install.ps1), `%USERPROFILE%\.bun\bin`;
- start only an `.exe`, or an npm shim read by `readNpmShim` (node.exe + script, or the .exe beside it; no cmd.exe);
  a `.cmd` that is not npm's is refused with words (status `detail`, an optional field old panels drop); never
  `cmdLaunch`;
- `envFor`: every case-variant of `Path` removed before PATH is set (both reached the child before); engine children
  get `NoDefaultCurrentDirectoryInExePath=1`;
- stop on Windows: not detached, `taskkill /T /F /pid <our child>` from System32 by full path (status checks and setup
  steps too);
- work folders under `%LOCALAPPDATA%\<app data folder>\local-engine` on Windows;
- mycel-term `pair_windows.go`: the pipe opened with `FILE_FLAG_OVERLAPPED`, each read and write its own overlapped
  call, so a cancel is written while a read waits; Close cancels pending I/O first; Go tests (cross-built, run on the
  Windows QA PC); `pair_unix.go` checked (a Unix socket already reads and writes at once: a test with a real socket);
- the panel: no app answering on Windows or Linux shows the Mac's install/open steps without "Mac"; ChromeOS keeps a
  "coming later" line; six languages;
- decision file, changes file, extension version bump.

Out: pictures and files to the local engines; a model picker; WSL CLIs (a `claude` inside WSL is not found: it is a
Linux program); Windows on Arm builds.

## Steps

1. Plan (this file).
2. `common/local-engine.ts`: platform-aware search folders, Downloads filter, `engineDataDir`, the launch for a found
   program (`engineLaunch`).
3. `main/local-engines.ts`: lookup via programs.ts on win32, registry Path, launch prefix, env, kill tree, work folders.
4. `common/local-apps.ts` `envFor` PATH dedupe; its tests green.
5. `main.ts`: make LocalEngines on win32/linux.
6. mycel-term overlapped pipe + tests.
7. Panel words and logic; tests; extension bump.
8. Unit tests, typecheck, check:prepush; real run on the Windows QA PC (portable node, Claude Code exe + npm, Codex
   npm, taskkill tree, pair pipe run + cancel with a cross-built mycel-term).
9. Decision, changes file, PR into dev (not enqueued).

## Decisions

[20261203-local-engines-winlinux](../../decisions/20261203-local-engines-winlinux.md). Changes "Left out: Windows and
Linux" of [20261129-chrome-local-engines](../../decisions/20261129-chrome-local-engines.md).

## Risks

- A planted `claude.cmd`/`claude.bat` or a folder early in PATH: same rules as apps on this computer, plus no
  Downloads, no relative or POSIX folders, no shares; a non-npm batch file is refused.
- Argument injection through cmd.exe (BatBadBut): never cmd.exe; Codex arguments hold `"`.
- Killing the wrong process: taskkill only by our own child's pid, never by name.
- The QA PC is the owner's real PC: throwaway folder under `%LOCALAPPDATA%\Temp\TrinaQA-20261203-engines`, removed.

## Tests

`bun run typecheck`, `tests/unit/e-desktop-local-engine*.test.ts`, `tests/unit/e-desktop-local-apps*.test.ts`,
`tests/unit/chrome-ext-local-engine.test.ts`, `go test ./...` in desktop/native/term (and the Windows test binary on
the QA PC), `bun run check:prepush`.

## Result

Built as planned. Differences: a refused batch file answers `not_installed` with a `detail` line (an optional status
field, so older panels still parse it) instead of a new block value; Claude Code on native Windows needs no Git Bash
(its docs: PowerShell fallback; the panel's runs use no shell tool), so no `needs_git` state was added. Real run on the
Windows QA PC (throwaway folder, removed): Claude Code 2.1.335 (installer exe and npm shim) and Codex 0.173.0 (npm shim
→ node.exe) found and checked, both signed out as expected; a planted non-npm `claude.cmd` refused and not run; run +
cancel over the real pipe with a cross-built mycel-term ended the CLI and its child (taskkill /T); Go pipe tests pass
on Windows. PR: see the branch's pull request into dev.
