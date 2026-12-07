# A live run sees the files the server saves after it started

- Date (UTC): 2026-12-07 00:36
- Branch: `fix/live-run-sees-saved-files`
- Status: done
- Where: `server/src/policy/pinned.ts` (placeIn), `server/src/devenv/srt/runner.ts`, `tests/linux/srt-axrun.ts`. Why: QA on
  qa.trina.app (build accd079803), 2026-12-07 (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A fix: a dev server in a shared project chat serves what Trina saved after it started.

## Goal

In the shared project chat "MAN-rerun Quotes" Trina changed index.html from hello-v1 to hello-v2 while
`python3 -m http.server` ran; on disk it was v2, the run kept serving v1. Not a deliberate snapshot: a shared chat's
run gets a folder that holds a folder some of its people may not open (a project's skills/ is one: denyRead in a shared
chat) entry by entry (srt/mounts.ts hideDeniedNames, TC-4929: no hidden folder's name shows), and srt binds each entry
by its own path onto a place in the sandbox's tmpfs. A bind holds the inode it was made on; the server saves by writing
a temp file and renaming it over the name (a new inode), so the run kept the old one. Claude Code's floor: a dev server
always serves the current files.

## Scope

In: the runner registers, for each live run, the files among its pins (entryPins: the path and `dev:ino` of each entry given
one by one) and drops them when the run ends; `placeIn` writes the new bytes into the inode of such a file (opened without a
link, checked to be the same inode with one name, in the folder that was authorized; truncated, written, flushed; the
temp file removed) instead of renaming over it, only at the path the run bound AND with the inode it bound (an inode
moved into a member's own folder, or to the trash and back to another place, is replaced by a rename there: security
review of #1191); a write that fails after the truncate falls back to the atomic rename, so the new bytes are never
lost. Every other save stays a rename. Security as before: the run's entries
stay read-only and pinned (entryGuard checks dev:ino, unchanged by an in-place write), no hidden name shows.
Out: a new file saved at the top of such a folder after the run started is not in that run (its folder is only a place
there); the next command or a restarted dev server has it. srt's own read-only binds of shell and editor files
(.bashrc, .mcp.json: placeholders) are not written by the AI as a rule.

## Decisions

none

## Risks

A reader in the run can see a short file while an in-place write runs (as with an editor's save). The version before it
is kept by the caller as for every save.

## Tests

tests/linux/srt-axrun.ts P22 (bwrap binds the file as srt does: a rename-save shows v1, the in-place save v3);
tests/unit/devenv-bound-files.test.ts; `bun run check:prepush`.

## Result

See the PR.
