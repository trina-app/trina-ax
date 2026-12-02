- Security: a file or folder in the team folder is now used exactly where its permission was checked. A command in
  someone's dev environment could swap one of their own folders for a link to another group's or person's folder in
  the moment between the check and the use, and so list, copy, move, delete or write that other folder's files. Every
  read, listing, save, upload, copy, move and delete now walks the path from the team folder without following a link,
  so such a swap is refused. Nothing else changes for allowed and denied paths.
