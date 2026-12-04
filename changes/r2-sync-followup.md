- Folder sync: a synced subfolder that is missing from the disk for a week (renamed or removed outside the app) is
  removed with its hidden history; a project keeps at most twice its synced-subfolder limit, missing ones included.
  A folder larger than its history limit no longer re-reads its files or cleans up on every receive.
