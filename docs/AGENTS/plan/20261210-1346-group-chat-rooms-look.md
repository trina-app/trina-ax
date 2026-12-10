# A shared group chat looks like the team chat rooms

- Date (UTC): 2026-12-10 13:46
- Branch: `feat/group-chat-rooms-look`
- Status: done
- Where: web/ (Trina AX core, public repo). Why: the look of the chat page and the room box is web UI only; no server,
  route or data change (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a visible UI change to every shared group chat)

## Goal

The owner-reviewed mockup (proto-cuts-v3, "나란히 비교") puts a shared group chat and a team chat room side by side and
they read the same: Slack-style runs (one face, name and time per run of one author, a date line per day, a hover bar),
no bubbles, no left/right sides. Trina's answers sit in the same layout, full width, under her face and name.

## Scope

In:
- One implementation of message runs, shared by rooms and group chats: `MessageRuns` in
  `web/src/components/rooms/MessageRun.tsx` (groupRuns, the date line, `RunShell`, `RunFace`, `RunName`, the phone's
  repeated time). `RoomMessages.tsx` and the chat thread's replies (`ChatThreadPanel.tsx`) draw through it too.
- A group chat's timeline (people messages, questions to Trina, her answers, the who-sees event lines) becomes run items
  (`lib/groupChat.ts groupRunItems`); a question to Trina no longer starts its own run.
- People messages and questions: a room-style row (`messageRowClass`), its quote as a thin bar with the name above the
  text, words without a bubble, "(수정됨)" after the words, the hover bar 답장 · ⋯ (no reactions).
- Trina's answers: the existing answer drawing unchanged (steps, file chips, copy, retry, preview); her face, name and
  time come from the run head; 답장 · ⋯ on the hover bar.
- Removed: the "✦ 트리나에게" tag, "· 민지에게" in her head, the bubbles, the mine-on-the-right layout.
- Phone: a long press opens the one action sheet (as now); a lit row (quote jump, mention) starts under the name/time
  line; the newest message stays in sight while Trina streams or a reply quote is open.
- The room box gets the same ✦ 트리나 button (it opens my ✦ side chat beside the room: "@트리나" is plain text in a
  room), with no cue.

Out: "대화방에 보내기 → thread" (its own PR), reactions, the work card.

## Steps

1. `MessageRuns` in MessageRun.tsx; RoomMessages and ChatThreadPanel use it.
2. `groupRunItems` in lib/groupChat.ts (+ unit tests).
3. Chat.tsx draws a group chat through `MessageRuns`; PeopleMessageView, WrittenMessage (group) and AssistantMessage
   (group) as rows; the hover bar's 답장 as an icon (`MessageActions` float).
4. Room box ✦ button; strings in the six languages (none new if the existing ones fit).
5. Decision follow-up file, changes file, AI app map / engine prompt pins if they describe the layout.
6. Tests: web unit (the shared runs for rooms and a group chat), group-chat e2e at 1440 and 390, shared-project-chats,
   share-chat-people, room specs; screenshots at 1440/390 light/dark beside a room.

## Decisions

- New: `docs/decisions/20261210-group-chat-rooms-look.md` (follows
  [20261210-shared-chat-group-chat](../../decisions/20261210-shared-chat-group-chat.md): its "my messages on the
  right, others' on the left", the ✦ tag and "for <asker>" lines are replaced).

## Risks

- Viewers: the hidden-answer (withheld) check, guest rules and confidential behaviour are untouched (only the drawing
  moves); a withheld answer still reads the withheld wording inside its run.
- No migration. Phone and desktop both covered by the e2e at 390 and 1440.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit (fast), engine-prompt-pin, web e2e group-chat,
shared-project-chats, share-chat-people and the room specs.

## Result

Built as planned in https://github.com/trina-app/trina-ax/pull/1361. Differences:
- The room box's ✦ opens my ✦ side chat. "@트리나" in a room is plain text, so putting "@트리나" in the box would do nothing.
  Its accessible name is the AI's name (WCAG 2.5.3), and its tooltip says what it opens.
- A group chat's page loads the directory itself. GroupHead used to do that, and without it the mentions' names and
  the runs' faces were missing.
- Retry stays in the row under an answer, as in any chat. The hover bar has 답장 and ⋯.
- No new strings. `chat.group.toAi` and `chat.group.answerFor` are no longer used and are removed from all six languages.
  The AI app map does not describe the layout, so the map and the prompt pins are unchanged.
- chat-fork.spec sent a plain message in a group chat, which goes to people since the at-only rule. It now sends with "@트리나".
