# An answer stopped by an update or a restart continues by itself afterwards

- Date (UTC): 2026-12-10 06:45
- Branch: `fix/answers-survive-updates`
- Status: done
- Where: server/src/chat (runtime.ts recovery, turn.ts prompt), shared/src/api (Message), web (answer + quiet line),
  native/cmd/mycel-ctl (wording). Why: the chat turn runtime owns start-up recovery and the server stop
  (docs/REPOSITORY-RULES.md).
- Version impact: minor (a new behaviour people see: a cut-off answer goes on by itself after a server restart, a new
  optional `Message.resumed` field; additive migration 709, no breaking API change)

## Goal

2026-12-10 06:37Z the team server potenlab.trina.app (follows dev) installed a dev build. `mycel-ctl update` waited 30
minutes for one running answer, then stopped it (`stopping the running answers n=1 cause=update`). The owner's long
research answer in a project chat ended as "트리나가 업데이트되는 동안 답이 멈췄어요. 다시 보내 주세요." with only its
steps; nothing went on. Owner: "ai 업데이트 한다고 1시간 하던 작업이 사라짐", "최소한 이전 컨텍스트는 전달이 되어야할 거 아냐".

Root cause: start-up recovery (`ChatRuntime.recoverState`) only puts **queued** turns and turns that **never ran** back
in line (`recovered: true`, "resumed after a restart" is that path). A turn that ran is marked `interrupted` and its
answer gets the error "send it again", on purpose ("never re-run: tools may have written files"). Nothing starts it
again, and the only way on was the person typing a new message.

After this change an answer a server stop cut off (update, restart, crash) goes on by itself once the server is back:

- its text and steps stay where they were;
- the server sends one continue message on the asker's behalf, shown as one quiet line ("서버가 업데이트돼서 잠깐
  멈췄다가 이어서 해요"), never as a bubble the person wrote;
- Claude Code resumes the same engine session (the launcher hands the session back when it ends the engine, and
  the server stashes it); Codex and the API engine start fresh as they always do, and get the chat history, the answer's
  text so far and the list of its finished steps;
- where it cannot go on by itself (the person, the chat or the engine is gone, the chat is read-only, a Slack
  question, a chain of restarts), the answer keeps its text and steps and shows a neutral note with **이어서 하기**,
  which continues with the same context. Never an empty answer, never "send it again".

## Scope

In:

1. Recovery: after the server is ready (launcher idle), each answer cut off by a server stop that is still the newest
   answer of its chat gets a continue turn (`ChatRuntime.resumeCutOff`), like `startAnsweredTurns` does for answered
   cards. Once per answer; at most 3 in a row.
2. Prompt: the continue turn gets `<continuation>` for a restart (reason `restart`), the answer's text so far and its
   finished steps (a resumed session lacks the text the engine was still writing; a fresh one lacks the steps).
3. Message: the continue message is a server message (`rsm-` client id, none of it the person's own words:
   typed-text.ts SERVER_CID), shown as one quiet line (`Message.resumed`).
4. Web: the answer a stop cut off shows a neutral note with 이어서 하기 instead of the red error with "send it again";
   wording in the six languages; the shared error words drop "send it again".
5. mycel-ctl update: its wait line says answers pause and go on after the restart. The wait itself (1800 s, 600 s
   hosted) stays: the stop is the last resort and the answer is no longer lost.

Out: re-running a step that was mid-way (a command, a render): the AI is told it was stopped and checks; no change to
`.github/workflows/dev-build.yml` or the dev updater on the servers.

## Steps

1. Plan (this file), decision file, changes file.
2. `server/src/chat/runtime.ts`: `resumeCutOff()` after recovery; `turns.status='interrupted'` with an error reason
   `updating` / `updating_step` / `interrupted` on an answer that is still the active leaf.
3. `server/src/chat/turn.ts` + `prompt.ts`: continuation reason `restart`, text so far + steps block.
4. `shared/src/api` Message `resumed`, error words; `server/src/chat/store.ts` sets it.
5. Web: quiet line for `resumed`, neutral note + 이어서 하기 for a cut-off answer; i18n.
6. `native/cmd/mycel-ctl/update.go` wording.
7. Tests: unit (recovery makes one continue turn with the same session, keeps the earlier steps; not twice; not for a
   chat that went on), prompt block test, typed-text test.

## Decisions

`docs/decisions/20261210-answers-survive-updates.md` (supersedes the "never re-run" line of recoverState for answers
that ran; queued ones keep their path).

## Risks

- A tool that was mid-way when the engine was killed: the AI is told the step was stopped and checks before redoing it.
- Shared chats: the continue turn runs as the original asker (their own session, the same read checks as any turn).
- Loops: only answers still the active leaf; at most 3 automatic continues in a row.
- Older apps: `resumed` is optional; they show the server message as a plain message.
- Migration 709 (additive, review round 1): `turns.cut_activity_at`, `turns.resume_tried_at`.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, chat unit tests touched,
`tests/security`, the touched e2e with one worker.

## Result

Built as planned. Differences:

- No new stop reason or column: the cut-off answer keeps status `error` with its reason (`updating`, `updating_step`,
  `interrupted`); `Message.cutOff` tells the apps, and the error words no longer say "send it again".
- The continue also runs when only the engine launcher stopped and came back (an update of root files while the server
  stays up), not only after a server restart.
- The continue message is `auto_sent` (only the server sets it), so a client cannot make its own message look like the
  quiet line.
- Chrome extension 0.16.11: it bundles the shared Message contract.
- Review round 1 (grade B): the continue passes the send's checks (chat/send-gates.ts: guest AI, budget, engine);
  the 6-hour window counts from the answer's last save (migration 709 `cut_activity_at`); one resume pass per cut-off
  answer (`resume_tried_at`); cards waiting under the cut answer close when it goes on and the AI asks again once.
- Pre-existing, not from this change: `tests/security/r4b-office-*` fail on this Mac on plain dev too (the socket path
  is longer than macOS allows in a worktree).
