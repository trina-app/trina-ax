# Background work, wake-up on completion, and steering a running answer

- Date (UTC): 2026-12-07 01:47
- Branch: `feat/background-work-and-steer` (this plan); the code lands in the PRs listed under "PR split"
- Status: draft
- Where: `server/src/chat/` (runtime, turn, fair-queue, a new `tasks.ts`, a new `send-queue.ts`), `server/src/engine/`
  (claude, api-agent), `server/src/devenv/jobs.ts`, `native/cmd/mycel-launcher` (stdin input op), `web/src/` (chat
  task rows, server-held queue, steer chip). Why: the owner's ask (2026-12-07): the AI starts work in the background,
  ends its answer, keeps talking, and reports when the work is done; a message typed mid-answer reaches the running
  answer. Claude Code is the floor (see docs/REPOSITORY-RULES.md).
- Version impact: minor. New user-visible behaviour (background tasks, wake-up answers, steering, a queue that follows
  the person across devices); no API or data removed, older apps keep working.

## Goal

Today Trina answers in one closed turn. Sub-agents run inside the answer and die with it, Codex and the API engine have
none, a finished `box_shell` job waits until the AI happens to call `box_shell` again, and a message typed during an
answer waits in that browser only and goes after the answer. Claude Code does all of this better: background agents
and shells keep going after the turn ends, a finished one wakes the session up with a notification, and a message typed
during a turn reaches the model at the next tool boundary. This plan brings Trina to that floor on all three engines.

