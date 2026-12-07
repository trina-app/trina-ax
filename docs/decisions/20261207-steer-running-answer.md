# A message the asker sends during their own answer goes into that answer (Claude and the API engine)

- Date: 2026-12-07
- Status: accepted
- Supersedes: "inject … not done" in [Messages typed during an answer wait and go when it ends](../DECISIONS.md#messages-typed-during-an-answer-wait-and-go-when-it-ends-featchat-continuity-2026-10-30);
  "no mid-turn delivery" in [20261129-cancel-sends-queued](20261129-cancel-sends-queued.md) (its rule stays)
- Branch: feat/steer-claude-api (the owner, 2026-12-07: a message typed mid-answer reaches the running answer; plan
  [20261207-0147-background-work-and-steer](../AGENTS/plan/20261207-0147-background-work-and-steer.md), PR 4)

- **Ask:** in Claude Code a message typed while it works reaches the model at the next tool boundary. In Trina it waited
  for the answer to end ([20261207-server-send-queue](20261207-server-send-queue.md)), so "also check the budget" came
  only after the answer had finished without it.
- **Rule:** plain text the asker sends while their own answer runs goes **into** that answer when its engine takes it
  now; everything else waits in the server's queue as before.
  - **Which messages:** `POST /api/chats/:id/queued` from the person whose answer runs (in a shared chat only the asker;
    everyone else's waits), text only (no files, no side chat quote or `lead`, nothing the app wrote, never an old
    browser's upload), with nothing of theirs waiting already (the order stays), and no used-up budget. A scheduled run,
    a question from Slack and the server's own work chats take none.
  - **Claude Code (login and managed):** with a launcher that has the `input` op (asked of its status, `launcherTakesInput`,
    kept a minute), every Claude chat launch runs with `--input-format stream-json --replay-user-messages`, the message as
    one stream-json user line and stdin kept open (`stdinOpen`). A message goes in as one `priority: "next"` line through
    the launcher's `input` op, checked by the server and again by the launcher (PR 3). Claude Code reads it at its next
    tool boundary and replays it (`isReplay`). Codex and an older launcher get the plain text launch, never `stdinOpen`.
  - **Stdin closes** after a result once every line written has come back (replayed) and none is on its way. A line
    written when no tool call was left runs as a **second turn of the same process**: a second `result`, the same answer
    going on (its text and steps join it, the turn ends at the last result). Its `modelUsage` and `total_cost_usd` are the
    process's totals, so only what they add is counted again. A later turn that ends well replaces what an earlier
    result said (an error, the round limit): the answer went on. A result with lines still unread waits up to 30 s for
    the engine to start on them, then stdin closes.
  - **API engine:** the server's loop takes the waiting messages at each round's end and sends them as one user message
    after the round's tool results; a round that answered without tools while one waits goes on with it. None is taken
    in the last round of the step limit.
  - **Framing:** the engine reads the person's words after one fixed server line ("[The user sent this message while
    you were working on this answer …]", `chat/steer.ts STEER_NOTE`), so the line never starts with their text: a
    `/compact` is their text, never a command (`--disable-slash-commands` stays on too).
  - **Stored as a question:** the message becomes a normal user message between the answer and what it followed (the
    question, or an earlier message sent into it): its parent is a user message and the answer's parent is it
    (`Message.steered`, derived from the tree, no migration). Its words count as typed by the person (web addresses in
    it are theirs, tools/url-gate.ts). An answer that has other versions (a regenerate) keeps its place: the message
    waits instead. It cannot be edited (an edit needs an answer as its parent).
  - **Fallback to the queue:** a line the launcher refused or did not answer within 10 s, and a line taken but never
    read (the answer was stopped, the engine ended first), goes to the queue: the question is taken out again and the
    message waits like any other (a stopped or failed answer pauses it, "Send now").
  - **A fresh engine session later in the same answer** (a retry, a context recovery) gets the messages it read before
    after its own message.
- **UI:** one quiet line under the message, "Sent into the answer" / "답변에 전달했어요" (`chat.steered`, six languages).
  Nothing else changes: Enter always sends, a message that waits keeps its waiting row.
- **Why:** Claude Code is the floor. The 2.1.333 spike (docs/AGENTS/evidence/20261207-steer-spike/) showed a `next` line
  written during a tool call delivered right after that tool's result, twice in a row, in one turn, with the locked
  flags; one written when no tool call is left runs as a second turn; one read before an error result still runs next.
- **Left out:** Codex (PR 5, `codex app-server` behind its own gate); attachments into a running answer; a message stored
  as part of the answer it steered (`messages.steered_into`); the desktop side panel's own terminals.
- **Tests:** tests/unit/steer.test.ts (fake engine through the real launcher: delivered at a tool boundary, a second
  result counted once, the framing, shared chat asker-only, files and earlier waiting ones queue, a stopped answer puts it
  back, an error result followed by the line, Codex and an older launcher queue), tests/unit/steer-parts.test.ts (launch,
  parser on the 2.1.333 evidence, when stdin closes, refused and late lines, the framing),
  tests/unit/api-agent-steer.test.ts, web/test/unit/thread-steer.test.ts, web/test/e2e/steer.spec.ts; the Claude
  lockdown runs on 2.1.333 with stream-json input (tests/engine/lockdown-claude.ts, lockdown-claude-subagents.ts with and
  without `--oauth`).
- **Version impact:** minor (a message typed during one's own answer now reaches it; new response field
  `steered`, new `Message.steered`).
