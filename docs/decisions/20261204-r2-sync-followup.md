# A full folder history starts again by itself; a computer on an old point then starts fresh

- Date: 2026-12-04
- Status: accepted
- Supersedes: none (adds to [20261202-folder-sync](20261202-folder-sync.md))
- Branch: fix/r2-sync-followup (security re-audit 12-03b P2-7 and its reviews; #1036, #1048)

- **Ask:** a synced folder's hidden history must never stop the sync for good when it reaches SYNC_REPO_MAX, and a
  history that still holds files the team deleted must not keep it full.
- **Rule:**
  - Over the cap, the server cleans the repo up by itself, at most once per 10 minutes per repo. With earlier points,
    main's files become the only point (the old main maps to it in sync_idmap); then `gc --prune=now`.
  - Still over, while the team folder's own files fit: the history starts again from the team folder (one point, the
    id map cleared). Still over after that: receives answer `full: 'repo_full'`, sends are refused.
  - A computer on a point the server no longer has (an old point after a start again; any point after a start from the
    team folder) is on an unknown base: a send writes nothing (needsCombine), and changes answer with `since: null`
    (everything). The desktop app treats that as a fresh start: a file that differs is kept both, a file the team no
    longer has is not sent back as new, and nothing local is deleted without asking (the app's first-sync rules).
- **Why:** history must not be able to brick the sync; rewriting is safe because every computer then takes the
  fresh-computer path, which never overwrites.
- **Left out:** history clean-up by path (`purge_due`, a later version); a receive that streams blobs while a clean-up
  prunes them (needs a team change and a clean-up within one download; clean-ups are 10 minutes apart).
- **Version impact:** patch.
