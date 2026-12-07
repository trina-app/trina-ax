# After outside content, folder access shows its card and auto mode keeps approving its own-file kinds

- Date: 2026-12-07
- Status: accepted
- Supersedes: the "after other people's words came in, the admin's own message must name the folder and the person"
  rule of [Admins change a team folder's access by asking the AI](20261116-team-folder-ai-and-ask.md) for a turn in the
  admin's own app; the "An `auto-if` kind also needs a chat that read nothing from outside" line of
  [Auto mode](20261125-auto-mode.md)
- Branch: fix/loosen-outside-gates (the owner: Trina does what Claude Code would do; Claude Code parity audit of
  origin/dev, 2026-12-07)

- **Ask:** the owner wants Trina to stop blocking what Claude Code simply does. Two gates still refused or asked only
  because the chat had read something from outside (a web page, a file someone else wrote, the screen, a room).
- **Rule 1, folder access shows its card.** `change_folder_access` no longer refuses with "name the folder and the
  person in your own message" after outside content. In a turn in the admin's own app (web, desktop, phone) the normal
  confirm card asks: it names the folder, who gains and loses access and how many people open it before and after, with
  the room line when a room was read. The card is the safeguard, as Claude Code's permission prompt is after a web read.
  The admin's own "Always allow" for `folder_access` is final there (Rule A), as before.
- **Kept for folder access:** the refusal in a shared chat with a guest among its people; and the "name both in your
  own message" rule where nobody sees a card: a scheduled run with outside content (also under Always, security review
  of batch 5) and a turn outside the live apps (Slack) without Always. Members still get "Ask an admin"; a hidden folder
  still answers like a missing one; the yes is still bound to the plan.
- **Rule 2, auto mode after outside content.** `autoHere` no longer drops the `auto-if` kinds (`save_wider`,
  `move_files`, `skill_files`) once the chat read a site, a connection, the browser or a file someone else wrote. Each
  call still passes its own floor (`floorFree`: only the person's own files or skills as sources, and the target is
  open only to teammates, never guests or outsiders; nobody loses access). Such a call can still make a file visible
  to more teammates, exactly as it could without the read; content from outside cannot take anything to a guest or
  outside the team through these kinds. Claude Code's auto mode likewise keeps reviewing each action after a web
  read instead of switching itself off.
- **Kept for auto mode:** other people's words in the chat (other authors, a room read, a quote) still stop every kind;
  a guest, a confidential chat, a scheduled run, Slack and a draft still have no auto mode; every floor kind asks.
- **Why it is safe:** the auto mode plan's security review (docs/AGENTS/plan/20261123-0420-auto-mode.md "Security
  review") fixed the 12-hour keep, the move floor's real name, the `auto` kinds after a room read, the many-items card
  and the bulk rename. None of those rests on the outside read rule; the outside rule was a design choice of the plan
  (section 11), not a fix. The room rule, which the review did tighten, stays.
- **Tests:** `tests/unit/c-folder-access-tool.test.ts` (after a file someone else wrote and a room read, an ask that does
  not name them shows the card; a web page read alone shows the card; kept: a scheduled run with outside content under Always, and without it, and a guest in a shared chat refuse, with M9's bare common word), `tests/unit/b-auto-mode.test.ts` (an `auto-if`
  kind goes after an outside read with its floor free, and asks when the floor is not free).
- **Version impact:** patch. Two refusals become the normal card or auto-mode path; no setting, API or migration.
