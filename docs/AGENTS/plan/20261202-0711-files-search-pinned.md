# Team files: ripgrep searches from the folder that was checked (Linux), and the last name-only walks pinned

- Date (UTC): 2026-12-02 07:11
- Branch: `fix/files-search-pinned` (follow-up of `fix/files-toctou-open-checked`, PR #947)
- Status: in progress
- Where: Trina-ax `server/src/files/search.ts` (runRg), `server/src/policy/pinned.ts`, and the name-only walks in
  `skills/folder-actions.ts`, `chat/skills.ts`, `team-files/move-suggest.ts`, `skills/examples.ts`.
- Version impact: patch. A security fix; search results and errors stay the same for allowed and denied paths.

## Goal

PR #947 made every open, list, write, move and delete of a team path start from the team root without following a
link. ripgrep (content search, glob, the file screen's name search, the office text listing) still opens the folders it
was given **by name** from the team root: a folder on the way swapped for a link to another group's folder sends it
there, and its lines come back under the person's own names (visiblePath checks the name afterwards, by then a folder
again).

## Scope

In:
- Linux: `runRg` with the team root as its folder runs ripgrep once per root, its working folder the root opened
  without a link (`/proc/<pid>/fd/<dir>`), searching `.` (no `-L`: ripgrep never follows a link inside). A root that is
  a file is given as `/proc/<pid>/fd/<file>` of the file opened without a link. Paths in ripgrep's output are put back
  as team paths; the exclusion globs (anchored at the team root) are rewritten for each root. A root that is a link now
  gives nothing.
- macOS: as now (the names ripgrep reports are checked with visiblePath before and the results after).
- Name-only walks that still list or stat by name: `skills/folder-actions.ts` (the card's folder walk, skillsChild),
  `chat/skills.ts` (skills walk), `team-files/move-suggest.ts` (firstEntries), `skills/examples.ts` (count walk).

Out: inside one root, ripgrep itself still opens names below its working folder by path (it has no openat walk); a
swap of a folder inside the searched root during the search is the remaining window, as on macOS.

## Steps

1. `pinned.ts`: `openDirPinned(abs)` (the folder held open, no link on the way).
2. `search.ts runRg`: the per-root run on Linux; record and glob rewriting; one time budget for all roots.
3. The four name-only sites through pinned.ts.
4. Tests: a race test of the content search (Linux: no finance line ever; macOS: as before), unit tests of the per-root
   run (same results as one run), and the existing search tests.

## Decisions

none

## Risks

- Same output as one ripgrep run: order with `--sort path` stays fixed (roots in order); counts and limits are shared.
- A root opened as `/proc/<pid>/fd/<n>` needs the same user (it is: ripgrep is the server's child).

## Tests

`bun run typecheck`, `bun run check:prepush`, search/glob/grep/find tests, `tests/security`, on Linux (Docker, Bun
1.3.12) and macOS.

## Result

(filled in at the end)
