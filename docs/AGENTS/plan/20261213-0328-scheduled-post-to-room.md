# Scheduled tasks post to the rooms and people their card named

- Date (UTC): 2026-12-13 03:28
- Branch: `fix/scheduled-post-to-room`
- Status: done
- Where: server (`server/src/tools/schedules.ts`, `server/src/chat/post-to-room.ts`, `server/src/chat/shared-actions.ts`,
  `server/src/chat/explicit-send.ts`, `server/src/chat/schedules.ts`), one migration. Why: the AI's tools and the
  scheduler are server code (docs/REPOSITORY-RULES.md).
- Version impact: minor. A scheduled task can now post to a room or a teammate; one additive migration.

## Goal

The owner (2026-12-13): everything must be doable through Trina, automatic messages to people too. Today
"매일 아침 9시에 팀방에 오늘 할 일 올려줘" and "every Friday 5pm send Bob the weekly summary" do not work:

- The AI makes the task with no card (`madeWithoutCard`: nothing in it sends), so it is `quiet`, and a quiet run never
  posts. The AI is told "its runs send and post nothing", while the person thinks it will post.
- A task made on its card still posts nowhere: in a scheduled run `post_to_room` is not offered unless the person turned
  on "Always allow" for room posts (`actionOff` → 'schedule'), because nobody can answer the send card.
- A teammate with no 1:1 chat yet: the same.

The fix: the person's ask that made the task is their standing request. The places it posts to are named when the task is
made, shown on the schedule card, and stored with the task. Its runs post there without a card, and only there.

## Scope

In:

1. `schedule_create` takes `post_to`: the rooms or teammates its runs post to (a room name, `#name`, a room id, a
   teammate's name or `person:<id>`, at most 5). Each is found the way `post_to_room` finds it (`findRoom`,
   `findPeople`). If a name matches no room or person, or several, nothing is made and the AI gets the list to ask from.
2. A task with `post_to` always shows its card (it posts as the person). The card has one more line,
   "실행할 때마다 묻지 않고 여기에 올려요: #팀방, Bob Lee님과의 1:1 대화". The person's "만들기" is the consent. The places are
   stored as `schedules.post_places` (JSON `[{kind:'room'|'person', id}]`, migration 712).
3. In a run of that task, `post_to_room` is offered (`actionOff` lets it through when the run's task has places). A post
   whose room is one of the places, or whose person is one (their 1:1 chat, made now if there is none), goes without
   the card, as under "Always allow" (copies, no view grant, Undo/Delete on the step). Any other place is refused and the
   AI is told the places it may use. A page, a file or a message read in the run cannot change where it posts.
4. The `schedule_create` description tells the AI to name the places in `post_to` when the task posts or sends to
   people, so a task like that is no longer made quiet. The prompt pins are updated.

Out: showing the places on the Scheduled page (the card shows them; the run's step shows where each post went); editing
places in Settings (a task is made again to change them); the "다시 확인" review card (tasks with no card have no
places).

## Steps

1. Repro test `tests/unit/scheduled-post-to-room.test.ts` (before: no post in all three cases; the ask in a chat makes a
   quiet task).
2. Migration `712_g_schedule_post_places.sql`: `ALTER TABLE schedules ADD COLUMN post_places TEXT` (reader 1, additive).
3. `ScheduleApproval.postPlaces`, `Schedules.create` stores them.
4. `schedule_create`: `post_to` input, resolve, card line, store on yes; the result says where runs post.
5. `explicit-send.ts runPostPlaces(db, turnId)`; `actionOff(…, { schedulePosts })`; `post_to_room` `bySchedule`.
6. i18n for the card line (6 languages), `changes/scheduled-post-to-room.md`, a decision file, prompt pins.

## Decisions

`docs/decisions/20261213-scheduled-post-to-room.md`: a task's card names where its runs post, and that card's yes
is the consent for every run (like "Always allow", limited to those places). It changes the "a scheduled run never posts
without the person's Always" part of [20261201-undo-not-cards.md](../../decisions/20261201-undo-not-cards.md) and
`post-to-room.ts`'s "never offered in a scheduled run".

## Risks

- Prompt injection in a run: content can change what is posted, not where (only the stored places). The same holds
  under "Always allow" today.
- A person who leaves the team, or a room that is archived or that the person left: the post refuses as it does now.
- Migration number: 711 is the highest on dev; 712 here.
- Shared-chat tasks: the places hold the same way; a guest in the chat does not change the card (it shows anyway).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, the new test, `undo-not-cards`, `b-always-holds-everywhere`,
`schedule-save-scope`, the prompt pin test, `check:prepush`.

## Result

Built as planned in PR #1450 (https://github.com/trina-app/trina-ax/pull/1450). Changes from the independent review:

- A task with `post_to` shows its card also under the person's Always for scheduled tasks, unless their Always for
  room posts is on too.
- With a guest in a shared chat, a run's post to a stored place never goes as `own_words` or with files (the same as
  under "Always allow").
- A guest is never a stored place.

Left as planned: the places are not listed on the Scheduled page; an edit in Settings keeps them; they are kept on
either "Create" answer (the card's line names them).
