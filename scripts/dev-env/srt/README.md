# Dev environment on srt: install

The srt runner of the dev environment (design: `docs/research/srt-dev-env.md`). The AI's `box_shell` commands run on
the team server as the server account, inside srt, in a unit of its own: an instance `trina-dev@<runId>.service` of a
root-installed template (docs/DECISIONS.md "Dev environment on srt: runs as template units"). srt is the only runner.
`install-srt.sh` writes the drop-in file `dev-env.conf` of the server unit. The server does not read
`MYCEL_DEV_ENV_RUNNER=srt` any more, but the file keeps the line: `uninstall-srt.sh` and `mycel-ctl update` know the file
of srt by it.

## Files

| File | Goes to | What |
|---|---|---|
| `install-srt.sh` | (run as root) | packages, node, srt, the files below, a run check, then the server drop-in |
| `uninstall-srt.sh` | (run as root) | removes all of it; `--purge` also deletes `<base>/devenv` |
| `package.json`, `package-lock.json` | `/opt/trina/srt/<version>/` | the pinned srt and its dependencies, with integrity hashes |
| `node-libs.package.json`, `node-libs.package-lock.json` | `/opt/trina/node-libs/<sha12>/` (link `current`) | Node libraries a run has without npm install (pptxgenjs, docx), on `NODE_PATH` (docs/decisions/20261121-box-python-libs.md) |
| `run-wrap` | `/opt/trina/devenv/run-wrap` | the run's arguments file (`--unit`), rlimits, `oom_score_adj`, the exit file |
| `stdio-bridge.mjs` | `/opt/trina/devenv/stdio-bridge.mjs` | the first program of a connector run (a program connected as an MCP server, `server/src/devenv/srt/stdio.ts`): listens on 127.0.0.1 in the run's network, takes one connection after a 32-byte token, starts the program with pipes |
| (root's `mycel-sandbox`) | `/opt/trina/devenv/mycel-sandbox` | the helper that a run unit runs (a preview's port-forward and port-bridge, a connector's forwarder): the run template hides `<base>/root`, so install-srt.sh keeps this copy; `mycel-ctl update` runs install-srt.sh again when the helper changes |
| `put-unit-helper.sh` | (run by install-srt.sh) | copies root's `mycel-sandbox` to `/opt/trina/devenv/mycel-sandbox`: placed on a fresh install, replaced by rename when an update brings a new one |
| `srt-full.mjs` | `/opt/trina/srt/<version>/full.mjs` | srt's CLI for a person's Full internet: allows host names only, never an IP address or a local name |
| `devenv-run.service.in` | `/etc/systemd/system/trina-dev@.service` | the run template: the server account, the devenv slice, the server unit's sandbox lines but only `team/` and `devenv/` writable and the server's and the engine's folders (`data/`, `config/`, `secrets/`, `agent/`, ...) and `/etc/default/<ID>` not there at all (docs/decisions/20261202-box-shell-dedicated-user.md), `OOMPolicy=kill`, an 8 h 10 min ceiling |
| `devenv.rules.in` | `/etc/polkit-1/rules.d/60-<ID>-devenv.rules` | the server account may start, stop, reset-failed and set-property `trina-dev@<16>.service` only |
| `devenv.slice.in` | `/etc/systemd/system/<ID>-devenv.slice` | the ceiling of all runs, from `<base>/root/dev-env.json` |

## Install

On a Debian 13 or Ubuntu 24.04 Trina server, as root:

```
scripts/dev-env/srt/install-srt.sh --id mycel
```

On a hosted team VM the plan file `<base>/root/dev-env.json` must be there (root-owned, format 1). Self-hosted servers
without the file get half of the memory and of the CPUs for all runs together. The first run restarts the team server.

Ubuntu 24.04 needs no AppArmor profile of its own: srt runs `/usr/bin/bwrap`, which the installer's `<ID>-bwrap`
profile covers, and srt's `apply-seccomp` inherits that profile. Where the kernel restricts user namespaces, the script
checks bwrap as the server account and runs one command in srt with `no_new_privs` (as the server unit runs). Runs are
template units and not transient scopes because systemd 255 sends polkit no unit name for `StartTransientUnit`.

The template names one install's account, base folder and slice: one dev environment per machine.

Then, in the app, an owner or admin turns on the dev environment for the team in Team settings › Dev environment and
accepts the warning (version 2).

## Check

- `systemctl show -p Environment <ID>-server.service` names `MYCEL_DEV_ENV_RUNNER=srt`.
- Team settings › Dev environment shows no "cannot run" note. If it does, `GET /api/admin/dev-env` says why in
  `availability.detail` (a missing file, polkit).
- `systemctl list-units 'trina-dev@*'` lists the runs while they run.

## A new srt version

1. Change the version in `package.json`, run `npm install --package-lock-only --ignore-scripts` in this folder.
2. Change the `srt` artifact in `scripts/system/packages.json` (version, url, sha256 and size of the npm tarball; the
   lockfile's `resolved`) and `SRT_VERSION` in `server/src/devenv/srt/config.ts`. `install-srt.sh` reads the version
   from the list; `tests/unit/system-packages.test.ts` compares the list, the server, `package.json` and the lockfile.
   Node is pinned in the same list (`node`: version, and url, sha256 and size per platform from `SHASUMS256.txt`).
3. Read srt's release notes: it is a "beta research preview".
4. Run `bun tests/linux/srt-run.ts` (the Docker attack suite).

A new version goes into a new folder. Running runs keep the old one; the install removes an old folder only when no
process uses it.
