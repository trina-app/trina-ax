# Files either account makes in a run's folders stay readable by the other

- Date (UTC): 2026-12-06 23:05
- Branch: `fix/run-account-file-access`
- Status: done
- Where: `native/cmd/mycel-ctl` (devenv-acl), `server/src/policy/pinned.ts`, `server/src/devenv/srt/` (runner, system,
  config), `tests/linux/srt-axrun.ts`. Why: final QA on qa.trina.app (build 53365937e8), 2026-12-07 (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch. Two fixes on a Linux server whose runs use the run account: a tool installed with
  `uv tool install` runs in the next command, and a dev server reads the files the AI saves while it runs.

## Goal

On qa (runs as axrun, the server as axserver):
1. `pip install httpie` → `uv tool install httpie`; then `http --version`: PermissionError [Errno 13]. The tool's files
   were axserver's, mode 0670, with **two names** (uv hard-links its cache into the tool's folder) and no axrun entry:
   the done pass (mycel-ctl devenv-acl done) gives what a run made back to the server and takes the run's entry from a
   file with more than one name, and no later pass grants on such a file (a guard against a hard link to data/app.db).
2. In a shared project chat a dev server (`python3 -m http.server`) got Permission denied for the index.html the AI had
   just saved: 0600, axserver's, the folder's default entry for axrun cut by the mask (m=0). A run's pass opens what
   the server made only when a run starts; a live dev server never gets it. A file renamed in from a work folder has
   no entry at all.

## Scope

In:
- The done pass: a file with more than one name that the run account owns stays the run account's **only in the
  run's own devenv folders** (a home, hp, chat-home, rt, work, a connector's home); the server gets a named entry (rw,
  x when executable) and a mask that lets it through. Under team/ it goes back to the server as before: a name there
  can be moved anywhere later (a private folder, skills/) while the run keeps its other name (security review of
  #1187). A file with more than one name that the server owns still gets nothing (P2, P15).
- The server never brings a file with more than one name into the team folder by a rename from outside it: the pinned
  rename refuses it (EXDEV) and looks again after the rename (a second name made in between: back, refused). The placing
  code already refused such a file before it renamed or copied.
- `fs.protected_hardlinks` off: a warning in the server log (once) and from install-srt.sh.
- Runs and connectors set `UV_LINK_MODE=copy`: uv never links a cache entry an earlier run made and gave back.
- The access pass: every name the server makes, moves in or chmods in a team folder (`pinned.ts onTeamChange`) that a
  live run sees (inside its allowRead/allowWrite, not inside its denyRead) is opened to the run account within 200 ms:
  `SrtSystem.refreshAccess` starts a run of /bin/true whose settings name only those paths (read-only), so root's pass
  before it applies the same policy as at a run's start, and its done pass closes nothing a live run has. mycel-ctl's
  pass takes a settings path that names one file. At most one pass at a time (what comes meanwhile goes into the next);
  more than 64 paths at once: none now, the next run's start opens them (never their folders instead); never the team
  folder, an area, or a person's, project's or group's folder itself (their own entries are a run's start and end).
- Tests: srt-axrun P21 (a team file linked into the home, moved into a private folder and into skills/: the home name
  reaches nothing), P19 (a file with two names in a home: the next run reads it) and P20 (the server's 0600 file, 0700
  folder and renamed-in file in a live run's project: closed, then open after the access pass; the live run keeps its
  folders; data/ stays closed); P15 updated. Unit: the notifier, the view filter, the batch, the runner's call.
Out: the server's own writes into devenv/ (homes are made before a run).

## Decisions

none (the run account and its ACL design stay: docs/decisions/20261202-devenv-run-account.md)

## Risks

An access pass is a unit start per burst of writes (batched, 200 ms, at most 64 paths). A file with two names stays the
run account's: still inside folders the run account may write, as before.

## Tests

srt-axrun in Docker (108 probes); against dev's mycel-ctl P19 and P20 fail as on qa. Unit tests of the touched
areas, Go tests, `bun run check:prepush`.

## Result

See the PR.
