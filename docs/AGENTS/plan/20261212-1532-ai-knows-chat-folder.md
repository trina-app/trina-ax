# The AI knows the chat's folder on this computer (the folder chip)

- Date (UTC): 2026-12-12 15:32
- Branch: `fix/ai-knows-chat-folder`
- Status: in progress
- Where: server/src/chat (prompt, turn), desktop/src/main/terminal.ts (turn-start report), shared/src/api/browser-app.ts,
  web/src/components/chat/FolderChip.tsx and the locales. Why: the chip says a folder is linked and the AI said there was
  none (see docs/REPOSITORY-RULES.md)
- Version impact: patch (a fix: the AI is told a fact it lacked, and a clearer tooltip; no new feature or API break)

## Goal

The owner (2026-12-12, desktop app) saw the chip "📁 Trina" in a chat's header, asked the AI "야 이 채팅에 폴더가 연결되어있어서
너가 본거야?" and got "아니요, 이 채팅에 따로 연결된 폴더는 없어요." The prompt (`chat/prompt.ts` folderSyncLines,
TERMINAL_RUN_RULES) never names the chat's folder on the computer, or says whether there is one. After this the AI knows,
and the chip's tooltip says what the folder is for.

## Scope

In:
- The desktop app's turn-start report (TERMINAL_TURN_CALL, already sent with the folder's name in Auto mode) carries the
  folder's name in every mode, plus `chatFolder: 'linked' | 'none' | 'missing'` for the chat on screen. Still the name
  only, never the path (20261206-chat-folder-first.md).
- The server asks for that report on every turn where the terminal tools are offered (an app of
  TERMINAL_BRIDGE_VERSION_AUTO on an open WebSocket), not only on a turn that may run in Auto; Auto's decision reads the
  same report as before.
- One prompt line (`chatFolderLine`): linked: the name (plainName), on the person's computer, terminal runs start there,
  not a team-drive folder; none: no folder on this computer yet, the first run asks which one; missing: the linked
  folder is gone, the next run asks. Nothing when the app did not say (an older app outside Auto, a chat not on screen,
  no desktop app).
- The chip's tooltip and aria name: "이 컴퓨터에서 트리나가 작업하는 폴더: Trina" in every locale. Same size, no new buttons.

Out: telling the AI about the folder when the terminal tools are off (Slack, a guest, a restricted run); remotes.

## Steps

1. shared: `TerminalTurnReport.chatFolder` (optional).
2. desktop: `autoTurn` returns the folder and `chatFolder` in every mode.
3. server: `terminalReportWanted`, the report asked once at turn start, `chatFolder` on the turn, `chatFolderLine` in
   environmentSection next to TERMINAL_RUN_RULES.
4. web: `chat.folder.tip` in all locales.
5. Tests: prompt line (linked / none / missing / no desktop), autoTurn in ask mode.

## Decisions

None new; follows 20261206-chat-folder-first.md and 20261209-folder-chip-icon.md (name only, never the path).

## Risks

- The turn waits up to TERMINAL_TURN_WAIT_MS (3 s) for the report on every terminal turn, not only Auto ones; the app
  answers from memory.
- The name is text a person chose: it goes through plainName (letters, digits, space, . _ -, 40 characters).

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit for prompt, terminal auto mode and the desktop terminal.

## Result

(filled in at the end)
