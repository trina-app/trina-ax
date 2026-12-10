# Backup and restore / 백업·복원

[IT guide](for-admins.md) · [IT 안내](for-admins.ko.md)

A local backup is on the same disk. Keep an encrypted off-host copy and test recovery. / 같은 디스크의 백업만으로는 부족합니다. 암호화한 외부 보관본과 복구 시험이 필요합니다.

## What is restored

| Operation | Restores | Does not restore |
|---|---|---|
| Admin → System → Backups → Restore | Database: accounts, chats, settings; applied at next server start | Team files are unchanged, and so are folder permissions (who may open which folder stays as it is now) |
| `restore-team --backup ID --to NEWDIR` | Team files reconstructed from the full/incremental chain into a new folder | Does not replace the live team or database |
| `archive` / `restore-archive` | Database + team files (including file history present there), extracted to `db/app.sqlite` and `team/` | OS accounts, services, config, CA keys, provider secret keys and data-directory session state |
| `archive --zip --out FILE.zip` | Nothing: a plain ZIP for people (folders by person name, every channel, direct message and AI chat as text and JSON, a README.txt), not encrypted | Not read by any restore command; use `archive` for restoring |
| Office `teamax restore-archive` | Stops the app and swaps the recovered DB/team into the office installation | Does not reconstruct missing deployment settings or external accounts |

Files sent in chat rooms (대화방) are kept in the team folder under `.system/rooms/`, a folder no person can open through the app (the owner and admins included) and that the owner's export leaves out, so every team-folder backup, archive, off-site copy and restore above includes them. When the team folder is on a network share or another disk, room files live there too. At every start the server compares them with the database without deleting anything on a guess: after a DB-only restore, room files the restored database does not know are moved to `.system/rooms-orphans/<time>/` and deleted after 30 days (so going back to the newer database stays possible within that time); a database row whose file is missing is kept and only counted in the log (its file answers "not found"); and when `.system/rooms/` is missing or cannot be read (a share not mounted yet) the check is skipped. / 대화방에서 보낸 파일은 팀 폴더의 `.system/rooms/`에 있어 팀 폴더 백업·보관·복원에 함께 들어가요(팀 폴더가 네트워크 공유에 있으면 대화방 파일도 거기 있어요). 서버가 시작할 때 DB와 비교하지만 짐작으로 지우지 않아요. DB만 복원하면 그 DB가 모르는 대화방 파일은 `.system/rooms-orphans/`로 옮겨 30일 뒤에 지워요.

Keep all members of a full/incremental backup chain. Do not copy a running SQLite database with plain `cp`; the CLI uses a consistent snapshot. Restored database copies invalidate saved sessions, unused invitations and password-reset links. The one exception is the hosted service's server move (after a paid upgrade, or a move to another host): its backup is made from the stopped server at the moment of the move, so the new server keeps everyone signed in. Extracting an archive or restoring team files to a new folder does not end sessions on the running server; replacing its database requires everyone to sign in again. Backups may contain encrypted credential rows but not the sealing keys: on a new machine reconnect providers and integrations. Do not publish archives or passwords.

## Make a backup now

All modes: **Admin → System → Backups → Back up now**. Verify the timestamp and successful result. Record the backup ID privately.

Office Mac:

```sh
~/TeamAX/teamax backup
~/TeamAX/teamax archive /Volumes/Backup/trina.tar.zst.age
```

The wrapper asks for the archive password without echo. Store it separately; a lost password cannot be recovered here.

Linux (default install; run as the service account):

```sh
trina_admin() (
  cd / && sudo -u axserver env MYCEL_CONFIG=/var/lib/mycel/config/server.json \
    /var/lib/mycel/app/current/bin/bun \
    /var/lib/mycel/app/current/server/src/admin.js "$@"
)
trina_admin backup --scope full
trina_admin list-backups
trina_admin archive --out /var/lib/mycel/data/off-host.tar.zst.age --password-stdin
```

