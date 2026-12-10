# Settings › AI browser: polish the "Also use in Claude Code, Codex and Claude" row before 0.47.0

- Date (UTC): 2026-12-08 14:10
- Branch: `fix/chrome-local-row-polish`
- Status: done
- Where: web/src/components/settings, web/src/pages, web/src/i18n, desktop/src/main/chrome-local.ts, shared/src/desktop-bridge.ts. Why: fixes from the real-app walk of PR #1266 (docs/REPOSITORY-RULES.md)
- Version impact: patch (fixes and wording of a row that is not released yet; no new feature)

## Goal

The row PR #1266 added works, but the walk found it missing at phone width, mixed wording, a misleading offline line,
no next step after a failure, a jumpy placement, no feedback while turning off, and a line that contradicts the
"no browser found" note. Fix all of them before the 0.47.0 cut.

## Scope

In:
1. Phone width (narrow desktop window): the row shows inside the folded AI browser part of 트리나에게 허용한 것.
2. ko "…에 추가됨" → 해요체 "…에 추가했어요".
3. Record the download failure kind (network or check). A check failure shows its own line, not "once online".
4. One small "Try again" text button on every failed line (failed app, check failed, offline). Turning on after off
   uses a copy of the program the app kept in its own data folder before the uninstall (no 90 MB download again);
   the helper's folder is still removed exactly as before.
5. The row moves below the browser/profile list with a hairline above it; the second line is always there
   ("Off" when off) so the row does not jump.
6. "Turning off…" while the off step runs.
7. English: "Also use in Claude Code, Codex and Claude", lists joined with the locale's "and".
8. No Chrome, Edge or Brave on the computer: the added line says it works once one is installed (agrees with the note).

Out: Windows walk this round; the extension's own popup.

## Steps

1. Desktop: failure kind, kept copy, state fields; unit tests.
2. Web: row placement, lines, retry, phone fold; i18n in all languages; unit tests.
3. Decision file: the retry and the kept copy. changes/ note.
4. Checks and the Mac walk with screenshots.

## Decisions

- Off keeps the "remove exactly what was added" rule for the helper's folder and the AI apps; the app keeps its own
  copy of the program in its data folder so on-after-off needs no download (docs/decisions/20261208-app-sets-up-chrome-local.md).

## Result

All eight items done (item 8, the "no browser" agreement and a next step on every failed line, came from the release
reviewer during the work). Off still runs the helper's own uninstall, which removes its whole folder; the app copies the
program into its data folder first (`chrome-local-kept`), so on again runs that copy and downloads nothing, then removes
the copy. Checked by hand on this Mac with a dev build (`electron dist/main.cjs`), a made-up HOME, fake claude/codex CLIs,
this branch's web UI served for qa.trina.app and qa-member signed in: added, turning off, off, on again (no download,
the kept copy ran), offline, check failed, a failed app with Try again (the installed program ran, no download), no
browser, and 390 px; ko light and dark, en light.
