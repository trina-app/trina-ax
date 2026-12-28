# Chat folder follow-ups after "a chat with no folder runs in the home folder"

- Date (UTC): 2026-12-15 13:28
- Branch: `fix/folder-chip-no-folder`
- Status: done
- Where: web chat header (`web/src/components/chat/FolderChip.tsx`), desktop folder panel (`desktop/src/ui/terminal.ts`,
  `desktop/src/common/i18n.ts`), the AI's terminal text (`server/src/chat/prompt.ts`, `shared/src/terminal-tools.ts`).
  Why: QA walk of dev after #1514 (docs/decisions/20261215-chat-any-folder.md) (see docs/REPOSITORY-RULES.md)
- Version impact: patch (one quiet header control comes back and some wording changes; no protocol or data change)

## Goal

#1514 removed the run card's folder question, so with no folder linked a person had no visible way to link one (QA
used View › Folder and Running Programs…). Fix that and the texts QA found around it.

## Scope

In:
1. The folder chip shows in the desktop app when no folder is linked and the chat can link one: the folder icon and
   "Link folder", a press opens the same folder panel. The web in a browser stays as it is. Header comment updated.
2. The folder panel's no-folder line in plain words, 6 languages: the AI works across the computer now; link a folder
   to keep this chat's work in one place and share it with the people in it.
3. The first-link question in the panel no longer shows the sync's "syncs from the next run" line beside it.
4. "Synced" in the first-link question: a real folder name in the team's files (the server names it in the person's
   language; an older one keeps its name). Not relabelled: the person opens that folder by that name in Files.
5. The AI's text: a command that needs approval shows a card in this chat (no window on the computer); with no folder
   linked, it does not name a work folder for the chat.

Out: renaming server folders; changing what asks; GitHub mode.

## Steps

1. FolderChip + its unit test; web i18n key in 6 languages.
2. Desktop i18n `panel.whatChat` / `panel.whatProject`; panel hides the waiting line while the first-link question shows.
3. prompt.ts / terminal-tools.ts lines + `tests/unit/b-chat-folder-prompt.test.ts`.
4. Decision file 20261215-folder-chip-no-folder.md; mark the no-folder part of 20261212-folder-chip-when-needed.md
   superseded and point to it from 20261215-chat-any-folder.md; changes/ file.

## Decisions

- The no-folder chip is the "Link a folder" entry the 12-12 decision dropped because the run card asked then; since
  12-15 the run card never asks, so the chip is the only header entry.
