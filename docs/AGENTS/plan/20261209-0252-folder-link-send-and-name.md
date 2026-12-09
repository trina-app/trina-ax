# Folder panel: Send answers at once; "New folder" takes the AI's chat title

- Date (UTC): 2026-12-09 02:52
- Branch: `fix/folder-link-send-and-name`
- Status: done
- Where: desktop/src/main/terminal.ts, desktop/src/ui/terminal.ts, server/src/chat/store.ts. Why: the owner's live bug,
  12-09 (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A button that looked dead answers now and a folder gets the name the decision gives it; dev is
  0.47.1 already, so no bump.

## Goal

The owner, 12-09, in a private chat "트리숲 10초 소개영상 제작": the AI copied a zip into a new folder and rendered there.
"새 폴더 만들기" made `~/Trina/새 작업 폴더 1`, not `~/Trina/트리숲 10초 소개영상 제작`, and Send (올리기) in the folder
panel's "파일 1개(2 MB)를 … 올릴까요?" did nothing.

What the team server shows (read only, potenlab): the press was taken, but the send reached the server only at
02:37:29, the moment the AI's own server command (`sleep 60`) ended. A private chat's folder lives in the person's own
files, and its sync waits in the same queue as every server command of that person (server/src/devenv/track.ts
inProjectQueue, `own:<id>`; by design, a sync and a command never interleave). For that whole wait the panel showed
nothing: no change, no line. A wait longer than the app's request timeout ends with nothing sent and still nothing said.

The name: the chat's title was the AI's (`title_source = 'ai'`), and `Chat.titleNamed` is sent only for a title the
person typed; and the app read the chat's title once, when the chat opened (the placeholder then), not when it asked.

## Scope

In:
1. Send / Combine / Use the team's files in the panel: the question shows "올리는 중…" with its buttons off from the
   press until the sync has the answer. A second press meanwhile starts nothing. If the sync stops before it reaches
   the question (offline, a server that did not answer in time), the question comes back with the sync line's reason.
2. "New folder": the chat's title as it is when the folder question is asked (read again then), and an AI title counts
   as a name (`Chat.titleNamed` for `title_source` 'user' and 'ai'). The opening words of the first message ('auto')
   still never name a folder.

Out: the server's queue (a sync of a private chat's folder still waits for the person's running server commands);
removing the question (separate handoff); any panel redesign.

## Steps

1. Plan.
2. Server: `titleNamed` for 'ai' titles; shared entity comment.
3. Desktop main: answerLink marks the question sending, ignores presses while it sends, and drops the mark when done;
   runFolder reads the chat's project and title again before it asks.
4. Desktop UI: the sending state on the question (one new string, six languages).
5. Tests: e2e `desktop/e2e/folder-new-link.spec.ts` (fake server holds the changes list like the own queue does; the
   title turns into the AI's after the chat opened); unit test for the server's `titleNamed`.

## Decisions

None new. Follows docs/decisions/20261206-chat-folder-first.md (New folder = the project's or chat's name) and
20261208-folder-side-panel.md.

## Risks

Older desktop apps get `titleNamed` for AI titles too: they name a new folder after it, which is what the decision
says. No migration. Six languages for the one new string.

## Tests

- `bun run typecheck`, `bun run check:prepush`, unit tests of the touched areas.
- Desktop e2e: folder-new-link.spec.ts, folder-sync.spec.ts, folder-side-panel.spec.ts.

## Result

- Send / Combine / Use the team's files: the pressed button says "올리는 중…" / "처리하는 중…" (six languages) with every
  button off from the press until the sync took the answer; a sync that stopped first gives the question back.
  Relinking another folder drops a waiting answer (review).
- New folder: the chat's project and title are read again before the question (only when the shown chat's project was
  cached); `Chat.titleNamed` for 'user' and 'ai'. Older desktop apps get the AI title too.
- Tests: desktop/e2e/folder-new-link.spec.ts fails on dev (folder "새 작업 폴더 1"; no sending state while the server
  holds the changes list) and passes here; tests/unit/b-chat-title-named.test.ts. Desktop e2e folder-new-link,
  folder-sync, folder-side-panel, terminal, terminal-ai: 23 passed. Unit: e-run-card, e-folder-sync, b-chat-titles.
  typecheck and check:prepush OK. One independent review: no blocking issues; its three small points are in.
- Left: a server command longer than about two minutes still ends the panel's sync (request timeout); the question
  comes back with the line saying it could not reach the server.
