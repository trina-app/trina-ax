# box_shell is kept away from the database, the secrets and the engine's login on every install type; the account switch waits on Linux and Docker

- Date: 2026-12-02
- Status: accepted
- Supersedes: none
- Branch: fix/box-shell-dedicated-user (security fix asked by the owner)
- Builds on: [Dev environment on a Mac team server](../DECISIONS.md#dev-environment-on-a-mac-team-server-featdevenv-srt-macos-2026-11-12-owner),
  [Dev environment on srt: runs as template units](../DECISIONS.md#dev-environment-on-srt-runs-as-template-units-featsrt-ubuntu-route-a-2026-11-13-owner)

- **Ask:** `box_shell` (the tool that runs skills, code and document builds for the AI) should run under a dedicated
  OS account with no access to the database or the secrets, the way the engine runs as its own account (`axagent` on
  Linux and Docker, `_axagent` on a Mac team server). Nothing people see may change: the same skills and commands, the
  same team files. An install type that cannot get it safely now keeps what it has.
- **Where each install type stands (2026-12-02):**

  | Install type | A box_shell command runs as | What keeps `app.db`, the secrets and the engine's login away |
  |---|---|---|
  | Mac team server (`install-macos.sh`) | a dev slot account `_axdev1..N`, one per run, through sudo | the account (no rights on the base folder's `data/`, `config/`, `secrets/`, `agent/`) and srt (Seatbelt) |
  | Hosted Linux, `install-linux.sh` | the server account, in `trina-dev@<run>.service` | srt (bwrap) settings, and **now** the run unit: only `team/` and `devenv/` writable; `data/`, `config/`, `secrets/`, `setup/`, `status/`, `root/`, `run/`, `run-launcher/`, `agent/` and `/etc/default/<ID>` are not in the unit's file system at all (`InaccessiblePaths=`). The engine's folder is 0700 of the engine account, so its login is closed to the server account too |
  | Docker | the server account, srt in a process group | srt settings; the engine's folder is the engine account's |
  | Office Mac | the signed-in person | srt (Seatbelt): the home folder (Claude Code and Codex logins, the keychain) and the base folder are hidden. No sudo, so no second account can exist |
  | Development (`bun run dev`) | the developer | srt settings |

- **Rule (this change):** the Linux run template no longer copies the server unit's writable folders. A run unit writes
  only `team/` and `devenv/`, and the server's and the engine's folders and the server's environment file are made
  inaccessible in it. srt's settings already hide them; this is the second wall for an srt settings bug or an srt bug,
  in the same unit sandbox the server itself runs in. The server unit's other sandbox lines stay the same values
  (`tests/unit/dev-env-srt.test.ts`).
- **Why the account switch is not done on Linux and Docker now:**
  1. **Team files.** The server writes team files and the dev environment's folders owner-only (0600 files, 0700
     folders, about a hundred places in `team-files/`, `files/`, `devenv/`). A second account reaches them only through
     POSIX ACLs, and on Linux the ACL mask follows the mode's group bits: each such write cuts the run account off
     again, and each 0600 file a run makes (`mkstemp`, `tar`, `cp -p`) cuts the server off. macOS ACL entries are not
     masked, which is why the Mac team server works.
  2. **Preview and the chat's dev server.** `mycel-sandbox port-forward` and `port-bridge` enter a run's network
     namespace with the rights the server account has in the run's user namespace, which only the namespace's owner
     uid has. A run of another account would lose its preview and the link from a later command to the chat's dev
     server.
  3. **Docker** has no root helper in the server's reach; switching accounts would need a setuid program or a root
     daemon.
  4. A broken run template stops every hosted team's commands, and there was no systemd host to prove a switch on.
- **The way to do it later (Linux):** a run account (`axrun`, fixed uid next to 980/981 for the image) in the run
  template; `team/` and `devenv/` given to the unit as idmapped bind mounts that map the server's uid to the run
  account (a root `ExecStartPre=+` helper, util-linux 2.39+, ext4/xfs/btrfs), so files on disk stay the server's and
  no mode changes; the preview forwarder and the port bridge started as a second template unit of the run account; the
  installer probes idmap support and keeps the server account where it is missing. Docker then gets the same through a
  root-run supervisor step. Not scheduled.
- **What is left on Linux until then:** a process that escapes bwrap is the server account in the host's pid namespace.
  It cannot open the closed paths in its own unit, but as the same uid it could reach the server process
  (`/proc/<pid>/root`, its environment). The account switch is what closes that.
- **Tests:** `tests/security/box-shell-isolation.test.ts` (every run profile on Linux and macOS, the office Mac,
  folders outside the base folder: the database, its journal, the config file, the secrets, the engine's Claude and
  Codex logins, the sockets and other runs' arguments are hidden and never writable, and `settingsProblems` refuses a
  settings file that shows one; the run template's account, writable folders and closed folders; the Mac slot accounts
  and the sudoers rule; the engine's folder 0700 of the engine account), `tests/unit/dev-env-srt.test.ts` (the template
  against the server unit), attack A1 in `tests/linux/srt-attack.ts` (also the engine's Claude login).
- **Version impact:** patch. The run template is a root file (a root update re-runs `install-srt.sh`); nothing people
  see changes.
