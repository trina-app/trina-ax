# One Undo under the answer; the file line shows each file's last state

- Date: 2026-12-02
- Status: accepted
- Supersedes: in part [20261201-undo-not-cards.md](20261201-undo-not-cards.md) (Undo only on the step row)
- Branch: wip/p1-d (AI chat P1 audit A #4, plan docs/AGENTS/plan/20261202-1128-ai-chat-p1-cards.md item 4)

- **Ask:** after "make a file, rename it, delete it" the AI said "use Undo under this answer", but the only Undo sat at
  the right of a row inside the folded step list; after Undo the answer still read "I moved it to the trash" and the
  file line said "Created audit-a-note-v2.txt" for a file in the trash.
- **Rule:** an answer that did something the app can take back (a memory, one of the person's own skills, items put in
  the trash) shows one Undo under it, next to copy and share, in sight on older answers and on a phone too. It takes
  back every such step, newest first, each through the routes the person already has. With one such step it is the
  only Undo button (the step row then says only "Undone" once it is). With several, it reads "Undo all" and each row
  keeps its own Undo, so one can go back alone. Posted, shared and scheduled cards keep their own Undo, Pause and
  Delete: they are already in sight and name what they undo.
- **Rule:** once everything is back the answer says "Undone" under it. The AI's text is not changed. The app records
  the undone steps on the steps (`Step.undone`, POST /api/chats/:id/messages/:messageId/undone, the asker only), so it
  holds after a reload and in the person's other windows.
- **Rule:** the file line shows each file as the answer left it: a rename or a move names the new place (a moved
  folder takes the answer's files in it along), a move to the trash reads "In trash" with no link and is counted
  apart (`FileChangeSummary.saved[].trashId`), a restore in the same answer or the answer's Undo puts it back to how it
  read before, and a file deleted for good leaves the list.
- **Rule:** the AI is told "Undo under your answer" wherever its tools mention Undo for these kinds.
- **Left out:** undo of a save, rename or move itself (no record to take them back yet), and changing the AI's words.
- **Tests:** `web/test/unit/answer-undo.test.tsx`, `web/test/unit/file-summary.test.tsx`,
  `tests/unit/file-summary-final-state.test.ts`.
- **Version impact:** minor (new optional fields `Step.undone` and `FileChangeSummary.saved[].trashId`, a new route).
