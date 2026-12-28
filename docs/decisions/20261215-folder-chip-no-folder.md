# With no folder linked, the chat header shows a quiet "Link folder" chip

- Date: 2026-12-15
- Status: accepted
- Supersedes: the no-folder part of [20261212-folder-chip-when-needed](20261212-folder-chip-when-needed.md) ("hidden,
  the no-folder state included"; "linking a folder is the run card's question")
- Branch: fix/folder-chip-no-folder (QA walk of dev after #1514; plan
  [20261215-1328-folder-chip-no-folder](../AGENTS/plan/20261215-1328-folder-chip-no-folder.md))

- **Ask:** since [20261215-chat-any-folder](20261215-chat-any-folder.md) nothing asks for a folder, and the chip hid with
  no folder, so a person had no way in from the chat to link one (QA used View › Folder and Running Programs…).
- **Rule, the chip:** in the desktop app, a chat with no folder linked that can link one (`canLink`), with nothing
  running and nothing waiting, shows the folder icon and "Link folder" (폴더 연결, 6 languages); a press opens the same
  folder panel. A narrow header (`compact`) shows the icon only. With a folder linked the chip keeps the 12-12 rule
  (only while running, a dot, or GitHub mode). The web page in a browser shows nothing, as before. No bridge change.
- **Rule, the panel:** its no-folder line says the AI works across the whole computer for now, and that linking keeps
  this chat's (project's) work in one place, shared with the people in it. While the first link's question ("Send N
  files to the team's … folder?") waits, the sync's "syncs from the next run" line is not shown beside it.
- **Rule, the AI's text:** a command that needs approval asks on a card in this chat; the AI says the app will show a
  card there and never tells the person to watch for a window on their computer (`TERMINAL_RUN_RULES`, terminal_files'
  description). With no folder linked it never calls any folder (one named after the app, a team folder) the chat's work
  folder.
- **Kept, "Synced" in the first-link question:** the path names a real folder in the team's files. The server names a
  new one in the person's language (`server/src/sync/chat-folder.ts` `SYNCED_DIR_NAMES`: 동기화, Synced, 同期 …) from
  `users.locale` or the team's default; one made before keeps its name. The question shows that real name, so the person
  finds the folder by it in Files; a different word only in this question would point at a folder Files does not show.
- **Why:** the owner's lean-UI rule holds: one quiet chip, no new buttons, and only where nothing else offers the way in.
- **Tests:** `web/test/unit/folder-chip-open.test.tsx`, `tests/unit/b-chat-folder-prompt.test.ts`,
  `desktop/e2e/terminal.spec.ts`.
- **Version impact:** patch (one quiet header control and wording; no protocol or data change).
