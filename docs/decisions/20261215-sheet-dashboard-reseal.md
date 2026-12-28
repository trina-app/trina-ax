# A sheet dashboard's file and its history are sealed again when its audience may widen

- Date: 2026-12-15
- Status: accepted
- Supersedes: the trade-off in "Rule, the raw file" of
  [20261214-artifacts-sheet-dashboards](20261214-artifacts-sheet-dashboards.md) (a version saved before the dashboard
  moved to a wider folder, or before the sheet became narrower, kept its values in the file versions)
- Branch: feat/artifacts-sheet-dashboards-reseal (plan
  [20261215-0302-sheet-dashboard-reseal](../AGENTS/plan/20261215-0302-sheet-dashboard-reseal.md))

- **Ask:** the raw `.tboard` and its file history never hold a sheet value that someone who can read them could not
  open, also after the dashboard is moved, copied or shared, someone joins, or the sheet's readers narrow.
- **Rule, what waits (durable):** migration 380 adds `artifact_reseal_dirty`. SQLite triggers write a row in the same
  transaction as every change of who reads what: an account made, switched on or off, made a guest, given a role or
  deleted (`users`), a group's people (`group_members`), a guest's place (`guests`), a folder rule (`folder_rules`; a
  project's people are folder rules), a folder moved or made limited (`folders`), a share made, moved, paused, resumed,
  trashed or dead (`file_shares`), its grants and stops, and the team's folder-access model and sharing switch
  (`settings`), a project's folder or its place in the trash (`projects`: a guest's one project reads through it). No
  code path can be missed (an invite accepted, a Google join, an admin's new account, a reactivation),
  and nothing waiting is lost when the server stops. A row's scope is a path (the dashboards at or under it, and those
  bound to a sheet at or under it) or '' (all). A move, a trash restore, a folder made and every write of a `.tboard`
  (a save, a copy, an upload) add their paths from the file events.