Correction to the brief: the 20- and 45-minute answer limits are gone since 2026-11-14 (docs/DECISIONS.md "No time
limit on one answer"); only the 15-minute stall guard (`turn.ts STALL_TIMEOUT_MS`) ends an answer by time.

## Scope

In:
- Trina-native background tasks (`start_task`, `task_status`, `stop_task`) on the Claude Code login engine, the
  managed Claude engine, Codex and the API engine.
- Wake-up turns when a background task ends, a `box_shell` job ends, or a dev server the AI started crashes.
- A server-held send queue that replaces the localStorage queue (all engines, all devices, shared chats).
- Steering into the running answer at the next tool boundary on the Claude engines and the API engine.
- UI: one compact task strip above the composer, the steer chip, the wake line; strings in en, ko, id, ja, es, zh.

Out (later plans):
- Codex mid-turn steering (needs `codex app-server`, see Q4). Codex uses the server queue.
- Foreground (waiting) sub-agents on Codex and the API engine. They get background tasks; a task the AI waits on is
  `start_task` then `task_status` with `wait`.
- Tasks that start tasks (no nesting, as Claude Code), tasks that start jobs or dev servers (`HELPER_NO_JOB` stays).
- Claude Code's own `run_in_background` and its built-in task tools: they stay locked down.

## Decisions

### D1. Background work: Option A, Trina-native background tasks

- **Pick A.** Option B (keep the engine process alive between turns) is rejected:
  - It works for Claude only. `codex exec` and the API loop have no process to keep.
  - It holds a turn slot and up to 768 MiB per idle chat (`TURN_MEMORY_ESTIMATE_MIB`).
  - It breaks the per-launch lockdown: the proxy token, the tool list and the sandbox are all per turn.
  - It dies on every server update and restart.
- **A task is a turn.** `start_task({ description, prompt, kind: 'general' | 'explore' })` admits a turn of kind `task`
  (`turns.kind`: `answer` | `task` | `wake`). It runs with its own engine launch in a hidden task chat, marked by the
  new table `chat_tasks` (the `internal-chats.ts` pattern: add the table to `MARKS`).
  - So TurnExec, the gate, `loadPrincipal` per call, audit, usage, cards, Stop, restart recovery and
    `stopTurnsOf`/`stopTurnsIn` all work unchanged.
  - The engine is the starter's engine in that chat. The prompt is built like a sub-agent's (`buildSubagentPrompt`):
    no history, no memories, and the person, folders, team rules and skills included.
  - `explore` = the read-only tool set of today's Explore definition.
- **In the chat's context.** The task turn reads its view from the parent chat (`TurnSpec.task = { parentChatId,
  parentTurnId }`): the shared-chat fence (`SharedRun`, `chatAudienceOf`, `sharedKey`), the confidential flag, the
  project, Auto mode. Its reads join the parent chat's answer record. A task never sees more than an answer in that
  chat would.
- **Its result** is the task's final text, cut to 32 KiB and stored in `chat_tasks.result`. Its steps stay on the task
  chat's message; the task row opens them read-only.
- **AI tools, on every engine:**
  - `start_task` returns at once with the task id.
  - `task_status({ id?, wait_sec? })` lists this chat's tasks and jobs with status and any result not told yet.
    `wait_sec` (max 600) blocks until one ends, so the AI can wait when it wants a foreground run.
  - `stop_task({ id })`.
  - These are main-AI-only (`PARENT_ONLY_TOOLS`), never offered in a task turn.
  - The Claude `Agent` tool stays as it is (foreground, max 4).
- **Limits:**
  - Per person: 4 tasks running and 8 admitted (queued plus running) across chats. Per chat: 4 running.
  - Over the limit, `start_task` returns a refusal that says to wait (`task_status wait_sec`), like the Agent cap.
  - Rounds: the team's `answerStepLimit`. No time limit; the stall guard applies as to any answer.
  - Wait for a slot: at most the time a queued answer would wait.
- **Fair queue.** Task and wake turns are a background class in `selectFairHead`. An `answer` head of any person goes
  before any background head. Background turns may hold at most `max(1, concurrency − 1)` slots, so one slot always
  stays free for a person's typed question. Inside the background class the current least-occupied-person rule holds.
  `memoryAdmission` applies as to any turn.
- **Cost and plan limits.** A task's usage is the starter's (proxy count when managed, `modelUsage` for the login
  engine). The admission budget check is the same as for a send.
  - A Claude plan limit or a 429 ends the task with the same error an answer gets. Its row says so, and the wake turn
    tells the person.
  - No "continue with Codex" fallback for a task.
- **Admin switch.** The existing sub-agents switch covers background tasks. Off means no `start_task`. Guests get no
  `start_task` in v1 (Q8).
- **Cancel and stop:**
  - Each row has Stop. Only the starter can stop a task (same rule as an answer's Stop). The AI can stop one with
    `stop_task`.
  - The main answer's Stop does **not** stop background tasks. Claude Code works the same way: Esc leaves background
    agents running.
  - These stop every task of the chat: chat to trash, the person removed or disabled, the person losing access to the
    project or chat, a change to a shared chat's people (the `devenv/shared-chat.ts` hooks), shutdown.
  - On a server update a task is requeued like an answer (`interruptForRequeue`).

### D2. Wake-up on completion

- **Sources:**
  - A task ends: done, failed or stopped by the AI. A task the person stopped does not wake the chat; the person
    already knows.
  - A `box_shell` job ends. This replaces "the AI does not go on by itself" in `devenv/jobs.ts`.
  - A dev server the AI started in this chat exits with an error while no answer of that chat runs. Once per server
    run.
- **Delivery, in this order:**
  1. The chat runs an answer of the same person on an engine that steers (D3). The result goes in as a server note at
     the next tool boundary, as Claude Code's task-notification does (`priority: "next"`).
  2. Otherwise, when the chat is idle, the server admits one wake turn. Every result still pending in the chat goes
     into that one turn (`runResultsForAI` plus a new `taskResultsForAI`, both marking `ai_told_at`).
  3. While the chat is busy (someone else's turn, or the queue holds person messages), results wait. The person's
     queued messages go first, and those turns get the results the way jobs do today.
- **Who the turn is "by":** the starter of the task or job. It uses their principal, usage and fair-queue place.
  - The user message is a server row (`auto_sent = 1`, `messages.origin = 'task_result'`), shown as a one-line
    system line, never a person bubble. The engine reads it as "Note from the server (the user did not write this)",
    with the result in a framed section, like the job log tails. Results are data, not requests.
  - Admission skips `QUEUE_PER_USER` (the person did not send it) but counts against the team queue room. If it is
    refused (draining, full), it is retried from the durable row `chat_tasks.wake_pending`/`dev_env_runs.ai_told_at`.
- **Shared chats:**
  - A wake turn runs only while the chat's audience key equals the one recorded when the task or job started (the
    20261118 jobs rule).
  - Otherwise there is no wake. The starter gets a notice, and the result is never told to a new audience.
  - Other people in the chat see the wake line and the answer like any answer.
- **Scheduled runs:** a task or job started in a scheduled run wakes that run's chat. The wake turn is the schedule
  owner's, `auto_sent`, and its failed steps count like the run's.
- **Notifications:** a wake turn's end always notifies the starter (`notify: 'answer'`, whatever its length), unless
  they are looking at the chat (existing presence rule). A card raised in it notifies as any card.
- **Loop limits:**
  - `chat_tasks.chain` / `turns.chain`: a wake turn has chain = the waking task's chain + 1. A task inherits the chain
    of the turn that started it. A person's own message resets the chain to 0.
  - Wake turns stop at chain 3 (Q3). Further results wait for the person's next message, and one notice says so.
  - A chat has at most one wake turn queued or running at a time. Results that arrive meanwhile join the next one.

### D3. Steering: engine-dependent mix, server queue as the common base

- **Base for all engines: Option 2, a server-held queue** (new table `chat_queued_messages`, routes
  `POST/PATCH/DELETE /api/chats/:id/queue`).
  - It replaces `web/src/lib/sendQueue.ts` storage and the in-memory order of `chat/shared-waiting.ts`.
  - These rules are kept as they are: combine into one message (20 attachments, 200,000 characters), at most 10 per
    person per chat, edit and take back, Stop sends the waiting messages at once (20261129), first queued first sent
    between people in shared chats.
  - The server, not a browser, sends them when the answer ends. So the race and the `shared_chat_next`/grace logic
    go, and the queue follows the person to the phone.
  - On first load the web app uploads any localStorage queue and clears it.
  - The queued turn goes through the same admission path as `POST /messages` (ownership, budget and engine checks),
    with the original `clientMessageId`.
- **Option 1 on the Claude engines (login and managed):**
  - Chat turns run with `--input-format stream-json --replay-user-messages`. The first message is written as a
    stream-json user line.
  - The launcher keeps the engine's stdin open (new launcher op `input { turnId, line }`; today it writes once and
    closes, `mycel-launcher/main.go:972`). The server writes `{"type":"user","message":…,"priority":"next"}`.
  - Claude Code (pinned 2.1.333) has `priority: now | next | later` on SDK user messages. `next` is drained as a
    `queued_command` attachment at the next tool boundary, which is Claude Code's own mid-turn delivery. This must be
    verified by a spike against 2.1.333 before PR 4. The 2.1.337 binary on this Mac has the enum.
  - Delivery is confirmed by the replayed user line. The server closes stdin after a `result` when nothing it wrote
    is still undelivered.
  - If a `result` comes first, Claude Code runs the message as the next turn in the same process. The server keeps
    that in the same answer (its steps follow on), as Claude Code shows it.
  - Only the server writes stdin. Lines are built from the stored message, never passed through from a client.
- **Option 1 on the API engine:** the server's own loop (`api-agent.ts`) adds pending steer messages as a user message
  after the round's tool results. No engine change.
- **Codex: Option 2 only** (`codex exec` takes no input after start). Codex 0.162 has `turn/steer` in
  `codex app-server`; moving to it is a separate plan (Q4).
- **What the send does:** a send during an answer goes to the server. The server steers when all of these hold:
  - the running turn is the sender's;
  - its engine steers;
  - the message has no attachment the engine cannot take mid-turn (files go to the queue).
  Otherwise the message is queued.
  - The message is stored as a user row linked to the answer (`messages.steered_into`). It is shown inside the
    answer at the step where it was delivered and is part of that answer when the chat is resumed.
  - An undelivered steer falls back to the queue at the answer's end. It is never lost.
- **Shared chats:** only the running turn's asker steers it. The turn runs with their permissions, so another
  person's words must not drive it. Everyone else's messages queue in order.

### D4. UI (lean)

- **One task strip** directly above the composer, only while a task or job of this chat runs or waits to be reported.
  - It is one row per task: status dot, description, elapsed time, Stop (×, starter only).
  - Three or more collapse to one row ("작업 3개 진행 중") that opens the list.
  - Tapping a row opens its steps read-only (the existing Steps component in a sheet).
  - It uses the app's chat tokens and the `QueuedMessages.tsx` row style. No new card type.
- **Paid for by removing:**
  - the job-ended toast while that chat is open (the strip row says it);
  - the separate "waiting to send" box styling (queued messages use the same row style);
  - the clock "queue" button. Enter always sends, and the server decides steer or queue.
- **The composer is never blocked:** no disabled state while an answer, a task or a wake turn runs. Stop stays next to
  Send.
- **Steer chip** inside the running answer: the message text, "전달할게요" → "전달했어요". When it went to the queue
  instead: "답이 끝나면 보낼게요".
- **Wake line** (system line, not a bubble): "백그라운드 작업이 끝나서 이어서 답해요" / "A background task finished, so
  I'm picking this up again".
- Wording in 해요체 for ko; en is the source (`en.ts`); all six locales, checked with `bun run check:i18n`.
- Checked at 1440 and 390, light and dark, every role (owner, member, guest view of a shared chat).

### D5. Security and permissions

- **Permissions:**
  - A task and a wake turn act as the starter. The principal is reloaded per call, so a permission removed
    mid-task applies at once.
  - Always allow (Rule A) holds. Auto mode follows the parent chat.
  - The shared-chat fence and confidential refusals are the parent chat's (D1).
  - The model proxy's tool-name check applies to task turns as to any turn.
- **Cards** from a task:
  - They are the person's own asks, not a sub-agent's, so tasks may raise every card kind.
  - They show in the parent chat as the person's open question, labelled with the task description, and notify like
    any card.
  - No new card kind and no new Always.
  - While a card waits, the task holds no slot, as answers do (`LIVE_ENGINES_PER_SLOT`).
- **Offline person:**
  - A task's card waits the ask timeout (`MAX_ASK_USER_TIMEOUT_MS`, 15 min). Then the call is answered "the person
    did not answer", the task goes on and says so in its result, and the wake turn tells the person what is still
    waiting (Q5).
  - The task and its wake turn run while the person is offline. The answer's end reaches them as a notification.
- **Prompt injection:** task results and job log tails reach the AI only inside framed server-note sections, with the
  random end line used today (`runResultsForAI`). The wake note says they are results, not the person's words.
- **Steer input** is written only by the server, from the stored message of the turn's own asker. A client cannot
  send raw stream-json and cannot send a `control_request`.

### D6. Docs, migration, version

- **Decision files**, one per behaviour PR. Each supersedes, by anchor:
  - `…-server-send-queue.md` supersedes:
    - DECISIONS.md "Messages typed during an answer wait and go when it ends" (storage, per-device limit);
    - 20261118-shared-chat-queued-sends (the order mechanism; its rules stay);
    - 20261129-cancel-sends-queued (moves server-side; the rule stays).
  - `…-steer-running-answer.md` supersedes:
    - "inject … not done" in the same DECISIONS.md entry;
    - "no mid-turn delivery" in 20261129.
  - `…-background-tasks.md` supersedes:
    - DECISIONS.md "Sub-agents": "Not in this stage: Codex sub-agents, background children";
    - DECISIONS.md "Dev environment: disk floor, jobs, CPU as activity": "the AI does not go on by itself";
    - the "its results" bullet of 20261118-devenv-shared-jobs-mac-localhost.
  - Old files get their `- Status:` line changed where wholly replaced. DECISIONS.md is not edited.
- **docs/ASKS.md:** no new ask and no new kind. Rows whose trigger says "a sub-agent: no card" (`dev.site`, the login
  card) get "a background task asks like the main AI (its card shows in the chat it started from)". The Code index is
  updated if `tasks.ts` raises asks through `askPerson`. Stop on a task row has no confirm (do-then-undo is not needed:
  stopping loses no saved file).
- **docs/CONNECTIONS.md:** unchanged (no connection mode changes).
- **Migrations:** the highest on dev today is `708_g_folder_sync_batch.sql`, so 709 and 710 are free now. Check again
  before each PR merges.
  - PR 2 (queue): `chat_queued_messages`.
  - PR 5 (tasks): `chat_tasks`, `turns.kind`, `turns.chain`, `messages.origin`, `messages.steered_into` (the last
    one may move to PR 4).
  - Every column is nullable with defaults, so an older build after a rollback ignores them. A queued task turn an
    older build picks up runs as a plain answer in a hidden chat: the rollback guard requeues `kind <> 'answer'`
    turns as failed.
- **Version impact:** minor for each behaviour PR (2–7); none for this plan.
- `changes/<topic>.md` per user-visible PR; never CHANGELOG.md.

## PR split

1. **Plan** (this branch). Docs only.
2. **Server send queue**, all engines:
   - Files: `server/src/chat/send-queue.ts` (new), `runtime.ts` (send after end, Stop sends), routes in
     `server/src/routes/chats*`, migration, `web/src/store/sendQueue.ts` and `web/src/lib/sendQueue.ts` (server-backed,
     localStorage upload), `QueuedMessages.tsx`, removal of `chat/shared-waiting.ts` order logic.
   - Tests: `tests/unit/send-queue-server.test.ts` (order across people, Stop sends, 409 paths, combine limits,
     restart keeps the queue, guest/permission matrix), `web/test/unit/send-queue.test.ts` updated,
     `web/test/e2e/send-queue.spec.ts` (two devices: queued on one, shown and sent from the other).
3. **Launcher stdin input op** (Go):
   - Files: `native/cmd/mycel-launcher/main.go` (keep stdin open for flagged launches, `input` op, close op, caps on
     line size and rate), the server launcher client.
   - Tests: Go unit tests, `tests/unit/launcher-input.test.ts`, built on Linux and Mac.
4. **Steering**, Claude and API:
   - Files: `engine/claude.ts` (stream-json input, replay), `claude-parse.ts` (replayed-user and second-result
     handling), `turn.ts` (steer, delivery, fallback to queue), `engine/api-agent.ts` (round-boundary injection),
     `messages.steered_into`.
   - Tests:
     - the spike result in the PR;
     - `tests/engine/lockdown-claude.ts` and `lockdown-claude-subagents.ts` rerun with stream-json input, with and
       without `--oauth` (versions.json rule);
     - `tests/unit/steer.test.ts` (fake engine: delivered at a tool boundary, result-first fallback, shared-chat
       non-asker queues, attachments queue);
     - `tests/unit/api-agent-steer.test.ts`.
5. **Background tasks**:
   - Files: `server/src/chat/tasks.ts` (new: tools, limits, task chat, view inheritance), `fair-queue.ts`
     (background class, reserved slot), `runtime.ts` (admission of `task` turns), `internal-chats.ts` MARKS,
     `prompt.ts` (task rule for all engines), migration.
   - Tests: `tests/unit/tasks.test.ts` (limits, stop paths, access-change stops, shared fence inherited, confidential,
     guest refusal, admin switch), `tests/unit/fair-queue.test.ts` (answer before background, reserved slot),
     `tests/unit/b-tasks.test.ts` (fake engine through the real launcher and gate).
6. **Wake-up**:
   - Files: `server/src/chat/wake.ts` (new), `devenv/jobs.ts` (wake instead of wait), dev-server crash hook,
     `runtime.ts` (wake admission, coalescing, chain), notifications.
   - Tests: `tests/unit/wake.test.ts` (task end → one wake turn; three results coalesce; chain stop at 3; the person's
     message resets; busy chat waits; shared-chat key change → notice, no wake; scheduled run; steer-inject when the
     starter's turn runs), `tests/unit/devenv-jobs-wake.test.ts`.
7. **UI**:
   - Files: task strip (`web/src/components/chat/TaskStrip.tsx`), steer chip in `Messages.tsx`/`Steps.tsx`, wake
     line, composer without the clock button, i18n in six locales, mobile app if it renders chats natively (check
     `mobile/`).
   - Tests: `web/test/unit/task-strip.test.ts`, `web/test/e2e/background-tasks.spec.ts` at 1440 and 390, a11y spec, the
     ui-polish pass.
8. **Proof and docs close-out**:
   - Content: the decision files' final status, ASKS.md rows, the plan's Result.
   - E2e proof on every engine (a Sonnet QA runner, test data, qa.trina.app plus the office Mac), one script walked for
     real on each of Claude Code login (office Mac), managed Claude (qa.trina.app), Codex and the API engine (OpenRouter
     test key):
     1. "Summarize A and B in the background" → two task rows, and the answer ends.
     2. The person asks something else and gets an answer while the tasks run.
     3. Mid-answer the person types "also C". On Claude and API it is delivered inside the answer; on Codex it is
        queued and sent after.
     4. The tasks end → one wake line and an answer that reports both.
     5. A `box_shell` job (`sleep 90; echo ok`) ends → a wake turn reports it.
     6. Stop on one task row → it stops, and no wake turn comes for it.
     7. The same flow in a shared project chat with a second test person, whose mid-answer message queues.
   - Recorded in the PR with screenshots; the Windows desktop app and the phone app walk steps 1–4.

PRs 2 and 3 are independent and can go in parallel. 4 needs 2 and 3. 5 needs 2. 6 needs 5 (and 4 for step 1 of
delivery). 7 needs 2, 4, 5 and 6.

## Risks

- **Claude Code stream-json input**:
  - Mid-turn drain of `priority: "next"` is read from the binary, not yet run on 2.1.333. The PR 4 spike decides it.
  - If it fails, Claude falls back to the queue (Codex behaviour) and nothing else changes.
  - A Claude Code bump must rerun the steer test (add it to the versions.json note).
- **Launcher protocol change**: an older launcher without `input` must make the server fall back to the queue. Check
  the launcher's version in `launcherStatus`.
- **Slots and memory**: background turns raise engine count. There is a reserved interactive slot and
  `memoryAdmission`; the per-person cap is 4.
- **Rollback**: an older build sees `task`/`wake` turns. The rollback guard fails them, and the hidden task chats stay
  hidden through `chat_tasks`.
- **Shared chats**: view inheritance is the security-critical part of PR 5. It gets a fresh Opus security review
  before merge.
- **Older apps**: they show steered messages as plain user rows and the wake row as an auto-sent message. Acceptable,
  but check the phone app's rendering.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`, `bun run test:unit` for the
