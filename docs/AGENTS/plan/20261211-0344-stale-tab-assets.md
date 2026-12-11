# A tab from the last build still loads its lazy parts after a server update

- Date (UTC): 2026-12-11 03:44
- Branch: `fix/stale-tab-assets`
- Status: done
- Where: server/src/routes (component D, web serving). Why: the web app's hashed files are served by the server (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a bug fix with no API, data or setting change

## Goal

potenlab.trina.app follows dev: on 2026-12-11 it installed four dev builds between 10:03 and 11:06 KST (01:03, 01:20,
01:33, 02:06 UTC). Every build gives every lazy chunk a new hashed name and the server serves only the current build's
`/assets/`, so a tab opened before the update gets 404 for the file panel and viewer chunks (checked: the previous
build's `PdfView-*.js` and `FilePanel-*.js` answer 404 on potenlab, the current ones 200). The first file a person
opens then makes the whole page reload (lib/chunk-reload.ts) and the file does not open; a second miss within five
minutes shows "이 부분을 불러오지 못했어요" instead. A teammate reported it as "the screen flickers a lot when a file
opens, files open slowly or not at all". The server itself had room (CPU 3-10 % average, burst credits 100 %, 2.6 GB
of 3.8 GB available, no OOM since 11-16).

After this change a tab of the previous build keeps opening files: the server answers a missing `/assets/<name>` from
the other version folders it still keeps (app/versions/<v>/web/assets; prune keeps the previous version), and the tab
moves to the new build by itself when nothing is busy (components/Layout.tsx UpdateWatcher), as before.

## Scope

In: `serveWeb` looks up a missing hashed `/assets/` file in older builds' web folders, given by the route module from
the version folders next to the current one; same headers (immutable), same safe-path check.
Out: keeping builds longer than prune does; `/vendor/` (artifact frames, entry names revalidate); when the dev server
installs builds (an ops choice, reported separately).

## Steps

1. `WebOptions.older`: other web roots to look in for a missing `/assets/` file.
2. routes/web.ts: the other `versions/<v>/web` folders next to the real path of the web folder, newest first.
3. Unit tests in tests/unit for the fallback (found, not found, path escape, not for index.html or other paths).

## Decisions

none

## Risks

An older build's file is served only under its own hashed name, which no newer build reuses for other content. The
safe-path check applies to every root. No migration.

## Tests

`bun run typecheck`, the web-serving unit tests, `bun run check:prepush`.

## Result

Built as planned: `olderWebRoots` + `olderAsset` in server/src/routes/web-static.ts, wired in routes/web.ts; tests in
tests/unit/d-web-older-assets.test.ts. Covers tabs one or more builds behind as long as prune still keeps that build
(the previous one always; others for an hour). PR: see the branch's pull request into dev.
