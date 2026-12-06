- Folder sync on Windows: small files (under about 600 bytes, such as `package.json` or `index.html`) now sync. They were
  taken for OneDrive online-only files and skipped. Online-only files are now told by their Windows file attributes.
- Folder sync on Windows: a program running in a terminal tab now holds received code until it stops, as on a Mac. The
  check never saw a running program on Windows.
- Folder sync: a file whose name Windows can't use (`< > : " | ? *`, a name ending in a dot or a space, `CON`, `NUL`, …)
  or that team files don't take (a name starting with a space, for example) is no longer sent from any computer. The
  pane lists it with a line asking you to rename it, and every other file syncs. One such name stopped the whole send
  before. A team file that already has such a name stays on the team and in its history.
- Folder sync: a changed file that another program holds locked is now listed on the pane and counted as not sent yet.
  It is sent at a later run, as before.
- Folder sync: a first sync of a folder with thousands of small files no longer stops with "Didn't sync".
