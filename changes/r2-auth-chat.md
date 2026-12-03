- Two-step sign-in: someone who knows only your password can no longer keep you out of the code step. Wrong codes now
  count per sign-in and per network. Your recovery codes always work, your authenticator code always works on a
  network where you entered it before (also when the attacker shares it), and a trusted device is not affected.
  The owners are still told when wrong codes pile up. A sign-in waiting at the code step now ends after 30 minutes or
  10 wrong codes, and a person keeps at most 5 such sign-ins per network (sign-ins elsewhere never end yours).
- Adding an authenticator app from a signed-in browser now asks for your password again (right after signing in at
  the code step it does not), so someone with only your open browser cannot put their own authenticator on your
  account. A code step left open for a while asks you to sign in again first.
- A device trusted to skip the code stops being trusted when your password or authenticator changes, also after a
  rollback to an older server version. Devices trusted before this version ask for the code once more.
- An owner's or admin's open window that starts needing the sign-in code (for example when someone connects Google
  data) is sent to the code step within a minute.
- Uploads refuse more Windows file types that run or connect on a double click: Remote Desktop files (.rdp),
  troubleshooting packs, saved searches and search connectors, App Installer files, pinned-site shortcuts, shell
  scraps, script components, Windows themes, Windows Sandbox files, update packages, Access programs and add-ins, Excel and PowerPoint
  add-ins, Excel web queries, data-link files and shell scripts that run on a double click (.ksh, .csh, .terminal,
  .tool, .desktop), Office add-in manifests, Citrix connection files and OneNote files.