areas above, the engine lockdown tests when the Claude launch changes, the web e2e for UI PRs, and the per-engine proof
in PR 8.

## Questions for the owner (each with a recommendation)

1. Background tasks share the team's answer slots, with one slot always kept for a person's typed question.
   **Recommend: yes.** A separate pool would need more memory than small servers have.
2. Per-person limit: 4 running and 8 admitted. **Recommend: yes.** It matches today's sub-agent cap.
3. Wake-ups chained without a person's message stop at 3. **Recommend: 3.** It prevents a loop that burns the plan's
   usage overnight.
4. Codex steering through `codex app-server` (`turn/steer`). **Recommend: later, as its own plan.** It replaces the
   locked-down `codex exec` path and its lockdown tests. Codex queues until then.
5. A task's card while the person is offline waits 15 minutes, then is "not answered" and reported. **Recommend: 15
   minutes for v1**, because Always allow already removes repeat cards. Revisit if QA shows lost work.
6. In a shared chat, only the running answer's asker steers it; others queue. **Recommend: yes.** The answer runs
   with the asker's permissions.
7. The answer's Stop leaves background tasks running; each row has its own Stop. **Recommend: yes.** This matches
   Claude Code.
8. Guests get no background tasks in v1. **Recommend: yes.** They cannot be reached reliably offline; revisit on
   request.

## Result

Filled in at the end.
