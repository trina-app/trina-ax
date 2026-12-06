- On a Linux team server whose dev environment runs commands as their own account, a tool installed with `pip install`
  or `uv tool install` now runs in the next command (it failed with "Permission denied"), and a dev server now sees
  the files Trina saves while it runs (it answered "not found").
