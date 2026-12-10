# An answer a server stop cut off goes on by itself after the restart

- Date: 2026-12-10
- Status: accepted
- Supersedes: the "never re-run" rule of start-up recovery for answers that ran (`ChatRuntime.recoverState`), and the
  "send it again" words of [the update stop](../DECISIONS.md) (QA TC-338). Queued answers and answers that never ran keep
  their path (put back in line).
- Branch: fix/answers-survive-updates (the owner, 2026-12-10)

- **Ask:** the team server (potenlab.trina.app, follows dev) installed a dev build at 06:07Z. `mycel-ctl update` waited
  30 minutes for one running answer, then stopped it. The owner's hour-long research answer in a project chat ended as
  "트리나가 업데이트되는 동안 답이 멈췄어요. 다시 보내 주세요." with its steps and nothing else, and nothing went on. The
  owner: "ai 업데이트 한다고 1시간 하던 작업이 사라짐 ㅋㅋ", then "최소한 이전 컨텍스트는 전달이 되어야할 거 아냐".
- **Root cause:** start-up recovery put back in line only queued turns and turns that never ran. A turn that ran was
  marked `interrupted` and its answer got "send it again" on purpose (tools may have written files). Nothing started it
  again; the only way on was the person typing a new message.
- **Rule:**
  - A server stop (an update, a restart, a crash, or the engine launcher's own stop) never ends the work. The answer
    keeps its text and steps (as before) and goes on by itself as soon as the server (or the launcher) is back:
    the server sends the continue for the asker (the words of 이어서 하기) and the next turn continues from where it
    stopped. Claude Code resumes the same engine session (the launcher hands it back when it ends the engine); Codex
    and the API engine start fresh, as every turn of theirs does, with the chat history. Every engine is told why it
    stopped, the steps it already ran (a step the stop cut is marked so: check what it left) and the text the person
    sees, as data, and not to start over or redo finished steps.
  - The continue is a server message (client id `rsm-u-…` / `rsm-r-…`, `auto_sent`): none of it counts as the
    person's words (typed-text.ts), it closes none of their cards, tells nobody of a new message, and the apps show it
    as one quiet line ("서버가 업데이트돼서 잠깐 멈췄다가 이어서 해요"), never as a bubble the person wrote.
  - It goes on by itself only when it is still the newest answer of its chat, the chat is not in the trash or
    read-only, the asker can still write there, it was cut off in the last 6 hours, it is not a Slack question or a
    scheduled run, and fewer than 3 continues in a row were cut off again. Otherwise the answer shows a neutral note
    with **이어서 하기**, which continues with the same context. Never an empty answer, never "send it again".
  - The update still waits for running answers first (`mycel-ctl update --max-wait`, 1800 s; 600 s hosted): the stop
    is the last resort. The wait is not made longer: continuing is the fix, and a longer wait only delays every
    update on a busy server.
- **Why:** a long piece of work (research, a report) is the work Trina is for. An update is our own doing; the person
  should not lose an hour or have to explain it again.
- **Left out:** running a cut step again by itself (the AI checks and decides); re-sending an API-engine answer's tool
  results (not stored; the step labels and the history go instead).
- **Tests:** `tests/unit/answers-survive-updates.test.ts` (the same Claude session resumes after an update stop with its
  steps and text; a crash goes on in a fresh session with the steps and text; not twice, not under a chat that went on,
  not long after, not in the trash, not after a chain), `tests/unit/update-interrupts-answers.test.ts` (the update and
  launcher stops, now with the continue after them).
- **Version impact:** minor (new behaviour: cut-off answers continue by itself; new optional `Message.cutOff` and
  `Message.resumed`; no migration).
