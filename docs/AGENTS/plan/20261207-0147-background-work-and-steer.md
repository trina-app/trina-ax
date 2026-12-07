# Background work, wake-up on completion, and steering a running answer

- Date (UTC): 2026-12-07 01:47 (revised after review, same day)
- Branch: `feat/background-work-and-steer` (this plan); the code lands in the PRs listed under "PR split"
- Status: draft
- Where: `server/src/chat/` (runtime, turn, fair-queue, new `tasks.ts`, `send-queue.ts`, `wake.ts`, `turn-scope.ts`),
  `server/src/engine/` (claude, api-agent), `server/src/devenv/jobs.ts`, `native/cmd/mycel-launcher` (stdin input op),
  `web/src/` (task strip, server-held queue). Why: the owner's ask (2026-12-07): the AI starts work in the background,
  ends its answer, keeps talking, and reports when the work is done; a message typed mid-answer reaches the running
  answer. Claude Code is the floor (see docs/REPOSITORY-RULES.md).
- Version impact: minor. New user-visible behaviour (background tasks, wake-up answers, steering, a queue that follows
  the person across devices); nothing removed, older apps keep working.

## Goal

Today Trina answers in one closed turn:
- Sub-agents run inside the answer and die with it, and Codex and the API engine have none.
- A finished `box_shell` job waits until the AI happens to call `box_shell` again.
- A message typed during an answer waits in that browser only, and goes after the answer.

Claude Code does all three better:
- Background agents and shells keep going after the turn ends.
- A finished one wakes the session with a notification.
- A message typed during a turn reaches the model at the next tool boundary.

This plan brings Trina to that floor.

Correction to the brief: the 20- and 45-minute answer limits are gone since 2026-11-14 (docs/DECISIONS.md "No time
limit on one answer"). Only the 15-minute stall guard (`turn.ts STALL_TIMEOUT_MS`) ends an answer by time.

## Scope

In:
- Trina-native background tasks (`start_task`, `task_status`, `stop_task`) on the Claude Code login engine, the
  managed Claude engine, Codex and the API engine.
- Wake-up turns when a background task or a `box_shell` job ends.
- A server-held send queue that replaces the browser's queue (`web/src/store/sendQueue.ts` storage, rules in
  `web/src/lib/sendQueue.ts`) for all engines, all devices and shared chats.
- Steering into the running answer at the next tool boundary on the Claude engines and the API engine.
- **Codex: a message sent mid-answer waits until the answer ends** (queue only in v1).
- UI: one compact task strip above the composer, one quiet "sent into the answer" line, the wake line. Strings in en,
  ko, id, ja, es, zh.

