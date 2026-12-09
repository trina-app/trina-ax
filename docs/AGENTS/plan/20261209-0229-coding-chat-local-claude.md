# A coding chat runs on Local Claude Code only, with one Claude in the picker

- Date (UTC): 2026-12-09 02:29
- Branch: `feat/coding-chat-local-claude`
- Status: done
- Where: web/ (picker, chat page, new-chat box), server/src/chat/dev-agent.ts (mode default), desktop/ (one optional
  bridge call). Why: the picker and the per-chat mode live there (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a coding chat's engine and its mode default change; an additive bridge call and API field)

## Goal

Owner, 2026-12-09: "harusnya kalo ngoding ya pake claude code local, ga di kasih pilihan claude team server karna lebih
proper claude local full tool". Today a chat with a linked folder in the desktop app shows two look-alike Claude marks
in the picker's rail (the server's Claude and Local Claude Code with a laptop badge). A coding chat should feel like
T3 Code from the start: one Claude, the local one, edits allowed in the folder.

## Scope

In:
1. A coding chat = `localEngineHere` (own private chat, desktop app that runs Local Claude Code) + the folder chip names
   a linked folder (desktop `terminalChat.chip().name`). There the rail leaves out the server's Claude (`claude-code`);
   its only Claude is Local Claude Code with the plain Claude mark. Codex and the API engine stay.
2. A coding chat still on `claude-code` (or none) shows as Local Claude Code and is switched (PATCH) on its next send;
   the model is kept when Local Claude Code lists it, else its default.
3. A new chat in the desktop app whose project has a folder linked on this computer starts as Local Claude Code (new
   optional bridge call `terminalChat.projectLinked(projectId)`; an older app: as today).
4. Local Claude Code off (admin): nothing changes.
5. A Local Claude Code chat opened where it cannot run (web, phone, an older desktop app): one plain line in the
   composer, "continues in the desktop app on the computer with the folder", all five locales; readable; never switched.
6. New Local Claude Code chats default to Auto-edit: a chat with no stored mode and no earlier Local Claude Code answer
   reads Auto-edit and keeps it from its first turn; existing chats keep Ask.
7. Compact model list: current models first, older ones under "Show more" (an `older` flag on GET /api/engines models,
   like T3's legacy section). Reasoning stays the chat's level, Medium by default.

Out: changing who may run Local Claude Code (devAgentOff, engine-choice stay as they are); pane version bumps; Codex
locally.

## Steps

1. Plan (this file).
2. shared: `older?: true` on engine models; desktop bridge type `projectLinked?`.
3. server: `localClaudeModels` passes `older`; `devAgentSettings` default for a new chat; pin the mode on the first turn.
4. desktop: `TerminalHost.projectLinked`, IPC, preload.
5. web: `codingChat` in Chat.tsx (rail filter, effective choice, switch on send), NewChatComposer default, the
   can't-run line, EngineMark without the badge in a coding chat, ModelPicker's compact list.
6. i18n keys (ko, en, ja, id, zh or whatever the app has), decision file, changes file, tests.

## Decisions

`docs/decisions/20261209-coding-chat-local-claude.md`. Changes for coding chats only:
[20261208-engine-picker-t3-style](../../decisions/20261208-engine-picker-t3-style.md) (rail, mark, "Show more past six")
and [20261208-dev-mode-local-claude](../../decisions/20261208-dev-mode-local-claude.md) (Ask as default mode).

## Risks

No migration. Server checks stay authoritative (devAgentOff). Auto-edit is decided in the app by the real path; Bash and
outside the folder still ask. The one-Always rule and pane versions untouched. Five locales (check:i18n). Phone: the
can't-run line wraps.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`; tests/unit b-dev-agent-turn,
b-engine-picker-t3, engine-choice, b-one-always-allow, windows-cadence, i18n-still-english, e-browser-tools,
ask-registry; web/test/unit model-picker and a new coding-chat test; desktop e2e if a desktop file changes.

## Result

Built as planned. A coding chat is detected from the folder chip (`useChatFolderLinked`), a new chat's project from the
new optional `terminalChat.projectLinked` (desktop main/terminal.ts, yes or no only). The mode default is decided on read
(no row: Auto-edit unless the chat has an earlier Local Claude Code answer) and stored at the chat's first Local Claude
Code turn, so existing chats keep Ask and no migration is needed. Beyond the plan: the web mock server mirrors the new
mode default and `older` marks; `local-claude.spec.ts` expected "허용함" though dev's word is "허용했어요" since #1277
(fixed here); the elsewhere line shows only while Local Claude Code is on for the person (admin off: as before). PR: see
the branch's PR into dev.