`--password-stdin` requires at least eight characters. Use a private terminal with echo disabled or pipe from your password manager; never put a real password in shell history or an argument. It reads until EOF. The JSON result must say `encrypted: true`. Copy the mode-600 archive to protected off-host storage and compare its SHA-256 at both ends. Do not leave this extra archive indefinitely in the data directory.

Role-account Mac uses the same `admin.js` commands as `_axserver`, with `MYCEL_CONFIG="/Library/Application Support/mycel/config/server.json"` and the executable paths under `/Library/Application Support/mycel/app/current/`. Check your installation ID and paths first; do not substitute Linux paths blindly.

## Team export on the hosted service

The owner's "Export the whole team" in the Trina Cloud console gives two files from one moment
([decision](decisions/20261120-team-export-zip.md)):

- **Download ZIP**: a normal ZIP that opens with a double-click on any computer (the layout of `archive --zip`). It is
  encrypted in storage to a one-time key of the hosting service and decrypted only while the signed-in owner downloads
  it. Nobody needs a passphrase or a terminal for it.
- **Encrypted backup (for restoring)**: the `archive` file (`.tar.zst.age`) with a passphrase shown once, eight groups
  of five letters and digits joined by dashes (the dashes are part of it). Restore it with
  `trina_admin restore-archive --in <file> --to <new folder> --password-stdin`, or open it by hand with
  `age -d -o team.tar.zst <file>` (age needs `-o`: it does not print binary to a terminal), then `tar --zstd -xf team.tar.zst`.

Both links work 7 days. Every member is told once, when the owner first downloads or reveals.

## DB-only and file restore

Before any replacement, make a current backup, pause team use and preserve the current version/configuration.

