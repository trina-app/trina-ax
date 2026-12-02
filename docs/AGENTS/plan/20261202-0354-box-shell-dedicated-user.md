# box_shell under an account of its own, away from the database, secrets and the engine's login

- Date (UTC): 2026-12-02 03:54
- Branch: `fix/box-shell-dedicated-user`
- Status: done
- Where: `scripts/dev-env/srt/` (the Linux run template), `tests/`, `docs/`. Why: the dev environment's runner and its
  install files are Team AX core (docs/REPOSITORY-RULES.md: Linux execution base).
- Version impact: patch. The Linux run template is a root file, so the release is a root update; nothing people see
  changes.

## Goal

The AI's `box_shell` (skills, code, document builds) should run under an OS account that has no access to the
database, the config secrets or the engine's login, the way the engine already runs as its own account (`axagent`,
`_axagent`). What people see and how the flow works does not change; the same skills and commands keep working and team
files stay reachable.

## What is there today (found while planning)

| Install type | Who runs a box_shell command | What keeps app.db, secrets and the engine login away |
|---|---|---|
| Mac team server (`install-macos.sh`) | a dev slot account `_axdev1..N`, one per run, through sudo (since 2026-11-12) | the account (no rights on `data/`, `secrets/`, `config/`, `agent/`) and srt (Seatbelt) |
| Hosted Linux and `install-linux.sh` | the **server account**, in a unit `trina-dev@<run>.service` | srt (bwrap) settings only; the unit's systemd sandbox even lists `data/`, `config/`, `secrets/` as writable |
| Docker | the **server account**, srt in a process group (no systemd) | srt settings only |
| Office Mac | the signed-in person (no sudo, so no other account can exist) | srt (Seatbelt): the home folder and the base folder are hidden |
| Development (`bun run dev`) | the developer | srt settings |

## Why Linux and Docker do not switch accounts in this change

Tried on paper against the code, not safe to ship now:

1. **Team files.** The server writes team files and dev-environment folders owner-only (about 100 places: `chmod 0600`,
   `mkdir 0700` in `team-files/`, `files/`, `devenv/`). Another account reaches them only through POSIX ACLs, and on
   Linux the ACL mask follows the group bits of the mode: every server write with 0600/0700 cuts the run account off
   again, and every 0600 file a run makes (Python's `mkstemp`, `tar`, `cp -p`) cuts the server off. macOS ACL entries
   are not masked, which is why the Mac team server works. Fix needs either idmapped bind mounts of `team/` and
   `devenv/` into the run unit (root `ExecStartPre=+`, util-linux 2.39+, a filesystem with idmap support) or a new mode
   policy for every team file.
2. **Preview and the chat's dev server.** `mycel-sandbox port-forward` / `port-bridge` enter the run's network namespace
   with the rights the server account has in the run's user namespace, which only its owner uid has. A run of another
   account would break the preview and the link from a later command to the chat's dev server. Fix needs the forwarder
   to run as the run account (a second template unit).
3. **Docker** has no root helper: the server would need a setuid program or a root daemon to switch accounts.
4. No systemd host here to prove it; a broken run template stops every hosted team's commands.

So, as the brief says for an install type that cannot get it safely now, those keep their account, and this change
does what is safe now and writes the rest down.

## Scope

In:
- Linux run template (`devenv-run.service.in`): the unit no longer gets the server unit's writable folders. It writes
  only `team/` and `devenv/`, and `data/`, `config/`, `secrets/`, `setup/`, `status/`, `root/`, `run/`,
  `run-launcher/`, `agent/` and `/etc/default/<ID>` are inaccessible in it (`InaccessiblePaths=`). A second wall under
  srt's settings: a settings bug or an srt bug no longer reaches the database, the secrets or the engine's login.
- Tests that lock "a box_shell command cannot read app.db, the config secrets or the engine's login" for every install
  type, at the layer that holds it there: the srt settings of every run profile (Linux and macOS, project, chat work
  folder, shared chat, admin with the whole team, office Mac documents), the run template, the Mac slot accounts and the
  sudoers rule. The Docker attack suite's A1 also tries the engine's Claude login.
- Decision file with the per-install table and the follow-up design.

Out:
- The Linux and Docker account switch (above). Office Mac and development stay as they are (no sudo / a developer's
  own machine).

## Steps

1. This plan.
2. Template hardening and its unit test (the template keeps the server unit's other sandbox lines).
3. `tests/security/box-shell-isolation.test.ts`; A1 in `tests/linux/srt-attack.ts`.
4. Decision `docs/decisions/20261202-box-shell-dedicated-user.md`; `scripts/dev-env/srt/README.md` row.
5. `bun run typecheck`, `bun run check:prepush`, dev-env unit tests, `tests/security`.

## Decisions

`docs/decisions/20261202-box-shell-dedicated-user.md`. Builds on docs/DECISIONS.md "Dev environment on a Mac team
server" and "Dev environment on srt: runs as template units".

## Risks

- `InaccessiblePaths=` in the run unit: bwrap (srt) binds only `team/`, `devenv/` paths, `/opt/trina` and system
  folders, none of them under the closed paths. Not proven on a systemd host here: check one command, one job and one
  preview on qa.trina.app after the merge.
- No migration, no UI, no i18n.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/dev-env-srt.test.ts tests/unit/dev-env-srt-mac.test.ts
tests/unit/dev-env-office.test.ts`, `bun test tests/security`.

## Result

- Linux run template: only `team/` and `devenv/` writable; the server's and the engine's folders and `/etc/default/<ID>`
  inaccessible in a run unit. The server unit's other sandbox lines stay the same (unit test).
- `tests/security/box-shell-isolation.test.ts` (9 tests) for every install type; A1 of the Docker attack suite also
  tries the engine's Claude login.
- As planned, no account switch on Linux or Docker (reasons and the follow-up design in the decision file). The Mac team
  server already runs each command as a dev slot account; office Mac and development stay as they are.
- The Docker attack suite could not run on the Mac used for this change (Docker Desktop's kernel refuses bwrap's
  loopback setup at the preflight); CI runs it on Linux. Check one command, one job and one preview on the QA server
  after the merge.
