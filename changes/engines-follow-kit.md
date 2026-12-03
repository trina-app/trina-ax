- Linux servers now update their AI engines (Claude Code, Codex) with the app: every update installs the versions the
  release was tested with, checks each one before anything switches, switches at the same quiet moment as the app, and
  puts the engines back when the app goes back. A failed engine never stops the app update. Admin › System › Diagnostics
  shows the new row **AI engine update**, and `sudo mycel-ctl status` an `engines:` line. An engine you installed from
  your own file stays as it is. A release that moves an engine version is a root update: with automatic updates off,
  run `sudo mycel-ctl update` to get it.
- Update failures and roll-backs now reach the hosting service's error reports (servers that send reports only; fixed
  codes, no versions, addresses or paths).