Out (later):
- Codex mid-turn steering through `codex app-server` `turn/steer`.
- A wake-up when a dev server crashes.
- Foreground (waiting) sub-agents on Codex and the API engine. They can use `start_task` plus `task_status` with `wait`.
- Tasks that start tasks, or that start jobs or dev servers (`HELPER_NO_JOB` stays).
- Claude Code's own `run_in_background` and its task tools: they stay locked down.
- The desktop side-panel engines (the person's own terminal) and the phone app's native views. The phone's web
  views get the change as they are.
- A message stored as part of the answer it steered (`messages.steered_into`). It stays a normal user row for now.

## Owner decisions (recorded, 2026-12-07)

- At most 4 tasks running and 8 waiting per person.
- At most 3 chained wake-ups without a person's message.
- In a shared chat only the asker of the running answer steers it; everyone else's messages queue.
- The answer's Stop leaves background tasks running. Each task has its own Stop.
- Guests get no background tasks.
- Codex gets queue-only steering in v1.
- Tasks raise no cards. When memory has room for only one engine, `start_task` refuses (see D1).

## Decisions

### D1. Background work: Trina-native tasks (Option A)

- **Pick A.** Option B, keeping the engine process alive between turns, is rejected:
  - It works for Claude only. `codex exec` and the API loop have no process to keep.
  - It holds a slot and about 768 MiB per idle chat.
  - It breaks the per-launch lockdown: the proxy token, the tool list and the sandbox are all per turn.
  - It dies on every update.
- **A task is a turn.** This plan **adds** a turn kind: `turns.kind` = `answer` | `task` | `wake`. Today `turns` has
  only `client_kind`.
  - `start_task({ description, prompt, kind: 'general' | 'explore' })` admits a `task` turn. It runs with its own
    engine launch in a hidden task chat, marked by the new table `chat_tasks` (the `internal-chats.ts` pattern: the
    table goes in `MARKS`).
  - TurnExec, the gate, `loadPrincipal` per call, audit, usage, Stop and the access-change stops then work unchanged.
  - The engine is the starter's engine in that chat. The prompt is built like a sub-agent's: no history, no
    memories, and the person, folders, team rules and skills included. `explore` gets the read-only tool set.
- **One place decides whose limits apply.** New `chat/turn-scope.ts`: `scopeChatOf(spec)` returns the parent chat for
  a task or wake turn and the turn's own chat otherwise.
  - Every place that reads `spec.chatId` for access reads it from there instead: shared-chat audience and fence
    (`SharedRun`, `chatAudienceOf`, `sharedKey`), the confidential flag, project, Auto mode and the answer record.
    Today that is 168 uses in 43 files.
  - Places that mean "where the steps are written" keep `spec.chatId`.
  - A unit test fails when a new `spec.chatId` access read appears outside `turn-scope.ts`. The existing shared-chat
    and confidential suites run again with task turns.
- **Files a task writes** go to the parent chat's work folder (`chat:work/`) and appear in the parent chat's file list
  (`chatFilesOf(parentChatId)`), never in the hidden task chat.
- **The result** is the task's final text, cut to 32 KiB and stored in `chat_tasks.result`. Its steps stay on the
  task chat's message; the task row opens them read-only.
- **AI tools, on every engine.** All three are main-AI-only (`PARENT_ONLY_TOOLS`) and never offered in a task turn.
  - `start_task` returns at once with the task id.
  - `task_status({ id?, wait_sec? })` lists this chat's tasks and jobs, with any result not told yet. `wait_sec`
    (max 600) blocks until one ends.
  - `stop_task({ id })`.
  - Claude's `Agent` tool stays as it is (foreground, max 4).
- **No cards from tasks.** This is the same rule as Claude Code's background agents and Trina's sub-agents
  (`subagents.ts:24`).
  - A task uses what the person has already allowed with Always allow.
  - Any call that would need a card is refused with "say it in your report" and nothing is recorded as the person's
    no. The main AI then asks in the chat.
  - So a task never waits for a person. It never counts as an engine waiting for a person under the
    2-engines-per-slot cap (`LIVE_ENGINES_PER_SLOT`, `runtime.ts:826`); it is always a running engine in a slot.
- **Capacity: memory decides.**
  - A typed question (an `answer` turn) must always be able to start. Background turns may start only while
    `memoryAdmission` (`limits.ts:160-167`: 768 MiB per engine plus 256 MiB headroom) leaves room for at least one
    more engine after them. Within the concurrency setting, background turns hold at most `room − 1` slots.
  - When the memory room is 1 slot (a 2 GB box), `start_task` refuses with "run it here instead". The AI then does the
    work inside the answer as today (its `Agent` tool on Claude, or its own steps).
  - Where memory is unknown (a Mac, no limits), the concurrency setting minus 1 applies, at least 1.
- **Fair queue.** This plan **adds** a background class to `selectFairHead` (`fair-queue.ts` has none today):
  - An `answer` head of any person goes before any background head.
  - A person's running `task`/`wake` turns do not count toward their weight (`active`) for their `answer` turns.
    Background heads among themselves use the existing least-occupied rule, counted over background turns only.
- **Queue room.** Task and wake turns do not count toward the person's 3 waiting questions (`QUEUE_PER_USER`,
  `runtime.ts:67,1288-1296`). They are limited by the per-person task limits (4 running, 8 waiting), and they count
  against the team queue room.
