# A scheduled task posts without a card, but only to the rooms and people its card named

- Date: 2026-12-13
- Status: accepted
- Supersedes: in part [20261201-undo-not-cards.md](20261201-undo-not-cards.md) (a scheduled task's runs post only
  under the person's "Always allow"); the "never offered in a scheduled run" rule in `server/src/chat/post-to-room.ts`
- Branch: fix/scheduled-post-to-room (the owner, 2026-12-13: "everything must be doable through Trina", automatic
  messages to people too)

- **Ask:** "매일 아침 9시에 팀방에 오늘 할 일 올려줘" and "every Friday 5pm send Bob the weekly summary" must work from end to
  end. Before this change, the AI made such a task with no card. Its `quiet` runs post nothing, and in any other run
  `post_to_room` was not offered unless the person had "Always allow" on for room posts. The person thought the task
  would post, and it never did.
- **Rule:** `schedule_create` takes `post_to`, the rooms or teammates its runs post to (at most 5). They are found the
  way `post_to_room` finds them. A place that matches nothing, or matches several rooms or people, makes nothing, and
  the AI asks the user. A task with places always shows its card. The card has one more line, "실행할 때마다 묻지 않고
  여기에 올려요: …". A 1:1 chat is kept as its other person. On "만들기" the places are stored with the task
  (`schedules.post_places`, migration 712). The person's yes on that card is their standing yes for every run, the
  same way "Always allow" is, but only for those places. In a run, `post_to_room` is offered. A post to one of those
  places (that room, a thread in it, or the person's 1:1 chat, made on the first post when there is none) goes
  without a card, as under "Always allow": copies of the files, no view grant, and Undo/Delete on the step. A post to
  any other place is refused, and the AI is told which places it may use. A quiet task (made without its card) keeps
  no places.
- **Why:** the person's own ask that made the task is the consent, and they saw it on the card, like Claude Code's
  allow list. Prompt injection in a run can change what is posted (as under "Always allow" today) but not where it
  goes.
- **Review (#1450):** a task with places shows its card also under the Always for scheduled tasks unless the Always for room posts is on too; with a guest in a shared chat a run never posts own_words or files to a stored place; a guest is never a stored place.
- **Left out:** the places on the Scheduled page and in the Settings edit card (to change them, the task is made
  again; an edit keeps them); the "다시 확인" review card (a task with no card has no places).
- **Tests:** `tests/unit/scheduled-post-to-room.test.ts`.
- **Version impact:** minor (new behaviour, one additive migration).
