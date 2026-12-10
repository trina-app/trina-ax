# Trina AX MCP input and refusal words; Chrome setup names the files it changed

Status: done
Version impact: patch (wording of connector errors and the Chrome setup's output and exit code; the Chrome extension
version moves to 0.10.6 because the setup program is built with it; no store submission in this PR)

## Goal

Audit E items 52, 83, 84, 55 and 86 (2026-12-02):
1. A wrong input to a Trina AX MCP tool says which field is wrong ("file_path is required", "\"path\" is not a field
   of this tool") and what the tool takes, instead of "Invalid tool input." The other tools' name for the same
   argument is taken: `path` for `file_path` on read/write/edit, `file_path` for `path` on the link and upload tools,
   `room_id` for `room` on the room tools (only when the real name is not sent too).
2. A member who calls an owner/admin tool (people_list, groups_*) is told only owners and admins can use it, not to
   "reconnect with the required scope". A missing box names the box on the consent page ("Write files",
   "Read conversations", "Write in conversations").
3. A save refused because the session read something fewer people may see names what was read (by path, a room by
   its server name) and, when it is one file place, offers it as the place to save.
4. Chrome standalone setup (`install.sh` → `trina-chrome install`): every step prints the file it changed (Claude Code
   `~/.claude.json` or `$CLAUDE_CONFIG_DIR/.claude.json`, Codex `~/.codex/config.toml` or `$CODEX_HOME/config.toml`
   with "from CODEX_HOME", the Claude desktop file, each browser's helper manifest); `--only claude|codex|claude-desktop`
   (commas for several) leaves the other apps alone; uninstall names the same files.
5. Setup that finds no Chrome/Edge/Brave, or no profile with the extension, ends with "Not finished: install …, then run
   this same command again." and exit 1 instead of "Done" and exit 0.

## Scope

- server/src/connectors/remote-mcp/input.ts (new), tools.ts, rooms.ts, upload.ts, upload-link.ts, download-link.ts,
  groups.ts.
- chrome-extension/local/src/install.ts, main.ts, local/build.ts (script header), build.ts version bump.
- Tests: remote-mcp-input, remote-mcp-tools, chrome-local-install.

## Not in scope

- The /chrome page and store wording (wait for the store review).
- The website items (53, 54, 85, 88, 89, 90) are in the trina-ax-website repo.