- **Rounds and time.** The team's `answerStepLimit`; no time limit. The stall guard applies as to any answer.
- **Cost and plan limits.** Usage is the starter's (proxy count when managed, `modelUsage` for the login engine). The
  same admission budget check as a send. A plan limit or a 429 ends the task with the error an answer gets; the wake
  turn tells the person. No "continue with Codex" fallback for a task.
- **Who gets it.** The existing sub-agents admin switch covers tasks. Guests get no `start_task`.
- **Stop:**
  - Each task row has Stop, for the starter only. The AI can stop a task with `stop_task`.
  - The main answer's Stop does not stop tasks.
  - These stop every task of the chat: chat to trash, the person removed or disabled, lost access, a change to a
    shared chat's people (the `devenv/shared-chat.ts` hooks), shutdown.
- **Update or restart during a running task:** the task ends as "stopped by an update" (`chat_tasks.status =
  'interrupted'`). `interruptForRequeue` (`turn.ts:772-776`) requeues only turns that never ran, so a running task
  is not requeued. The wake turn tells the AI, which tells the person and may start it again. A task that never ran
  is requeued as today.

### D2. Wake-up on completion

- **Sources:** a task ends (done, failed, interrupted by an update or stopped by the AI), or a `box_shell` job ends.
  - This replaces "the AI does not go on by itself" in `devenv/jobs.ts`.
  - A task the person stopped does not wake the chat.
- **Delivery, in this order:**
  1. The chat runs an answer of the same person on an engine that steers (D3). The result goes in as a server note at
     the next tool boundary, as Claude Code's task notification does.
  2. Otherwise, when the chat is idle, the server admits one `wake` turn. Every result still pending in the chat goes
     into it (`runResultsForAI` plus a new `taskResultsForAI`, both marking `ai_told_at`).
  3. While the chat is busy (someone else's turn, or queued person messages), results wait. The person's messages go
     first, and those turns get the results the way jobs do today.
- **The wake turn is "by" the starter of the task or job.** It runs with their principal and usage, and takes their
  place in the background class.
  - Its user message is a server row (`auto_sent = 1`, new `messages.origin = 'task_result'`), shown as a one-line
    system line, never a bubble.
  - The engine reads it as "Note from the server (the user did not write this)", with results in framed sections and
    a random end line, as job log tails are framed today. Results are data, not requests.
  - It is admitted outside `QUEUE_PER_USER`. If it is refused (draining), it is retried from the durable row
    (`chat_tasks.wake_pending`, `dev_env_runs.ai_told_at`).
- **Shared chats:** a wake turn runs only while the chat's audience key equals the one recorded at start (the 20261118
  jobs rule). Otherwise the starter gets a notice and the result is never told to a new audience.
- **Scheduled runs:** the wake turn goes to that run's chat. It belongs to the schedule owner and is `auto_sent`.
- **Notifications:** a wake turn's end always notifies the starter (`notify: 'answer'`), unless they are looking at
  the chat.
- **Loop limit:**
  - Chain: a task takes the chain of the turn that started it, and a wake turn gets chain + 1. A person's own message
    resets it to 0.
  - At chain 3 no wake turn starts. Results wait for the person's next message, and one notice says so.
  - At most one wake turn is queued or running per chat. Results that arrive meanwhile join the next one.

### D3. Steering: a server queue for every engine, mid-answer delivery where the engine allows it

- **Base for all engines: a server-held queue** (new table `chat_queued_messages`, routes
  `POST/PATCH/DELETE /api/chats/:id/queue`). It replaces the browser storage in `web/src/store/sendQueue.ts` and the
  in-memory order of `chat/shared-waiting.ts`. On first load the web app uploads any stored queue, then clears it.
- **Rules kept:**
  - One combined message (20 attachments, 200,000 characters), at most 10 per person per chat, edit and take back.
  - First queued, first sent between people.
  - Stop pressed by the asker sends the waiting messages at once (20261129).
  - **An answer that stopped or failed pauses the queue until "Send now"** (`store/sendQueue.ts:5-7`).
  - `askerTyped` (`runtime.ts:626`): the asker typing during their running answer still closes their waiting cards
    as now.