- **Rule, when:** the path scopes a hook named (the file events, `onSharesChanged`, `onAccessChange`) run first, in a
  microtask: when the change's step has returned and before the content-free `file_shares_changed` notice. The files a
  hook named itself (a scope that is the file's own path: its write, its move, its share) are sealed at once, before
  any other request runs: the file itself and a first slice of its versions. The other files of a folder scope (a
  moved folder, a folder share, a sheet's readers) are sealed at once while a 50 ms budget lasts, then a file at a
  time with a yield between; a file's kept versions are sealed in slices of about 25 ms with a yield between. **The
  window:** while such a run is between two files or slices, another request may read a file or a version of it that
  is not sealed yet (a Files download, a history download, a computer's sync); for a folder of 200 dashboards this was
  about a second on a loaded test machine. Every raw read of a `.tboard` (or of a kept version's blob of
  one) seals what it serves first when a waiting row covers it (its path, a folder above it, or a sheet it is bound
  to, decided as a run decides: the waiting scopes and the sheets recorded for it): only the file itself, or only the
  one version a history download serves; the rest is the run's, kicked at once (a read never seals a whole history).
  Where: every stream of a team file's bytes outside `.system/` (`team-files/download.ts` streamFile and
  `stream-checked.ts` streamChecked: a Files download, a file share's or a folder share's download, a room's or a chat's
  team file, a remote connector's download link, whose pin follows a seal of its very file), a history version's
  download (versionFile, by its version: no lookup by blob), and the AI's reads of team files: `read` (and `read
  raw`, the versions' diff), `grep` and `make_zip` (the dashboards under their paths that the person may see:
  sealed within a 50 ms budget, the active people loaded once; those that cannot be sealed now, backing off or past the budget, are
  left out of that search or zip and the answer says so, never a refusal of the whole call), `make_file` sources and its reads
  through a share (a file link, a granted file, a shared folder's file). A stream that checked the file before the seal
  rewrote that very file answers 503 (`reason: sealing`, try again; the web app says "It's being prepared"); a seal of
  other bytes never does. It fails closed: a file that cannot be sealed then, or that waits for its next try (backing
  off), is refused (503; the AI: "try again in a moment"), never served as it is. A seal done for the newest row that
  covers what is served is not done again until a newer one comes. The file's text for preview and editing (`GET /api/files/content`,
  TeamFiles.content: the Files text editor, the guest app, the skill suggestion) does what a download does: sealed first
  when it waits, and bytes written outside artifact_doc come as their sealed copy, with that copy's hash (the access is
  the file's). Other readers of a team file's bytes for a person were checked: the HEIC, HWP and HTML previews and
  thumbnails read their own kinds only (no `.tboard`); a chat's or a room's file is a copy, sealed when made, except a project
  room's file kept in its project folder, which is the team file itself: the AI's `room_file` reads it as `read` does
  (sealed first, or "try again"; bytes written outside artifact_doc as their sealed copy); `copy_files` into the work
  folder gives a dashboard as `read` gives it (a folder copy leaves out the ones that cannot be given now, as
  `make_zip`); the file list's reader (file-list/prepare.ts) never reads a dashboard's content, only its name and date
  (its description is shown to everyone who opens the list); a skill's history never keeps a dashboard's bytes and a
  dashboard never goes into a skill folder or onto a skill card; the
  attachment thumbnail reads pictures only. The Files content search (team-files/content-search.ts; ripgrep leaves
  `.tboard` out itself, so it costs nothing of the result limit)
  never shows a `.tboard`'s lines, at any time: it reads the disk, where a file may wait for its seal or hold bytes
  written outside artifact_doc (a dashboard is found by its name). The office text cache never extracts a `.tboard`
  (only office files), and no preview or thumbnail reads one (dashboards have no thumbnail; a preview is a download,
  above). Left in the window: a computer's folder sync (it reads the team folder itself). A dashboard with an artifact row opens only in its viewer through a share (stand-ins); a `.tboard` with no
  artifact row (a Files copy, a conflict copy, an upload) is a plain file there, so its raw reads are covered above.
  Scoped runs also run while a whole-team run is
  between two files (they never wait for it). The 50 ms budget is checked between files, not inside one: a file's
  first slice (and a sheet's pin checked by its content, `confirmPin`, which hashes the sheet synchronously, up to the
  10 MB a bound sheet may have) can take longer once. A whole-team row ('': an account, a group, a guest, a setting, the start) runs a file at a time and yields
  between files, so it does not hold other requests up; its files are sealed within that run, not before the next
  request. A change only the triggers see (an account made) is picked up within one second (a poll of the table).
- **Rule, cleanup:** a dashboard's recorded sheets and its mark go with its rows (purged, forgotten); a skipped file's
  tries go when no run finds the path any more, so a new file there starts at none; the "logged once" set is bounded.
- **Rule, links and tries in the database:** the sheet pins each dashboard's versions read (`artifact_reseal_links`; a
  `.tboard` with no artifact row under `file:<path>`) are recorded by the runs, so a run for a sheet's path finds its dashboards without reading any (also right after a
  start). A skipped file's tries (`artifact_reseal_tries`) outlive a restart, so a server that keeps restarting still
  reaches the closed seal.
- **Rule, back-off (per file):** a skipped file waits for its own next slot (1 s, 5 s, 30 s, 2 min, 10 min after its
  last try); nothing else waits for it: every fresh row runs at once, and a run that meets a waiting file passes it by.
  A kick between two slots (a hook, another change) uses no slot. After the fifth slot the file is sealed closed. A file
  too large to be an artifact (over 2 MB) or not a regular file is final: logged once, never retried.
- **Rule, a save:** a write of a `.tboard` (a save, an upload; not a move or a restore) does not change who reads it, so
  its row is `file_only`: the file and the versions newer than the dashboard's mark (`artifact_reseal_marks`: every
  version through it is sealed for its readers now) are sealed, however many writes came in between (a back-off, two
  uploads), and their sheets recorded. The mark names its version's row (`fv_id`) and counts only while that row is
  there: a version number used again after the retention removed every version of a path drops the mark (then
  everything is sealed) (measured: a save of a dashboard with 202 kept versions read 2 blobs, 16–33 ms
  with the save). A run for its readers drops the mark when it starts and sets it, to the newest version it saw, only
  when it ends well; no mark, or a skipped try still open: everything. A skipped file's row waits as a full one (a
  write's row for it becomes one; none is lost to a write that came meanwhile). Every change of readers seals all.
- **Rule, which:** the live dashboards in scope and the `.tboard` files there with no artifact row (a Files copy, a
  conflict copy, an upload, a copied folder), found in `artifact_reseal_files`: an index of every `.tboard` path, kept
  by triggers on `file_events` (a create, upload, update, restore or conflict of a `.tboard`; a folder's move moves its
  paths), by a walk of each copied or restored folder (up to 2,000 entries in the copy's own step, counted inside a folder
  too, in one transaction, so its run seals them before the next request; the rest in chunks after) and a walk of the whole team folder at every start, in chunks (it
  finds files no event named: copied onto the disk, a partial restore, events the retention pruned). Walks yield every
  500 entries and go to the end: no cap. The extension is compared in any letter case (`.TBOARD`). No run
  walks folders or scans `file_events`. Their file and every kept version (`file_versions` blobs in
  `.system/history/`). Nested scopes are merged.
- **Rule, what:** each blob that holds a binding is sealed with `hideNarrower` against where the file is now and who
  it is shared with now: a slot it hides becomes its stand-in (the KPI's own label and unit, a dash; a label taken from
  the sheet a dash too; the chart's type and title, marked `hidden`; the table's caption), everything else stays. A
  blob is written only when its bytes change: a second run writes nothing.
- **Rule, never on a guess (B2):** before deciding, every pin a version reads is checked as `open()` checks it
  (`FileShares.confirmPin`): a pin a rename left "needs its hash" is hashed, re-pinned when it is the same file, made
  dead when it is not (what the next open would do). A pin that cannot be checked now skips the file (tried again).
- **Rule, never adopt (B3):** the newest file is sealed only while it is the artifact's own by its content, as
  store.ts openDoc decides: it holds the newest version's bytes (at any inode: after a backup restore, a move to a new
  disk or a trash restore the same bytes are at a new inode, and the commit moves the artifact's pin to the file it
  writes). Bytes written outside artifact_doc (a Files save, an upload over it, a folder sync's push, a program) are
  never adopted, never rewritten, their pins not moved, but never served with values either: a read of such a file
  (any download or stream of it, the AI's `read`) gets a copy built from those bytes with every bound slot a stand-in
  (`sealedViewOf`; kept under the data folder by its hash, known by the file's identity so an unchanged file is hashed
  once; the stream's length, dates and etag are the copy's), and a bulk read (`grep`, `make_zip`) leaves such a file
  out. Copies into a room or a chat are made sealed anyway. The owner opening or editing it through the app reads the
  file itself, as before. The dashboard's own share is re-pinned after a rewrite
  only when, before it, it was that file (`stillPinned`: pin `same`, or its stored hash is the content there).
- **Rule, an outside writer:** right before a file is written over, its inode, size and modification time are checked
  again; a change meanwhile (another program) leaves it unwritten for now (tried again), while the kept versions that
  run planned are written all the same.
- **Rule, a file gone:** a dashboard deleted or in the trash keeps its kept versions, which its path's new readers may
  open (history): they are sealed all the same, by the runs and before a version's download (only the file's own
  step needs the file). A dashboard in the trash keeps its versions' hashes in step, so it opens when it comes back.
  It leaves the index only once its versions are sealed.
- **Rule, a chat's copy that cannot be prepared:** refused (503 sealing, the AI: "could not be prepared"), never kept
  as it is; a copy of anything else is untouched.
- **Rule, version by version:** the artifact's versions follow their own bytes: the file itself is the newest
  version's, a kept blob an older version's. Sealing a kept blob moves the hash of the older versions with those bytes
  only, not the newest's while the file still holds them (after a restore the newest has the same bytes as an older
  one; it keeps naming the file, which stays the artifact's own and editable); when the file holds other bytes (a Files
  save put them there, so the newest version's bytes are kept only as that blob), the newest moves with the blob too,
  so it names bytes that are somewhere (restoring that Files version gives the artifact back its own). Writing the file
  moves the newest's only. An older version whose bytes were the newest's and whose own blob the retention removed is
  not moved (it was not kept anyway: "no longer kept"). A dashboard in the trash keeps
  its newest hash as it is (its file waits in the trash) and is sealed when it comes back.
- **Rule, sealed copies on the data folder:** a sealed copy (sealedViewOf) is touched each time it is served and
  removed after 7 days without use (checked at most once an hour, when a copy is made); it is made again when needed.
  A Files text-editor save of what was shown (the sealed copy, by its hash) saves over the file as an edit, not as a
  conflict copy: whoever edits it so writes the stand-ins over the bytes written outside artifact_doc, the same as a seal
  in place (the sheet stays where the values come from). Its race: a save whose sealed base was made from bytes that
  another writer changed meanwhile, and whose new bytes seal to the same copy, saves over that change (it showed the
  same stand-ins either way; the narrow window of one request). A copy that cannot be made then: a conflict copy, as for any
  other base that differs.
- **Rule, how (H3):** all blobs are read and sealed first; then a journal row each (`artifact_reseal_journal`), the
  blobs written by a temp name and a rename, and in one transaction the hashes move (`file_versions`,
  `artifact_doc_versions`, the artifact's pin) and the journal rows go. A run that stopped in between is finished from
  the journal at the next run (the blob's bytes say which hash is right). Only the journal moves a version row's hash:
  a blob changed outside the app is sealed if it must be, and its row keeps the hash it recorded (never laundered).
  Versions keep their numbers, authors, times, requests and comments. Rejected: deleting the
  history (loses the dashboard's own words) and sealed copies as new versions (the old blobs would stay).
- **Rule, quiet:** no audit row, no notice, no file event; a share is changed only as any `open()` changes it (a pin
  re-pinned or made dead, above). Tests compare the audit log, notices, file events, share rows, grants and pauses.
- **Rule, failing (M2):** a reader error (an unreadable blob, a pin that cannot be checked, `hideNarrower` throwing) skips
  the file and tries it again at its next slot (above); after the fifth slot every bound slot of it is sealed (closed).
  A dashboard's own version (an `artifact_doc_versions` row names the bytes its `file_versions` row recorded) that is
  not JSON but names a binding leaves the history (row and blob). Any other file's history is never dropped: a text file
  renamed to `.tboard` is not a dashboard, and its blobs have no sheet values in a form we wrote. A template this server does not have: every bound tile's
  values become stand-ins.
- **Rule, a switched-off or deleted person (M3):** their personal files are read as their folder (the rules give
  `users/<id>/` to that id whatever its account), so they are sealed too.
- **Rule, the folder sync (H1):** the git history of a synced folder (`.system/git/<id>.git`) held the old bytes. Each
  sealed file adds a `sealed` item with the replaced blobs' ids to `sync_roots.purge_due`; the nightly rewrite drops
  exactly those blobs at every path (unless the team folder still holds them) and restores leave them out from now on.
  Unlike `deleted`, the path stays in every list and send. Until the night the blobs are still in the repository, and
  computers that already fetched them keep them (outside the server).
- **Rule, a save that races a run:** the run is synchronous from its read to its last write, so no save interleaves
  with it. A save that read the dashboard before a run and writes after it goes through (the version number did not
  change): its content was sealed at the save for the place then, and its write is a `.tboard` update that starts
  another run, which seals it for the readers now. (The earlier text said such a save was refused as stale: wrong.)
- **Rule, the values come back:** whoever can open the sheet sees it fresh on open, and their next save keeps the values
  in the new version where all the dashboard's readers open the sheet then. Sealed older versions stay sealed.
- **Checked, nothing to do (L2):** chat and room references to a team file (`team_file_refs`, `room_file_refs`) follow
  by path (a file saved in place keeps its path even with a new inode: uploads/ref-follow.ts) and show the file as it
  is now, sealed.
- **Rule, the hidden mark:** the AI's or a person's content loses any `hidden` mark on a chart that shows something
  before the save looks at it (`checkWithSheets`, the direct edit); a chart that is exactly a stand-in (every label and
  series name a dash, every value 0) keeps it, so a copy's chart whose binding was dropped stays an empty box at the next
  edit. The stand-ins the save itself makes keep theirs. A restore's and a copy's content is a saved version's own and keeps its marks.
- **Rule, the triggers are checked:** `RESEAL_TRIGGERS` lists the migration's 29 triggers; a start logs an error when
  one is missing (a table rebuilt later without them), and a test fails.
- **Not done, with reason (cost, M-A):** a whole-team run reads every bound dashboard's blobs and runs `hideNarrower`
  on each (in slices); there is no memo of "sealed for this audience". Such a run follows a change (an account, a group, a guest, a
  setting) that may change any decision, so an audience fingerprint would cost what the decision costs (who reads the
  dashboard and who opens each sheet). The run yields between files instead, and the synchronous part before its
  first yield is a few database reads (measured: 0 ms on a team folder of 4,920 entries; the walk of those entries 12 ms
  with its longest block 6 ms; tests/unit/artifacts-sheet-reseal.test.ts "timing").
- **Left out:**
  - a `.tboard` copied or renamed to another extension (it is no longer a dashboard to anything that opens it: Files
    and the app treat it as a text file; its bytes keep what they held);
  - file versions the retention removed (`file_versions` pruned) before a run: their bytes are gone from the server
    but may still be in a synced folder's git history, which only learns of the blobs a run replaces;
  - copies outside the server: downloads, a computer's synced copy or its git clone, an export already downloaded;
  - the dev environment's `box_shell`: it mounts the folders the person may read as they are on disk, so a dashboard
    there that waits for its seal, or whose bytes were written outside artifact_doc, can be read raw by commands the
    person runs. Hiding single files from a mount is not done cleanly (the mount is the folder); the reach is the
    person's own readable files, the same files a run seals in place within its run;
  - the admin's whole-team export zip (system/team-export-zip.ts): the owner's copy of every team file as it is on disk
    (like a backup), for the owner alone;
  - server backups (`mycel-ctl` backups and restore points): they are whole copies of a moment, restored as a whole;
    sealing inside them would make a backup differ from what it backed up;
  - the dev environment's content store (devenv): its own copy of files for running code, not a Drive file or its
    history; it is outside what this change rewrites;
  - the trash's own copy of a trashed file: read by nobody; sealed when it is restored;
  - on disk, a dashboard whose current bytes were written outside artifact_doc keeps them (values included): sealing it
    in place would make it neither the artifact's nor openable (an earlier attempt did: a restore at a new inode
    bricked every bound dashboard), and adopting it would take bytes nobody saved through artifact_doc. Every read the
    app serves gets its sealed copy (above); a computer's folder sync reads the disk itself;
  - nothing under `.system/` is sealed in place. The copies made from a team file into `.system/` are sealed when
    they are made, every bound slot a stand-in (their people are not asked about the sheet): a room's copy
    (rooms/files.ts fromTeamFile), a chat's kept copy, a chat file's new version and a file the AI puts in a chat
    (chat/chat-files.ts keepCopy, putVersion, createFromAi: a My files attachment in a shared chat, a chat shared with
    people, a team file copied to chat:files). Chat attachments of team files otherwise are references, not copies.
- **Also in this change:** a hidden chart (its stand-in, marked `hidden` by the server; the mark is stripped from what
  the AI or a person sends) is an empty box with a dash, not a 0–1 axis with a flat line (templates/chart.ts, the page,
  the phone page and the PDF); a board whose rows outgrow the 16:9 grid grows its page and puts the footer under the
  rows (it was cut at the bottom, and the footer's rule at y 988 ran through a table row); `shiftDown` moves every item
  kind.
- **Tests:** tests/unit/artifacts-sheet-reseal.test.ts (canaries in a table cell, a KPI's number and a KPI label taken
  from the sheet): a move to a wider folder, a move into a shared folder of one's own, a file share made (its pin stays
  `same`; a grantee's older version and the Files history download hold nothing), widened, a folder share resumed, a
  folder share up the tree, a trash restore, the sheet moved somewhere narrower, a group's people, a folder rule, a
  project member added (and its sync history's purge item), a guest who joins a project, a member who joins the team
  (the poll), a switched-off person's dashboard; for each, the file and every kept version hold no hidden value, every
  `file_versions` hash is its blob's, every version opens. Also: a same-readers rename of the sheet keeps the values; a
  file replaced outside the app is not rewritten and its pins not moved; a Files copy is sealed; quiet; idempotent; a
  stop between the writes and the hashes is finished; an unreadable blob is retried and a broken one leaves the
  history; a reader error is retried, then sealed closed; the values come back; an unbound dashboard is never
  rewritten; a 3 MB `.tboard` delays nobody; back-off per file, a kick uses no slot; a copied folder walked in chunks
  to its end; every trigger present, the `projects` trigger; a text renamed to `.tboard` keeps its history; a blob
  changed outside the app keeps its row's hash; timing of a whole-team run and of a walk; a copy keeps the hidden mark.
  tests/unit/artifacts-sheet-bind.test.ts: the hidden mark, the empty chart box, the growing page,
  `shiftDown`.
- **Version impact:** patch (it fixes how an unreleased feature keeps a sheet's values and how its page is drawn; the
  migration is additive, reader 1).
