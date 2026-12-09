# A coding chat runs on Local Claude Code only: one Claude in the picker, Auto-edit by default, a compact model list

- Date: 2026-12-09
- Status: accepted
- Supersedes: for a coding chat only, the rail and the Local Claude Code mark of
  [20261208-engine-picker-t3-style](20261208-engine-picker-t3-style.md); for a new Local Claude Code chat, Ask as the
  default mode of [20261208-dev-mode-local-claude](20261208-dev-mode-local-claude.md); "Show more past six" where the
  engine marks its older models
- Branch: feat/coding-chat-local-claude. Plan:
  [20261209-0229-coding-chat-local-claude.md](../AGENTS/plan/20261209-0229-coding-chat-local-claude.md)
- Owner, 2026-12-09: "harusnya kalo ngoding ya pake claude code local, ga di kasih pilihan claude team server karna
  lebih proper claude local full tool"

- **Ask:** in a chat linked to a folder the picker's rail showed two near-identical Claude marks (the server's Claude
  and Local Claude Code, Claude's mark with a laptop badge). People could not tell which to use; for code the local one
  is the right one (its full tools in the folder).
- **Rule, a coding chat:** the person's own private chat in a desktop app that runs Local Claude Code
  (`localEngineHere`), with Local Claude Code switched on for them and a folder linked to the chat on this computer (the
  app's folder chip names one). There:
  - the rail leaves out the server's Claude Code; Local Claude Code is its only Claude, shown with Claude's plain mark.
    Codex and the API engine stay when the admin turned them on;
  - a chat whose engine is still `claude-code` (or none) shows as Local Claude Code and is switched to it (PATCH
    /api/chats/:id) just before its next send. Its model is kept when Local Claude Code lists it, else its default; the
    level stays the chat's;
  - a new chat in the desktop app whose project has a folder linked on this computer starts as Local Claude Code (the
    app's optional `terminalChat.projectLinked(projectId)`, yes or no only; an app without it: as before). A new chat
    on Home has no folder yet and starts as before.
- **Rule, admin off:** Local Claude Code off (not in GET /api/engines `local`): nothing changes, the server's Claude.
- **Rule, where it cannot run:** a Local Claude Code chat opened in a browser, on a phone, in an older desktop app or
  after it stopped being only mine, while Local Claude Code is on for the person: readable; the box holds the text with one line, "This chat runs on Local Claude
  Code, in the desktop app on the computer that has its folder. Continue it there, or pick another AI to go on here."
  (`devAgent.elsewhere`, every locale). It is never switched by itself; picking another engine is the person's choice.
- **Rule, the mode:** a chat with no mode set reads Auto-edit when it has no earlier Local Claude Code answer, Ask when
  it has one (the mode it had); its first Local Claude Code turn stores the mode it ran with, so it stays. A mode the
  person set stays. Auto-edit as before: edits inside the folder by their real path run (the app decides; checkpoints
  and Undo cover them), Bash, anything outside the folder, `.git` and `.claude` still ask.
- **Rule, the model list:** GET /api/engines marks Local Claude Code's earlier versions `older` (LOCAL_CLAUDE_MODELS);
  the picker lists the current ones (Opus, Sonnet, Fable, Haiku) and folds the older ones under "Show more", unless one
  is a favourite; searching lists all. An engine without the mark keeps "Show more" past six. The level stays the
  chat's, Medium when none.
- **Unchanged:** who may run Local Claude Code (chat/dev-agent.ts `devAgentOff`, admin/engine-choice.ts), the one
  Always rule, the pane versions (the new bridge call is optional, no version bump).
- **T3 Code, read in its source (MIT; behaviour only, our words and marks):** a started thread keeps its provider
  (`apps/web/src/components/ChatView.logic.ts` deriveLockedProvider, 912-937, used at `ChatView.tsx` 1535); older
  models sit behind a "Show more" row (`apps/web/src/components/chat/ModelPickerContent.tsx` 740-760 and 802-808, the
  label at 1155-1161); its default runtime mode is `full-access` (`packages/contracts/src/providerPolicy.ts` 25-32).
  We keep Auto-edit, one step below, as the owner asked: Bash keeps its card.
- **Why:** one Claude where code is written, the one with its full tools in the folder, and no question to answer
  before the first message.
- **Left out:** a coding chat without a folder linked (it asks for one on its first run, as before); Codex locally.
- **Tests:** `tests/unit/b-dev-agent-turn.test.ts` (the mode default, kept, an old chat's Ask),
  `tests/unit/b-engine-picker-t3.test.ts` (`older`), `web/test/unit/coding-chat.test.tsx` (engines, choice, compact
  list, plain mark, the elsewhere line, the bridge hooks), `tests/unit/e-terminal*.test.ts` (the bridge channel).
- **Version impact:** minor (a coding chat's engine and a new chat's mode default change; additive API field and an
  optional bridge call).