- **Privacy:** a queued message's text, attachments and edits go only to its author's sessions. Other people in a
  shared chat receive only the count of people waiting and their order (no text, no names), as
  `PUT /waiting {count}` does today.
- **Clean-up:** queued messages are deleted when the chat goes to the trash, when the author is removed or disabled,
  and when the author loses access to the chat.
- **Sending:** the server, not a browser, sends them when the answer ends. They use the same admission path as
  `POST /messages` (ownership, budget and engine checks) with the original `clientMessageId`.
- **Mid-answer delivery on the Claude engines (login and managed):**
  - Chat turns run with `--input-format stream-json --replay-user-messages`; the first message is a stream-json line.
  - The launcher keeps stdin open for these launches. A new op `input { turnId, line }` writes to it; today the
    launcher writes once and closes (`mycel-launcher/main.go:972`).
  - **The Go launcher and the server both accept only a single-line `{"type":"user","message":{"role":"user",
    "content":[text blocks]},"priority":"next"}`**, with a size limit. Any other type, `control_request`, `now`
    priority, non-text content or extra keys is refused in both places, with Go unit tests.
  - Claude Code delivers `priority: "next"` at the next tool boundary as a `queued_command`. This was read from the
    2.1.337 binary; a spike on the pinned 2.1.333 comes first in PR 4, and if it fails Claude uses the queue.
  - Delivery is confirmed by the replayed line. The server closes stdin after a `result` with nothing undelivered.
    If the `result` comes first, the message falls back to the queue and becomes the next question.
- **Mid-answer delivery on the API engine:** the server's own loop (`api-agent.ts`) adds pending messages as a user
  message after the round's tool results.
- **Codex: queue only.** A message sent during a Codex answer waits until the answer ends, then goes as the next
  question.
- **What a send does:** a send during an answer goes into the answer when all of these hold:
  - the running turn is the sender's;
  - its engine supports delivery;
  - the message is text only.
  Otherwise it is queued. A delivered message is stored as a normal user row and shown with one quiet line,
  "답변에 전달했어요" / "Sent into the answer".

### D4. UI (lean)

- **Task strip** directly above the composer, shown only while a task or job of this chat runs.
  - One row per task (at most 4 run per chat): a status dot, the description, elapsed time, and Stop (×, starter only).
  - Tapping a row opens its steps read-only (the existing Steps component in a sheet).
  - It uses the existing chat tokens and the `QueuedMessages.tsx` row style.
- **Removed to pay for it:**
  - the job-ended toast while that chat is open;
  - the separate "waiting to send" box styling (queued messages use the same rows);
  - the clock "queue" button. Enter always sends; the server delivers or queues.
- **The composer is never blocked.** Stop stays next to Send.
- **Delivered message:** one quiet line under it, "답변에 전달했어요". A queued one keeps today's waiting row.
- **Wake line** (system line): "백그라운드 작업이 끝나서 이어서 답해요" / "A background task finished, so I'm picking this
  up again".
- **Wording:** en is the source (`en.ts`), ko in 해요체, all six locales, `bun run check:i18n`.
- **Checks:** 1440 and 390, light and dark, owner, member and guest view of a shared chat.

### D5. Security and permissions

- **Who a task acts as.** A task and a wake turn act as the starter. The principal is reloaded per call, so access
  removed mid-task applies at once.
  - Always allow holds and Auto mode follows the parent chat.
  - The parent chat's shared, confidential and project limits apply through `turn-scope.ts` (D1).
  - The proxy's tool-name check covers task turns.
- **No cards from tasks**, so nothing waits on an offline person. The work goes on and the result reaches them as a
  notification.
- **Prompt injection:** results reach the AI only in framed server notes.
- **Steer input:** built by the server from the asker's stored message and checked again by the launcher. A client
  cannot send stream-json or a control request.

### D6. Docs, migration, version

