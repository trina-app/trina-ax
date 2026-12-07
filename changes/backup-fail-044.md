- Backups work again on small disks. A backup asked for 2 GB free whatever its size, so on a hosted server's 5 GB disk
  every backup failed after an update. It now asks for the room this backup needs: the database, the team's data and a
  512 MB reserve (still at most 2 GB). A problem with the folder-history copies no longer fails the whole backup, and
  an error report now says why a backup failed (for example "not enough disk space").
