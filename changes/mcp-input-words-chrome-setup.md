- Trina AX MCP: a wrong tool input now says which field is wrong and what the tool takes; `path` and `file_path`,
  and `room_id` and `room`, are taken for each other.
- Trina AX MCP: a member who calls a tool for owners and admins is told so, instead of being asked to reconnect; a
  refused save names what was read and where it can be saved instead.
- Trina AX in Chrome setup (Mac): each step names the settings file it changed (Codex's in `CODEX_HOME` when that is
  set), `--only claude`, `--only codex` or `--only claude-desktop` sets up just that app, and setup ends with an error
  when no browser with the extension is found.
