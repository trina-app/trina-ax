# Team files: ripgrep searches from the folder that was checked (Linux), and the last name-only walks pinned

- Date (UTC): 2026-12-02 07:11
- Branch: `fix/files-search-pinned` (follow-up of `fix/files-toctou-open-checked`, PR #947)
- Status: done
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

- The gap was real: `tests/security/files-search-race.test.ts` on Linux (Docker, Bun 1.3.12) at the #947 head
  2efb03e9b0: 25 of 838 searches returned the finance canary line under alice's own path. With this change: 0 of 304.
- `runRg` in the team root on Linux: one ripgrep per root, from `/proc/<pid>/fd/<dir>` (a file root as
  `/proc/<pid>/fd/<file>`), paths and exclusion globs rebased; `tests/unit/search-pinned-roots.test.ts` checks the
  answers equal one run (paths, exclusions, file roots, counts, --json, exit codes).
- Name-only walks pinned: skills/folder-actions.ts, chat/skills.ts, team-files/move-suggest.ts (first entries read as a
  stream, `readdirTypesPinned(abs, max)`), skills/examples.ts.
- Search tests: macOS 855 tests, 0 fail; Linux 296 tests, the same 26 environment failures as the base (no zip,
  bwrap, slow card waits in Docker), none new.
- Left: inside one root ripgrep opens names below its folder by path (both platforms); macOS keeps the name checks.
- Review round 1: the per-root run parses ripgrep's options with their values (a pattern after `-e` that reads `-g`,
  `--glob`, `--` or `-e` stays a pattern) up to the real separator, and an option it does not know is refused (exit
  code 2), never guessed. A root that cannot be opened for any reason but "not there" (a link now, no access) is said
  in `err` with exit code 2. Roots still run one after another: in parallel their records would interleave (the
  `--sort path` order and the result caps depend on it); ~5 ms per root.
