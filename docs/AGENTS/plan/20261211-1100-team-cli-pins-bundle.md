# Team CLI tools: the catalog's pins and lockfiles travel inside the server bundle (live outage fix)

- Date (UTC): 2026-12-11 11:00
- Branch: `fix/team-cli-pins-bundle`
- Status: done
- Where: server/src/devenv/team-cli/ (catalog.ts, install.ts), scripts/team-cli/catalog-bump.ts, tests. Why: the server
  bundle has no source tree, so a file read next to the source at run time does not exist on a server.
- Version impact: patch: a fix of a feature of this cycle; no API change.

## Goal

On every dev server (QA, 0.48.1-dev.20261211104644) `GET /api/admin/team-cli-tools` answered 500 with
`ENOENT .../server/src/pins.json`: catalog.ts read `pins.json` beside its source (`import.meta.dir`), which the bundle
does not ship. The admin section never showed; pinOf, install, Test and the AI tool failed the same way (install also read
the npm tools' lockfiles from `locks/`).

## Scope

In: catalog.ts imports `pins.json` (JSON) and the npm tools' `package.json` and `package-lock.json` (as text, byte for
byte, so install.ts checks the lockfile's SHA-256 against the pin and writes the files as they are); install.ts writes them
from the bundle; catalog-bump.ts keeps its own source paths (dev time only). A regression test builds catalog.ts with
Bun.build, runs the built file from an empty folder and reads the pins and lockfiles there (fails before this fix with the
same ENOENT), and a guard: no `import.meta.dir|dirname|url` in server/src/devenv/team-cli/.
Out: nothing else; the member list (`GET /api/team-cli-tools`) failed through the same pins() read and is fixed by it;
Settings › Connectors already ignores a failed member list (no crash, the block stays hidden).

## Tests

typecheck, check:prepush, team-cli unit and security tests, the new bundle test, and the real bundle build with a check
that the built server loads the catalog.

## Result

See the PR.
