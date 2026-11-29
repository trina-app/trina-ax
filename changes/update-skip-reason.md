- Linux servers: when an automatic update does not install a newer version, it now says why. Each check of the app's
  hourly updater and of the root update timer leaves one line with its time and reason (outside the update window,
  already up to date, needs root, not this server's turn yet, on hold after a failed try, the release feed could not be
  read, an install that failed …) in the server log, in **Admin › System › Updates** and in `sudo mycel-ctl status`.