- **Decision files, one per behaviour PR**, superseding by anchor:
  - `…-server-send-queue.md`:
    - DECISIONS.md "Messages typed during an answer wait and go when it ends" (storage and its per-device limit);
    - the order mechanism of 20261118-shared-chat-queued-sends (its rules stay);
    - the browser-side part of 20261129-cancel-sends-queued (its rule stays).
  - `…-steer-running-answer.md`: "inject … not done" in that DECISIONS.md entry, and "no mid-turn delivery" in
    20261129.
  - `…-background-tasks.md`:
    - DECISIONS.md "Sub-agents": "Not in this stage: Codex sub-agents, background children";
    - DECISIONS.md "Dev environment: disk floor, jobs, CPU as activity": "the AI does not go on by itself";
    - the "its results" bullet of 20261118-devenv-shared-jobs-mac-localhost.
  - Old files get their `- Status:` line changed only where they are wholly replaced. DECISIONS.md is not edited.
- **docs/ASKS.md:** no new ask. Rows whose trigger says "a sub-agent: no card" (`dev.site`, the login card) add "or a
  background task". Stop on a task row has no confirm (it loses no saved file).
- **docs/CONNECTIONS.md:** unchanged.
- **Migrations:** the highest on dev today is `708_g_folder_sync_batch.sql`, so 709 and 710 are free now. Check again
  before each merge.
  - PR 2: `chat_queued_messages`.
  - PR 5: `chat_tasks`, `turns.kind`, `turns.chain`, `messages.origin`.
  - Columns are nullable with defaults. The rollback guard fails `kind <> 'answer'` turns that an older build would
    pick up, and the hidden task chats stay hidden through `chat_tasks`.
- **Version impact:** minor for each behaviour PR (2 and 4–7); none for this plan and PR 3.
- A `changes/<topic>.md` per user-visible PR; never CHANGELOG.md.

## PR split

1. **Plan** (this branch). Docs only.
2. **Server send queue (all engines).**
   - Files: `server/src/chat/send-queue.ts` (new), `runtime.ts` (send after the end, Stop sends, pause on
     stopped/failed, `askerTyped` kept), the chat routes, the migration, `web/src/store/sendQueue.ts` and
     `web/src/lib/sendQueue.ts` (server-backed, localStorage upload), `QueuedMessages.tsx`, the order logic of
     `chat/shared-waiting.ts` removed.
   - Tests: `tests/unit/send-queue-server.test.ts`. It covers order across people, Stop sends, a failed answer
     pauses, 409 paths, combine limits, restart keeps the queue, others get only the count, deletion on trash and
     removal, and the guest/permission matrix. Plus the updated `web/test/unit/send-queue.test.ts` and
     `web/test/e2e/send-queue.spec.ts` (queued on one device, shown and sent from another).
3. **Launcher stdin input op (Go).**
   - Files: `native/cmd/mycel-launcher/main.go` (stdin kept open for flagged launches, the `input` op accepting only
     user text lines, a close op, size and rate caps), the server launcher client.
   - Tests: Go unit tests (refuses `control_request`, other types, non-text content, multi-line input, oversize),
     `tests/unit/launcher-input.test.ts`, built on Linux and Mac. An older launcher means the server uses the queue.
4. **Steering (Claude and API).**
   - Files: `engine/claude.ts` (stream-json input, replay), `claude-parse.ts` (replayed line, result-first fallback),
     `turn.ts` (delivery, fallback to the queue), `engine/api-agent.ts` (round-boundary delivery).
   - Tests:
     - the 2.1.333 spike result in the PR;
     - `tests/engine/lockdown-claude.ts` and `lockdown-claude-subagents.ts` rerun with stream-json input, with and
       without `--oauth`;
     - `tests/unit/steer.test.ts` (fake engine: delivered at a tool boundary, result-first fallback, non-asker
       queues, attachments queue, Codex queues);
     - `tests/unit/api-agent-steer.test.ts`.