- DB only (same version): use Admin → System → Backups → Restore (password confirmation), or `trina_admin stage-restore --backup ID`. To go back to the version you had before an update, do not restart: follow [Going back to the version before an update](#going-back-to-the-version-before-an-update-linux) instead. Restart the server (`sudo systemctl restart mycel-server` on default Linux). Folder permissions stay as they were just before the restore, because the files they protect stay too: a folder closed after the backup stays closed (if the current database cannot be read, the backup's permissions apply and Admin → System says to check them). After the restart, Admin → System → Backups and the activity log ("Restored a backup") say which backup was put back, when it was made, when and by whom it was restored, and whether it worked (from 0.5.0 on; 0.4.0 does not show this). The old DB is retained under `data/backups/before-restore-*` for the same period as backups (the newest one is always kept). Everyone signs in again. Team files remain current.
- File recovery: `trina_admin restore-team --backup ID --to /var/lib/mycel/data/recovered-team`. The target must be new. Compare files, then restore only selected files through the app with appropriate permissions. This avoids replacing unrelated work.
- Encrypted archive drill: `trina_admin restore-archive --in /var/lib/mycel/data/off-host.tar.zst.age --to /var/lib/mycel/data/recovery-drill --password-stdin`. Verify the resulting DB and team tree; extraction alone does not start a server.

## Accounts deleted after the backup

A database restore brings back every account deleted after the backup was made: the backup still has the person's
row, sign-in and private data. It also brings back deletion requests as they were at the backup time: one cancelled
since is open again, one made since is gone. / 백업 뒤에 삭제한 계정은 DB 복원으로 되살아나고, 그 뒤의 삭제 요청·취소는 사라져요. 복원 전에 목록을 받아 두세요.

1. Before the restore, list from the live database what happened since the backup's time: Admin › Activity log,
   "Removed a member", "Requested account deletion" and "Cancelled the account deletion request" from that date on
   (or on Linux, as the service account:
   `sqlite3 -readonly /var/lib/mycel/data/app.db "SELECT action, target, at FROM audit_log WHERE action IN ('user.delete', 'account.deletion_request', 'account.deletion_cancel') AND at >= '<backup time, ISO>'"`).
   Keep the list with the restore record, not in a team folder.
2. After the restart, nobody is deleted at once: a deletion date that passed while the server was down, or that the
   restored copy carries, moves to 24 hours after the start, and the person is told in their inbox. Within those 24
   hours:
   - **Removed since the backup:** delete each again in Admin › Members & invites (personal files: "Move to the owner's
     archive", as before). They were already deleted, so doing it now breaks no promise.
   - **Cancelled since the backup:** ask the person to open Settings › Profile › Delete account and press "Keep my
     account" (their request is open again in the restored copy).
   - **Asked since the backup:** do not delete them by hand; that would be earlier than the date they were shown. Ask
     them to ask again (a new 7-day date), or delete them in Members only on or after the date in the list.
3. Backups themselves keep a deleted person's data until they rotate out (daily backups 14 days, or the days the
   plan sets on a hosted team, shown in Admin › System › Backups; the weekly full backup 8 weeks, update and manual backups 30 days on the hosted service). Nobody reads them for anything but a
   restore; the account deletion page and the privacy policy say "up to 8 weeks".

## Going back to the version before an update (Linux)

Use this when an update (for example 0.4.0 → 0.5.0) went wrong and the team must run the old version again. The old version cannot read a database the new version has already changed, so you put back the copy of the database from just before the update and start the old version in one go. Do not use Admin › System › Update › **Go back** or a plain server restart for this: a restart starts the new version, which changes the restored copy again.

What you lose: everything written in Trina after the update (messages and chats, new accounts, settings, scheduled-task runs). Everyone signs in again. Team files are not touched: files saved after the update stay; files sent in chat rooms after the update are moved to `.system/rooms-orphans/` and deleted after 30 days.

Define `trina_admin` as in [Make a backup now](#make-a-backup-now), then:

1. Turn automatic updates off, so the new version is not installed again tonight. Do this first: it restarts the server.

   ```sh
   sudo mycel-ctl auto-update off
   ```

   Do not go on to step 3 while the server is still starting: a starting server takes a staged copy at once, changes it again, and what was written since the update is lost. The command waits until the server answers again and then says "the server restarted with the new setting and answers again". If it says "does not answer yet" instead (or "not restarted"), wait until `curl -s http://127.0.0.1:47820/api/health` shows `"ok":true`.

2. Find the copy of the database from just before the update:

   ```sh
   trina_admin list-backups
   ```

   Take the newest entry with `"kind": "pre-migrate"` whose `createdAt` is the time of the update (the new version made it at its first start, before it changed anything). If there is none, take the newest `"kind": "pre-update"` entry from before the update. Note its `id`.

3. Stage that copy. Nothing changes yet, but from now until step 4 ends, do not restart the server or the machine: any start of the new version would put the copy back and change it again, and what was written since the update would be lost:

   ```sh
   trina_admin stage-restore --backup <id>
   ```

4. Right away, install the old version. This stops the server, switches to the old version and starts it; the staged copy is put back when the old version starts:

   ```sh
   sudo mycel-ctl update --version 0.4.0
   ```

   Look at the **first** line it prints (the result; lines starting with `note:` may follow, such as "root files 0.5.0 are newer than 0.4.0; kept", which is expected). It must start with `ok: 0.5.0 -> 0.4.0`. If it does not:

   - It starts with `rolled_back:`: the old version did not start and the server went back to the new one. Do steps 2–4 again.
   - It starts with `error:` and says "cannot open this server's data yet ... has already updated the database to level N": the update you go back from raised the database level, and its `mycel-ctl` does not read the level of the staged copy (versions up to 0.5.8; QA TC-2859). Nothing was changed, and the copy is still staged. Cancel it as below and ask support; do not restart the server meanwhile. From 0.5.9 on, `mycel-ctl` checks the staged copy's level, so this works when you go back from 0.5.9 or a later version.
   - It starts with anything else (`error:`, `verify_failed:`, `busy:`): restart nothing yet, and run `sudo mycel-ctl status`. Its first line says which version runs now (`version …`).
     - `version 0.4.0` and the `health:` line shows `ok:true`: the old version runs and the copy was put back. Go on with step 5.
     - Otherwise, cancel the staged copy, then read the message, fix the cause and start again at step 2:

       ```sh
       sudo -u axserver rm -f /var/lib/mycel/data/restore-pending.json /var/lib/mycel/data/restore-staged.db
       ```

       Without `restore-pending.json` the server starts with the database it has, as if step 3 had not been done. `restore-staged.db` is the staged copy of the database (as large as the database); nothing uses it once the first file is gone. Removing both does no harm when the copy was already put back (the files are gone then).

5. Check:

   ```sh
   sudo mycel-ctl status
   curl -s http://127.0.0.1:47820/api/health
   ```

   Both show the old version (`version 0.4.0`). `root files` still shows the newer version: that is expected, the root programs only move forward and work with the old version. Sign in, and open a chat and a file from before the update: they are there, and what was written after the update is not. On 0.4.0, Admin › System › Backups and the activity log do not say that a backup was put back (they do from 0.5.0 on), so this check is how you see it.

6. While automatic updates are off, Admin › Home shows the newer version with an **Install now** button. Do not press it until the problem is fixed. When the problem is fixed, make a backup first. Then either install the new version once, now, with `sudo mycel-ctl update` (automatic updates stay off), or turn automatic updates back on with `sudo mycel-ctl auto-update on` (the new version is installed in the next update window).

## Going back from the folder access update (reader level 7, Linux)

The update that makes folder access add up like Google Drive (migration `121_a_folder_limited.sql`, docs/DECISIONS.md "Folder access adds up like Google Drive (P2)") converts every folder's rules once and raises the database's reader level to 7. An older version then refuses to start ("database needs schema reader level 7 … Restore the backup made before the update"), and Admin › System › Update › **Go back** refuses too. There is no automatic way back (M6-A). Use this runbook only when the team must run the version before that update again.

Do **not** use `stage-restore` (or the section above) for this one. A staged copy is put back by whichever version starts next, and if that is the new version it migrates and converts the copy again; even when the older version puts it back, a database-only restore keeps the folder permissions as they are now, so it would get the converted rules read in the old way. Put the copy back by hand while the server is stopped.

**Roll back soon.** Every later update makes its own pre-migrate copy and older copies are pruned with the backups, so the copy from before this update is not kept for ever.

What you lose: everything written in Trina after the update (chats and messages, new accounts, settings, every folder permission change, Limit access, scheduled-task runs). Team files on disk stay as they are. Folders created or limited after the update have no settings of their own after the rollback: they follow the folder above, so an admin checks them in Folder permissions before people sign in again.

Define `trina_admin` as in [Make a backup now](#make-a-backup-now) (default install: base `/var/lib/mycel`, service account `axserver`), then:

1. Turn automatic updates off, so the new version is not installed again: `sudo mycel-ctl auto-update off`.
2. Find the copy made just before the update: `trina_admin list-backups`. Take the newest entry with `"kind": "pre-migrate"` whose `createdAt` is the first start of the new version. Its file is `/var/lib/mycel/data/backups/<id>.db`. **Check it is from before the update** (install `sqlite3` if needed; do not go on without this check): `sqlite3 -readonly <file> "select count(*) from schema_migrations where name like '121_a_folder_limited%'"` must print `0`, and `sqlite3 -readonly <file> "pragma integrity_check"` must print `ok`. If the newest pre-migrate copy prints `1`, it was made by a later update: take the newest one that prints `0` (the newest loses the least).
3. Check that the version you go back to is still staged: `ls /var/lib/mycel/app/versions/`. If it is not, stage its release first: `trina_admin stage-update <bundle.tar.zst>`.
4. Stop the server: `sudo systemctl stop mycel-server`. Check that it is stopped (`systemctl is-active mycel-server` says `inactive`).
5. Put the converted database aside (keep it until the team is sure) and the copy in its place, as the service account:

   ```sh
   cd /var/lib/mycel/data
   for s in '' -wal -shm; do [ -e "app.db$s" ] && sudo -u axserver mv "app.db$s" "app.db.after-folder-update$s"; done
   sudo -u axserver cp backups/<id>.db app.db && sudo -u axserver chmod 600 app.db
   ```

6. Point the app at the older version and start it: `trina_admin switch <old version>`, then `sudo systemctl start mycel-server`.
7. Check: `curl -s http://127.0.0.1:47820/api/health` shows the older version and `"readerLevel": 6` (or lower). Sign in as an admin: Folder permissions shows the folders as they were before the update; open a folder that was closed then, as a member, and check it is still closed.

When the problem is fixed, make a backup, then install the new version again (`sudo mycel-ctl update`): it converts the folder rules again from what is there then.

**Rehearsed** 2026-11-14 on a copy of the QA-Acme test team (macOS, dev mode, not a Linux install): the version before the update (dev 404ccf46e) → this update (feat/folder-access-additive): converted, reader level 7, 13 folders limited, the same access for every person on all 22 team folders → the older version refused the converted database → steps 2, 4, 5 and the start with the older version → it started at reader level 6, no `limited` column and no conversion marker, and every person's access on all 22 folders equal to before the update. Not rehearsed: the Linux commands themselves (`mycel-ctl`, `systemctl`, `trina_admin switch`); they are the ones the section above uses.

## Office replacement and a new machine

On a dedicated replacement Mac, install a compatible verified office ZIP and keep it private. Restore with `~/TeamAX/teamax restore-archive /path/to/trina.tar.zst.age`. It refuses a configured team unless `--replace` is explicitly supplied; that option replaces the active team's state and keeps old files beside it. The wrapper stops/restarts the office server. Reapply deployment settings and authorized AI connections. A new office CA requires clients to verify/trust the new fingerprint. Reconnect tunnels and clients to the intended address.

### Linux: a new server from the archive

When the old server is lost, set up a new one from your off-host archive (made with `trina_admin archive`, see [Make a backup now](#make-a-backup-now)). Linux has no single command that does all of this; follow these steps in order. The paths are those of a default install (`/var/lib/mycel`, service account `axserver`, units `mycel-*`).

1. On the new server, install the **same version** as the old one (or a newer one) with `install-linux.sh`, as in [INSTALL-LINUX.en.md](INSTALL-LINUX.en.md). Do not open the setup page and do not create a team.
2. Copy the archive to the new server, check its SHA-256 against the one you recorded, and hand it to the service account:

   ```sh
   sha256sum off-host.tar.zst.age
   sudo install -o axserver -g axserver -m 600 off-host.tar.zst.age /var/lib/mycel/data/off-host.tar.zst.age
   ```

3. Define `trina_admin` as in [Make a backup now](#make-a-backup-now) and unpack the archive into a new folder (it asks for the archive password on standard input; the folder must not exist yet). This also checks the database copy and signs everyone out of it:

   ```sh
   trina_admin restore-archive --in /var/lib/mycel/data/off-host.tar.zst.age --to /var/lib/mycel/data/recovered --password-stdin
   ```

4. Stop Trina:

   ```sh
   sudo systemctl stop mycel-update.timer mycel-server mycel-launcher
   ```

5. Move the new install's empty database and team folder aside. Move `app.db-wal` and `app.db-shm` together with `app.db`: left behind, they would be applied to the restored database and damage it.

   ```sh
   sudo mkdir -m 700 /var/lib/mycel/data/fresh-install
   sudo sh -c 'mv /var/lib/mycel/data/app.db /var/lib/mycel/data/app.db-wal /var/lib/mycel/data/app.db-shm /var/lib/mycel/data/fresh-install/ 2>/dev/null; ls /var/lib/mycel/data/fresh-install'
   sudo mv -T /var/lib/mycel/team /var/lib/mycel/team.fresh-install
   ```

   The `ls` must show `app.db`, and `/var/lib/mycel/data/` must no longer have `app.db-wal` or `app.db-shm`.

6. Put the recovered database and team folder in place (`db/app.sqlite` becomes `data/app.db`, `team/` becomes the team folder):

   ```sh
   sudo mv /var/lib/mycel/data/recovered/db/app.sqlite /var/lib/mycel/data/app.db
   sudo mv -T /var/lib/mycel/data/recovered/team /var/lib/mycel/team
   ```

7. Give them to the service account, readable by it only (folders 700, files 600, as a new install has them):

   ```sh
   sudo chown -R axserver:axserver /var/lib/mycel/team /var/lib/mycel/data/app.db
   sudo chmod 600 /var/lib/mycel/data/app.db
   sudo find /var/lib/mycel/team -type d -exec chmod 700 {} +
   sudo find /var/lib/mycel/team -type f -exec chmod 600 {} +
   sudo stat -c '%U %a %n' /var/lib/mycel/team /var/lib/mycel/data /var/lib/mycel/config /var/lib/mycel/data/app.db
   ```

   The `stat` output must show `axserver 700` for the three folders and `axserver 600` for `app.db`.

8. Start Trina and check it:

   ```sh
   sudo systemctl start mycel-launcher mycel-server mycel-update.timer
   sudo mycel-ctl status
   ```

   Right after the start, the `health:` line may show `connection refused`: the server is still starting. Wait a few seconds and run `sudo mycel-ctl status` again; `health:` then shows `ok:true`.

9. Everyone signs in again with their old password. Old sign-ins, unused invite links and password-reset links no longer work: send new invites where needed.
10. Connect the AI accounts again in **Admin › AI providers**, and reconnect integrations (Google, Slack and others). Their keys were sealed with the old server's keys, which are not in the archive; never copy key files from the old server or from a support attachment.
11. Do the checks in [Verify before reopening access](#verify-before-reopening-access), make a new backup, then delete `/var/lib/mycel/data/off-host.tar.zst.age` and `/var/lib/mycel/data/recovered`. Keep `fresh-install` and `team.fresh-install` for a week, then delete them.

The team folder is always `/var/lib/mycel/team` on Linux (the installer sets it at every install, repair and update). If it is a network share or another disk mounted there, these steps do not work as written: `mv` of a mount point fails ("Device or resource busy"), and `chown`/`chmod` may not work on NFS or SMB. Leave the share mounted, skip the team-folder `mv` in steps 5 and 6, move what the new install put on the share aside, and copy the contents of the recovered `team/` onto it; check with the share's administrator that only the service account can read it. The new server's settings, certificates and keys stay those of the new install; the archive does not carry them.

Role-account Mac has no such helper either: use the same steps with its paths (`/Library/Application Support/mycel/`, account `_axserver`); they have not been tried on a Mac yet.

## Verify before reopening access

Check SQLite integrity, log in again, verify a known file's content and history, compare two users' folder access, check skills, and review diagnostics. Reauthorize AI/integrations privately. Verify backup scheduling/timezone and create a fresh backup. Confirm old sessions no longer work. A rollback of app binaries does not roll back data.

Tested: a disposable local demo archive was encrypted, extracted and compared; DB-only and file-recovery unit coverage was run. On Ubuntu 24.04 VMs (2026-11-12) the steps for going back after a 0.4.0 → 0.5.0 update (QA TC-337) and for a new Linux server from the archive (QA TC-362) were tried in the order these steps give: the team came back with its data, sign-ins and folder access, and the database passed its integrity check. Not yet tried: turning automatic updates off first (step 1) and the Admin › Home part (step 6) when going back, and reconnecting AI accounts (step 10) on a new server. Role-account Mac and physical replacement-Mac recovery still need operator drills.
