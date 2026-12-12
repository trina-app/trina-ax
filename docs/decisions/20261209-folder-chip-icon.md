# The folder chip is one icon until a folder is linked; the folder panel says what linking does and who sees the files

- Date: 2026-12-09
- Status: accepted (the panel's rules apply to the folder panel as it was before [20261208-folder-side-panel](20261208-folder-side-panel.md): [20261209-remove-local-claude-code](20261209-remove-local-claude-code.md); the chip shows only when it matters and has no no-folder state since [20261212-folder-chip-when-needed](20261212-folder-chip-when-needed.md))
- Supersedes: none (narrows the chip of [20261206-chat-folder-first](20261206-chat-folder-first.md) and the sections of
  [20261208-folder-side-panel](20261208-folder-side-panel.md))
- Branch: fix/folder-chip-icon (plan: [docs/AGENTS/plan/20261209-0153-folder-chip-icon.md](../AGENTS/plan/20261209-0153-folder-chip-icon.md); the owner Dion, 2026-12-09)

- **Ask:** in a shared project chat the header showed "폴더 고르기". The owner: "공유 프로젝트에서도 내 로컬 폴더를 고를 수
  있네? 그럼 어케 되는거야? 글고 폴더 고르기 글은 없애고 내 로컬 폴더를 연결한다는 느낌의 아이콘만 두는게 어때". On the
  panel of a chat with no folder: "실행중인 프로그램이 없어요는 무슨 말이지".
- **How it works (unchanged, for the record):** a folder is linked to the chat's project on this computer (the desktop
  app's `terminal.json`, key team + project, `desktop/src/main/terminal.ts` `projectKey`, `setProjectFolder`); each
  person links on their own computer. A project has one synced team folder (`sync_roots`, one row per project,
  `server/src/sync/service.ts` `link`), so every member's linked folder syncs with the same project folder: their
  changes reach it, and everyone's changes come down to each linked folder. A chat with no project syncs a folder of its
  own (`users/<creator>/Synced/…`, or `shared/…` for a chat shared by name; [20261205-folder-sync-solo](20261205-folder-sync-solo.md)).
- **Rule, the chip:** no folder linked: one icon (lucide `FolderSymlink`), no words; its tooltip and name are
  "Link a folder on this computer" (ko "내 컴퓨터 폴더 연결"). Linked: the same icon and the folder's name. The count of
  programs the AI left running and the dot stay.
- **Rule, the panel with no folder:** one plain line under the folder rows says what linking does: the AI makes and
  edits files in that folder, and they can sync with the project's team folder, where the project's members see them (a
  chat of its own: this chat's folder, where the people in the chat see them). The button reads like the chip's
  tooltip ("Link a folder on this computer"). No new card.
- **Rule, the first link's question:** one line under it: "Everyone who can open that team folder sees these files."
- **Rule, Running:** a chat's panel shows the section only when the AI left programs running, headed "Programs the AI
  left running" (ko "AI가 켜 둔 프로그램"), each with Stop. The app menu's view (every chat's programs) keeps "Nothing is
  running." under it.
- **Why:** a text button in the header read as a menu nobody understood; people in a shared project did not know that
  a linked folder's files reach the project's members. An empty "Running" line described nothing the person did.
- **Left out:** a separate card or confirmation before the first link (the owner prefers lean UI); the web app (no chip
  there: the chip needs the desktop app).
- **Tests:** `web/test/unit/folder-chip-open.test.tsx`, `desktop/e2e/terminal.spec.ts`,
  `desktop/e2e/folder-side-panel.spec.ts`, `desktop/e2e/folder-sync.spec.ts`.
- **Version impact:** patch, wording and a smaller chip in an existing header and panel; no protocol or data change.
