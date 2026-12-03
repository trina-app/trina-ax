# box_shell runs as its own account (axrun) on Linux, not as the server account

- Date: 2026-12-02
- Status: accepted
- Supersedes: in part [Dev environment on srt: runs as template units](../DECISIONS.md) (the template's `User=`: the
  run account instead of the server account)
- Branch: fix/box-shell-axrun (security plan [20261202-0352-security-hardening.md](../AGENTS/plan/20261202-0352-security-hardening.md)
  item 1, its review findings 1-6 and 12; the owner's decisions of 2026-12-02)

- **Ask:** a `box_shell` run on a Linux server ran as the server account, which owns the database, the secrets and the
  config. srt (bubblewrap) was the only thing between a run and them: an escape from srt was an escape to everything.
  The owner: Linux servers now, Docker later; one shared account, not one per run; nothing changes for the person who
  installs or updates (no question, step or setting); an existing server moves on its next update by itself; a failed
  move leaves the server as it was.
- **Rule:**
  - A run (an instance of `trina-dev@.service`) runs as `axrun`: a system account with no login, a locked password,
    its own group and no other, home `/nonexistent`. `install-srt.sh` makes it (a new install and the update that
    brings this version both run that script; `install-linux.sh` refuses `axrun` as the server or engine account).
  - `axrun` reaches the team folder and the run's own folders through POSIX ACLs that root sets with
    `mycel-ctl devenv-acl` (Go, root): `setup` once over the team folder, `run` before each run (the template's
    `ExecStartPre=+`: the run's folders from the settings and arguments files the server wrote), `done` after it
    (`ExecStopPost=+`: every entry `axrun` made in the folders it could write goes back to the server account, and the
    mask is set so neither side is cut off). The server's code writes files as before.
  - It never reaches `data/`, `secrets/`, `config/`, `setup/`, `agent/` (the Codex login) or `team/.system` (history
    and trash): no ACL there, an explicit entry that refuses it on `team/.system`, and `InaccessiblePaths=` in the
    template as a second layer. That layer is the folder limit of 20261202-box-shell-dedicated-user.md (only `team/`
    and `devenv/` writable; `data/`, `config/`, `secrets/`, `setup/`, `status/`, `root/`, `run/`, `agent/` and the
    server's environment file not there) with `team/.system` added; both stay. It cannot change `team/` itself or the
    area folders `users/`, `projects/`, `groups/` (read and search only), so it cannot rename `.system` or make its own.
    Skills (`team/skills`, and `skills/` in a person's, group's or project's folder, any letter case) are read-only to
    it: a run that escapes srt cannot plant a skill that every member's AI follows.
  - `skills/` is also a name in its person's, group's or project's folder, and a rename there would swap it (review of
    #951, HIGH 2: `mv groups/g/skills x; mkdir -p groups/g/skills/evil`). So that folder's own entry is r-x to `axrun`
    as well (what is made in it inherits rwx, and everything below it stays the run's to write): only a run whose srt
    settings write that very folder (its project folder, the person's own folder) gets write on it, from its run pass
    to its done pass, and keeps it while another live run that writes it is still going. Every such folder is sticky and the server's, with a `skills/` of the
    server's (root makes it when it is missing): in a sticky folder only an entry's owner renames or removes it, in
    every mount namespace, so `skills/` stays in place whatever the run does (reviews of 7fada7cd HIGH A and bee24b28
    HIGH 1; a bind-mount hold was tried first and did not reach a mount namespace a run made before it). The run is
    lent every other name at the top of the folder for the run (they go back to the server at the done pass), so git
    and npm rename and remove there as before. A `skills/` the run account made (after someone removed the server's
    on the Files screen) is never adopted: a pass moves it aside as `skills.from-run-<time>` with what is in it, and the
    next run gets a fresh one (review of 516ec172 MEDIUM). A `skills/` of any other account (a restored or moved volume)
    is never moved: its folder only gets no write on itself. The done pass returns the lent names at the top before its
    walk and again once the folder is r-x. A folder that cannot be made so gets no write on itself.
  - A folder keeps its ACL when it is moved or renamed (an admin moves `shared/x` to `projects/x`, a member renames
    `drafts` to `skills`). So every run and done pass sets each person's, project's and group's folder back to r-x on
    itself (unless a live run writes it by name) and every `skills/` there and `team/skills` to r-x all the way down
    (review of 2ebf3988, HIGH-1), and what `axrun` owns there goes to the server account (an owner changes its own
    ACL; review of de22665f HIGH-1). Between such a move and the next pass, a run that is live and has escaped srt
    could still write there. Each pass's time limit counts
    from when it has the lock, and the done pass closes the folders' own entries before it gives back what the run
    made. A pass reads every ACL in the folders a run reads and writes, so a run's start takes longer in a large team
    folder; a pass cut by its limit leaves what it did not reach closed or as it was.
  - A file with more than one name never gains a right from root's passes, but loses any entry of `axrun` and, in a
    done pass, `axrun`'s ownership (review of 2ebf3988, MEDIUM-2): a hard link to `data/` planted before the switch
    with an ACL entry of its own is closed too.
  - A person's own folders in `devenv/` (home with its logins, `hp`, `chat-home`, `work`, its `rt/` folder) open to
    `axrun` for that person's run and lose every entry of `axrun`, all the way down, at its done pass, unless another
    live run uses them: a run that overlapped and still holds a folder open inside cannot change anything there either
    (review of 7fada7cd, LOW G).
  - The done pass closes from root's own record (`<base>/root/devenv-runs/<runId>.json`, written by the run pass with
    the run's cgroup), not from the server's settings file, which the server removes as soon as the exit file is there
    (a run that escaped srt can write it early). A record whose cgroup is gone (a unit that ended without its done
    pass) is closed by the next pass; a settings file without a record counts for at most 9 hours. The switch needs
    the unified cgroup hierarchy (cgroup v2) at `/sys/fs/cgroup`, as Debian 13 and Ubuntu 24.04 have. One pass at a time (`flock` on `<base>/root/devenv-acl.lock`). Review of
    7fada7cd, MEDIUM C.
  - The server never acts through a link in a folder `axrun` writes: a run's output, exit and log files are opened as
    regular files with one name, without following a link and without waiting on a fifo (a job's log is cut through
    that one descriptor: HIGH B, MEDIUM D), and a run's home, temp and helper folders are removed name by name through
    folders held open (`server/src/devenv/srt/held.ts`).
  - On an update, runs that are `axrun` already stay `axrun` when the trial or the walk reports a problem (a live run
    can spoil the trial's files): a warning, never a switch back to the server account (MEDIUM E).
  - Root's walk never follows a link (review finding 1, critical): every name is opened from a held folder with
    `O_NOFOLLOW`, an ACL is set through the descriptor or `/proc/self/fd/N` of an `O_PATH` descriptor, a file with more
    than one name is never changed, and no shell `setfacl -R` or `chown -R` runs anywhere. The first switch stops the
    runs of the server account before the walk.
  - The engine firewall sends `axrun`'s packets through `server_out` like the server's (finding 3): it reads the
    template's `# run-uid=` line, so `firewall.conf.json` keeps its format and an older `mycel-ctl` still reads it.
  - The preview of a dev server: only the owner of a run's user namespace may enter its network namespace, so
    `mycel-sandbox port-forward` and `port-bridge` run as `axrun` too, each as a run unit of its own
    (`--unit`: it ends when the unit stops; the forwarder's socket is `0660` in its own folder `devenv/rt/<id>`, which
    root hands to `axrun` for that run, and the server connects through the folder's ACL). That folder is `axrun`'s, so
    the server never follows a link there (review of #951, HIGH 1; `server/src/devenv/srt/held.ts`): it reads the
    helper's output with `O_NOFOLLOW` (a regular file with one name only), and the preview gateway connects to the
    socket through `/proc/self/fd/N` of an `O_PATH` descriptor of the socket entry, which must be a socket of the
    folder's owner, one connection per request (no connection kept for a reused descriptor number). install-srt.sh's
    trial reads its files with `dd iflag=nofollow`, and a switch that does not happen takes the run account's entries
    and the setup mark away, so the next try walks the whole team folder again.
  - The git hook sweep cannot `chmod` a hook a live `axrun` run made (Linux gives no chmod through an ACL): it puts a
    copy of the server's own without the exec bit in its place, through the folder, as it does for a hard link. When
    that fails too, the run is refused as before (fail closed).
  - The switch is safe: no ACLs on the team folder's file system, an older `mycel-ctl`, an account that exists with a
    login or in other groups, or a trial run with the new template that does not read a server file, write its own,
    see `data/` closed, and hand its files back: the template stays (or goes back to) the server account, with a note.
    The template and the firewall change together; a failure after that puts the old template back.
- **Known limits (written down, not fixed here):**
  - While a run is still going, a file it made `0600` (or in a `0700` folder) is closed to the server until the run
    ends and the done pass gives it back. A dev server job holds that for up to 8 hours; Files shows such a file but
    cannot open it meanwhile. The hook sweep of another person's run in a shared project refuses that run while it
    cannot reach such a folder (fail closed).
  - A file the server writes while a long job runs (an upload into the project) has no `axrun` entry until the next
    run's pass: a dev server started earlier cannot read it until then.
  - One account for all runs (D3): a run that escapes srt reaches what other live runs reach (their `/proc`, their
    open devenv folders, the preview socket of another person's dev server in `devenv/rt`) and the team files outside
    `.system` and the skills folders (and, while another person's run that writes its own project or person's folder is
    going, the names in that folder other than its `skills/`). That is less than before (the server's own files are out of reach), not per
    person. One uid per run, like the Mac team server's slot pool, is the follow-up.
  - An older `mycel-ctl` (a downgrade) re-applies the firewall without the run account's line: runs then go out like
    any other local account until this version's install-srt.sh runs again.
  - In the folder a run writes by name, it can make a folder named `Skills` (another letter case) while it runs:
    the server loads skills only from `skills` (exact name), so nobody's AI follows it.
  - Docker keeps the server account for its runs (D1, follow-up): it has no systemd to start a run as another account.
    The office Mac and the Mac team server are unchanged.
  - The folders above a run's folders in `devenv/` (`devenv/`, `home/`, `logs/` ...) are r-x to `axrun`, not only
    --x: bubblewrap 0.12 (Debian 13) opens every folder above a mount point it binds. A run can list the names there
    (people's ids), not what is in them. `devenv/run` (every run's settings and arguments) stays pass-through only.
- **`team/` shows `750`, not `700` (2026-12-03, T2):** the group bits `stat` shows on a folder with an ACL are its mask,
  and the mask is `r-x` for `axrun`'s entry on `team/`. The owning group's own entry stays `---` and others `---`;
  `axrun` is the only named entry. The install test (`tests/install/g-linux-install.ts`, spec 3.1.1) checks that ACL.
  An uninstall runs `uninstall-srt.sh` with the server's units already gone: it gives the run account's files back
  (`--server-user`) and leaves the firewall and the server alone, and the installer deletes the firewall table after
  it (before, `firewall apply` there loaded the table again).
- **Why ACLs, not a group:** the server unit's `UMask=0027` and the server's explicit `0600`/`0700` modes take every
  group bit, and `run-launcher/` already relies on group ownership. Root's passes fix the mask instead of every writer.
- **Tests:** `tests/linux/srt-axrun.ts` P1-P15 in the Linux attack suite (P12: skills/ cannot be renamed, made or swapped
  for a link in a group's, project's or person's folder, its own project's included while the run lives; P13: links and
  a server socket in a helper's folder are not followed, the folder closes at done; P14: the done pass works from
  root's record, a stale record is closed), `tests/security/devenv-run-account-links.test.ts` (a run outside srt reads none of the server's
  files; links and hard links planted before the switch, and a folder swapped for a link in a loop during root's
  passes, never get followed; the server reads, replaces, moves and deletes what a run wrote; a run reads and appends to
  what the server wrote; `.system` and the areas; a real command through srt as `axrun`; the firewall line; the done
  pass and a planted link), `native/cmd/mycel-ctl/devenvacl_test.go`, `tests/unit/dev-env-srt.test.ts` (the template,
  run-wrap's owner check, install-srt.sh's order), `tests/unit/dev-env-hook-sweep.test.ts` (the copy when chmod is
  refused), a fresh install and an update over an existing install in a systemd container.
- **Version impact:** patch. A security fix; nothing to see or to do for anyone.
