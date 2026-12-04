- Folder sync: a synced subfolder that is missing from the disk for a week (renamed or removed outside the app) is
  removed with its hidden history; a project keeps at most twice its synced-subfolder limit, missing ones included.
  A folder larger than its history limit no longer re-reads its files or cleans up on every receive.
- Folder sync: a folder history that holds files the team has since deleted starts again from the team folder when
  that fits, instead of staying full. When the synced-subfolder limit is reached because of subfolders in the trash,
  the refusal says how many are there.
