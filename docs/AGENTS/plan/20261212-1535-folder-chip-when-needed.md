# The chat header's folder chip shows only when it matters

- Date (UTC): 2026-12-12 15:35
- Branch: `fix/folder-chip-when-needed`
- Status: done
- Where: `web/` (the chip), `desktop/` (what the chip is told), `shared/` (the bridge type). Why: the chip is drawn by the
  team page and fed by the desktop app (see docs/REPOSITORY-RULES.md)
- Version impact: patch, the header shows one control less often; an optional bridge field, no bridge version change

## Goal

Non-developer members saw an always-on "📁 Trina" chip (or a bare folder icon) in every chat header and did not know
what it was. The chip should appear only when something about the folder concerns the person right now.

## Scope

In: the chip shows only while a program the AI started runs, while something needs the person (the dot: the folder is
gone, sync stopped, a first-link question waits, a run waits for input), or in a GitHub-mode chat. Otherwise it is
hidden, also with no folder linked. The desktop app tells the page whether the chat is in GitHub mode (`github?: boolean`
on `DesktopFolderChip`; absent from an older app = not GitHub). The no-folder "Link a folder on this computer" string goes.
The chip moves to the start of the header's controls so the other buttons do not jump when it appears.

Out: linking stays on the run card's "Which folder should Trina work in?" question; Change and Unlink while idle stay in
the app menu View › "Folder and Running Programs…". No change to the folder panel itself.

## Steps

1. `shared/src/desktop-bridge.ts` and `desktop/src/common/terminal.ts`: optional `github`.
2. `desktop/src/main/terminal.ts` `chip()`: `github: true` when the chat's folder is a GitHub-mode folder here.
3. `web/src/components/chat/FolderChip.tsx`: hidden unless running, dot or github; drop the link-only state and its
   string in six languages; `web/src/pages/Chat.tsx`: the chip first among the header's controls.
4. Tests, the decision file, a changes note.

## Decisions

`docs/decisions/20261212-folder-chip-when-needed.md`, narrowing the chip of
`docs/decisions/20261209-folder-chip-icon.md`.

## Risks

An older desktop app sends no `github`: a GitHub-mode chat's chip then shows only while running or with a dot, which is
the safe side. Six app languages lose one string. No migration, no server change.

## Tests

`bun run typecheck`, `bun run check:prepush`, `web/test/unit/folder-chip-open.test.tsx` (hidden, running, dot, github),
`tests/unit/e-folder-sync-github-bar.test.ts`, the desktop e2e for the chip's bridge data.

## Result

Built as planned: the chip shows only while a program runs, with the dot, or in a GitHub-mode chat; the no-folder
state and `chat.folder.link` are gone in six languages; the chip is the first of the header's controls. The desktop app
sets `github: true` only when it is true, so every other chat's chip data is unchanged. Two limits, written in the
decision: GitHub mode is known on a computer only after one sync there, and an open folder panel stays open when the
chip goes (Close and Esc still work). Differs from the plan: the desktop e2e specs check the chip's bridge data, not the
DOM, because their team page is the fake server's. PR: https://github.com/trina-app/trina-ax/pull/1435
