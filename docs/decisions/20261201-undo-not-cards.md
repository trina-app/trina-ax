# Undoable steps run at once and offer Undo; a card only where undo cannot help

- Date: 2026-12-01
- Status: accepted (the memory and personal-skill copy checks are superseded by [20261207-memory-no-provenance-gate](20261207-memory-no-provenance-gate.md))
- Supersedes: in part [20261123-do-then-undo.md](20261123-do-then-undo.md) (a schedule's own-words rule; a stop
  share asked unless the message named it), [20261123-ask-registry-findings.md](20261123-ask-registry-findings.md)
  (the kept exceptions for stopping a share and the big download card), [20261122-auto-memory.md](20261122-auto-memory.md)
  (the remember card after outside content, the caps per answer and per day),
  [20261125-auto-personal-skills.md](20261125-auto-personal-skills.md) (the card for a personal skill the AI did not
  make), [20261126-shared-chat-everything.md](20261126-shared-chat-everything.md) (the delete card in a shared chat
  nobody else wrote in), [20261121-ai-scratch-files.md](20261121-ai-scratch-files.md) (the keep-or-move card),
  [20261117-new-skill-one-card.md](20261117-new-skill-one-card.md) (asking for a new skill's name)
- Branch: fix/undo-not-cards (the owner-approved Claude Code parity audit of 2026-12-01, Batch 2, rows B3, B4, B5, B6,
  B7, B9 and B11)

- **Ask:** behave like Claude Code. Keep only team permissions, secrets out of logs, and the pauses Claude has itself:
  paying, sending money, deleting for good, posting or sending as the person. The audit found cards in front of steps
  the person can undo, and each card ended the turn.
- **Rule:** a step the person can take back runs at once and shows how to undo it, on its step or in the answer. A
  card stays only where undo cannot help or where it protects someone else.
  - **Delete to the trash** (`delete_files`): no card. The step has Undo, which restores every item from the trash
    (`Step.trashed`, web `TrashUndo`), and the answer says until when Files › Trash keeps them. A card stays for a
    delete nobody can bring back (a guest's own folder) and in a chat another person wrote in (or a shared chat that read
    rooms). A room read in the person's own chat is their own reading and asks nothing (decision 20261201-no-taint-cards).
  - **Stop sharing** (`stop_sharing`, the stop and remove part of `share_folder`): no card. The share card already has
    Undo.
  - **Skills:** the person's own skills (`users/<id>/skills`) and a project's skills save, change, move and go to the
    trash with no card. The step's Undo, or the file history, takes it back. The AI picks a new skill's name and says
    it; it no longer asks. Team and group skills keep their card, because they change the AI of people outside the
    chat.
  - **Memory** (`remember`): no card and no count per answer or per day. No secret is kept. (The copy checks against tool output and
    other people's messages were removed by [20261207-memory-no-provenance-gate](20261207-memory-no-provenance-gate.md).) The step has Undo.
  - **Big download** (`save_url`): no card. The disk guard stays as a plain error.
  - **Many new files** (box shell in a project folder): no card. Below 5,000 new files or 1 GB in one answer they stay
    where the command made them. Past that they move to `$TRINA_WORK` with a note. This is a plain size limit.
  - **Many moves or renames** (`move_files`, `rename_files`): the "more than 3 in one answer" card is gone, because a
    move is undone by moving it back. The card for a change of who can see a file stays (audit B2).
  - **Scheduled tasks** (`schedule_create`): made at once, with Pause and Delete on the step, and its runs send and post
    nothing. The card shows only when the runs may send or post as the person (a connection the task sends to, a pinned
    recipient, or the person's Always for posts or shares), post where a guest reads, put content in a save folder or
    read rooms for it, or open an address the person did not type. That card now offers Always (kind
    `schedule_create`). The earlier test of the person's own words ("every Monday", "tomorrow at 8") is gone; it was
    phrase matching.
  - The Always kinds `remember`, `big_download` and `bulk_files` are gone with their cards. An older Always row of
    theirs is ignored.
- **Why:** each of these cards asked about something the person can take back in one press, and each one ended the
  turn. In the baseline, 7 of the 25 tasks stopped on such a card.
- **Left out:** the generic card wait inside the call (A1/A2), room-read taint (B1), the wider-audience card (B2), and the
  explicit-place and explicit-send matching (B13). Other branches have these.
- **Tests:** `ai-delete-files`, `undo-not-cards`, `ai-scratch-files`, `save-url`, `b-stop-sharing`,
  `auto-personal-skills`, `auto-memory`, `ask-less-explicit-save`, `do-then-undo`, `ask-registry`, `b-auto-mode`,
  `b-always-allow`.
- **Version impact:** minor. Trina does more without asking.