5. **Background tasks.**
   - Files: `chat/tasks.ts` (new: tools, limits, task chat, no cards), `chat/turn-scope.ts` (new: every access read of
     `spec.chatId` goes through it), `fair-queue.ts` (the new background class, weights), `runtime.ts` (`task`
     admission outside `QUEUE_PER_USER`, memory-based reserve, "stopped by an update"), `internal-chats.ts` MARKS,
     `prompt.ts` (task rule), the migration.
   - Tests:
     - `tests/unit/tasks.test.ts`: limits, refusal when the memory room is 1, cards refused, Always allow used, files
       in the parent chat's folder and file list, stop paths, guest refusal, admin switch;
     - `tests/unit/turn-scope.test.ts`: the guard against new `spec.chatId` access reads;
     - the existing shared-chat and confidential suites run with task turns;
     - `tests/unit/fair-queue.test.ts`: answer before background, tasks do not raise the person's weight;
     - `tests/unit/b-tasks.test.ts`: fake engine through the real launcher and gate, and an update during a running
       task gives "stopped by an update".
6. **Wake-up.**
   - Files: `chat/wake.ts` (new), `devenv/jobs.ts` (wake instead of wait), `runtime.ts` (wake admission, coalescing,
     chain), notifications.
   - Tests: `tests/unit/wake.test.ts`. It covers a task ending with one wake turn, three results coalescing, the chain
     stopping at 3, a person's message resetting it, a busy chat waiting, a shared-chat key change giving a notice and
     no wake, a scheduled run, results delivered into the starter's running turn, and an interrupted task reported.
     Plus `tests/unit/devenv-jobs-wake.test.ts`.
7. **UI.**
   - Files: `web/src/components/chat/TaskStrip.tsx`, the "sent into the answer" line, the wake line, the composer
     without the clock button, i18n in six locales.
   - Tests: `web/test/unit/task-strip.test.ts`, `web/test/e2e/background-tasks.spec.ts` at 1440 and 390, the a11y
     spec, the ui-polish pass.
8. **Proof and docs close-out.**
   - Content: the decision files' final status, the ASKS.md rows, the plan's Result.
   - E2e proof by a Sonnet QA runner with test data. One script, walked for real on the Claude Code login engine
     (office Mac), managed Claude (qa.trina.app), Codex and the API engine (OpenRouter test key):
     1. "Summarize A and B in the background": two task rows, and the answer ends.
     2. Another question gets answered while the tasks run.
     3. Mid-answer "also C": delivered inside the answer on Claude and API. On Codex it waits and goes after.
     4. The tasks end: one wake line and an answer that reports both.
     5. A `box_shell` job (`sleep 90; echo ok`) ends: a wake turn reports it.
     6. Stop on one task row: it stops, and no wake turn comes for it.
   - Plus:
     - a shared project chat with a second member and a guest: the member's mid-answer message queues, the guest has
       no tasks and sees no one's queued text;
     - a server update during a running task, reported as stopped by an update;
     - a 2 GB box, where `start_task` refuses and the work runs inside the answer;
     - the Windows desktop app walking steps 1–4.

PRs 2 and 3 can run in parallel. 4 needs 2 and 3, and 5 needs 2. 6 needs 5, and also 4 for delivery into a running
answer. 7 needs 2, 4, 5 and 6.

## Risks

- **Claude Code stream-json delivery**: read from the binary and not yet run on 2.1.333. The spike decides, and the
  fallback is the queue. A Claude Code version bump reruns the steer test (add it to the versions.json note).
- **`turn-scope.ts` refactor**: 168 reads in 43 files is the security-critical part of PR 5. A guard test, the
  existing shared and confidential suites, and a fresh Opus security review before merge.
- **Small servers**: the memory reserve keeps typed questions answerable. On a 2 GB box there are no background tasks
  (the refusal message says to run it here).
- **Rollback**: an older build fails `task`/`wake` turns through the rollback guard.
- **Older apps**: they show the wake row as an auto-sent message, and a delivered message as a plain user row.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run test:unit` for the
areas above, the engine lockdown tests when the Claude launch changes, the Go launcher tests, the web e2e for UI PRs,
and the proof in PR 8.

## Open questions for the owner

None left; the decisions above were made 2026-12-07.

## Result

Filled in at the end.
