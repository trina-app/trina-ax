# The chat header's folder chip shows only while a program runs, something needs the person, or the chat is in GitHub mode

- Date: 2026-12-12
- Status: accepted (its no-folder part superseded by [20261215-folder-chip-no-folder](20261215-folder-chip-no-folder.md): with no folder linked the chip shows "Link folder")
- Supersedes: none (narrows the chip of [20261209-folder-chip-icon](20261209-folder-chip-icon.md))
- Branch: fix/folder-chip-when-needed (plan: [docs/AGENTS/plan/20261212-1535-folder-chip-when-needed.md](../AGENTS/plan/20261212-1535-folder-chip-when-needed.md); UX pick delegated by the owner Dion, 2026-12-12, with a UX reviewer)

- **Ask:** non-developer members were confused by an always-on "📁 Trina" chip in the chat header (and by a bare folder
  icon in chats with no folder). They did not know what it was or why it was there.
- **Rule:** the chip (`web/src/components/chat/FolderChip.tsx`) shows only when
  - a program the AI started is running (`running > 0`, the count on the chip), or
  - something needs the person (`dot`: the folder is gone, sync stopped for a reason, a first-link question waits, a run
    waits for input), or
  - the chat is in GitHub mode (`github: true`, new optional field of `DesktopFolderChip`, set by the desktop app's
    `chip()` for a GitHub-mode folder on this computer).

  Otherwise it is hidden, the no-folder state included: the "Link a folder on this computer" chip and its string are gone
  in all six languages. When shown it looks as before (the icon, the folder's name, the count, the dot).
- **Where the rest went:** linking a folder is the run card's "Which folder should Trina work in?" question when the AI
  needs one. Change and Unlink while nothing runs are in the app menu's View › "Folder and Running Programs…" (its folder
  panel is unchanged).
- **Layout:** the chip is the first of the header's controls, right after the title, so the title gives way when it
  appears and the buttons after it (project room, Share, browser) do not move.
- **Compatibility:** an older desktop app sends no `github`; no field means not GitHub, so its GitHub-mode chats show the
  chip only while running or with a dot. No bridge version change.
- **Limits:** GitHub mode is known on a computer only after one sync there (the desktop app learns it from the server
  at a sync, `howSynced`); before that a GitHub-mode chat's chip shows only while running or with a dot. The folder
  panel opened from the chip stays open when the chip disappears (a program stopped, the dot cleared); its Close and Esc
  still close it.
- **Why:** a control that is always there but rarely needed reads as noise to people who never use the terminal; the
  chip earns its place only when there is something to see or do.
- **Left out:** a header entry to link a folder while idle (the run card asks when it matters); a change to the folder
  panel itself.
- **Tests:** `web/test/unit/folder-chip-open.test.tsx` (hidden, running, dot, GitHub),
  `tests/unit/e-folder-sync-github-bar.test.ts` (`chip().github`), `desktop/e2e/terminal.spec.ts`,
  `desktop/e2e/folder-sync.spec.ts`.
- **Version impact:** patch, one header control shows less often; an optional bridge field, no protocol or data change.
