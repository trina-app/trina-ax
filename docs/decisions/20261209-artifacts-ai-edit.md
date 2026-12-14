# Editing an artifact through the AI runs as the editor's own restricted edit session: one artifact, read and edit only, one at a time

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-ai-edit (artifacts phase 1, PR 8; design `docs/design/artifacts.md` §6.4, §7, §10.5, §11 in PR
  #1300; stacked on PR #1323)
- Plan: [20261209-2104-artifacts-ai-edit](../AGENTS/plan/20261209-2104-artifacts-ai-edit.md)

- **Ask:** the owner wants artifacts phase 1 fast, and said to take the design doc's proposals for its open questions:
  Q5 (the limits in §7.4).
- **Rule:**
  - **Who may ask.** Anyone with edit on the artifact (§6.1, §7.1): its owner, someone the folder rules let write its
    file, or someone with an edit grant on its share (decision 20261209-artifacts-share). A view grant or a reader gets
    403 `read_only`. A guest gets 403 `guest`, and someone the artifact doesn't open for gets the 404 of a missing one. A
    confidential artifact gets 409 `artifact_confidential`: its changes stay in its own confidential chat (§6.3).
  - **An edit session, not inline.** Each request (`POST /api/artifact-docs/:id/edits`) is a turn in a new private chat
    of the editor, marked by its row in `artifact_edit_requests` (migration 373) and hidden from the chat list
    (`chat/internal-chats.ts`). The turn is **restricted** (`chat/turn.ts` `artifactEdit`): its own short instructions,
    no team rules, skills, memories, project, attachments, browser, sub-agents, web search, connections or cards. It runs
    on the editor's engine and is billed to the editor (§7.4). When the request ends, the chat is purged. The request
    words, the AI's short reply (up to 500 characters) and the saved version stay on the row.
  - **Its tools.** Exactly `artifact_doc` plus the always-listed file tools (`read`, `write`, `edit`, `glob`, `grep`,
    `list`), which refuse every call. `artifact_doc` checks the session itself on every call (turn → chat → a running
    request of the same person, `edit-session.ts editSessionOf`). It allows only `read` and `edit` of that one artifact.
    `templates`, `create`, `restore` and any other id are refused. Outside a session, the tool stays on the folder rules
    alone.
  - **The scope rule (§6.4).** The session opens the artifact with `{ grants: true }`, so an edit grant reads it as its
    keeper and writes through the keeper-write path (`store.ts saveVersion`): only that file, pinned by inode and birth
    time, refused as `stale` when it changed since it was read. What it shows the AI has every picture the editor cannot
    open replaced by `.artifact-hidden/picture.png`. This applies through a grant and through the folder rules alike,
    because a picture's path names a folder. No path of the file or of a hidden picture appears in any text the tool
    returns: problems and errors are scrubbed too. The creator's source chat is never named to anyone else. New pictures
    are grounded with the editor's own rights, and pictures already in the artifact stay allowed (they are drawn through
    the artifact).
  - **The words kept with the version** are the words the editor typed in the box, never the AI's `request` argument.
    Their `request_scope` is `all`, because the box belongs to the artifact and everyone who opens it sees its history.
    For a confidential artifact it would be `asker`, but those are refused above, by the route and by the tool itself in
    a session. In the request list, someone
    else's words and the AI's reply are shown to the asker only. Others see who asked and the state.
  - **Lock and queue (§7.2).** One running request per artifact; up to 3 more wait in order (409 `queue_full` beyond).
    Each runs on the newest version, and a patch on an older one is `stale`, so the AI re-reads and re-applies. A
    request runs for at most 3 minutes; past that its turn is stopped and it fails as `timeout`, unless it already saved
    a version. A request that waited more than 20 minutes is dropped. When its turn comes, the asker's right to edit is
    checked again (`gone` if it went). It is evaluated on read and on a one-second timer while anything waits or runs.
    At server start, requests the last process left running or waiting are settled at once (`resumeEdits`), so their
    chats are purged and the caps keep running without anyone opening the artifact. A save that comes after its request
    ended is refused: the tool checks the row again right before it writes.
  - **Every other change takes the lock.** The viewer's Restore answers 409 `busy` while an edit runs or waits. So do
    `artifact_doc` `edit` and `restore` from an ordinary chat: they refuse with `busy`, after the read check, so only
    someone who opens the artifact learns of it. No edit starts while any of these is being saved
    (`edit-session.ts withRestoreLock`), and a restore being saved counts as a running edit for the queue's room. The
    session's own edits are the running edit itself. This closes the gap the review of #1312 noted.
  - **Limits (§7.4, Q5):** 10 requests per person per artifact per 10 minutes, 120 per person a day, 30 per artifact
    (everyone together) per 10 minutes, counted from the rows. 429 with `limit` and `retryAfter`, after the access checks
    (someone who may not ask never sees a 429). A request that never got a turn (`no_ai`, `gone`, or a turn that could not
    be queued) is refunded (`counted` 0).
  - **Audit (§6.5):** `artifact.edit` with the version, when a request saved one.
  - **The viewer.** The 수정 요청 box sits above the history in the side column. On a phone the side column becomes a
    bottom bar, [수정 요청] [기록], each opening a sheet. The box shows "만드는 중… (v6)" for one's own running request,
    "{who} 님의 요청을 처리하는 중이에요" for someone else's, the queue line for a waiting one, and the last outcome
    with the AI's reply. The page polls every 1.5 s while anything runs or waits, and the new version appears when it is
    saved.
- **Why:** a separate restricted session is the only way to be sure the editor's turn carries nothing of the creator
  (their chat, memories, instructions) and nothing of the editor's other work into the artifact. The tool checking the
  session itself means a mistake in the turn's tool list still can't widen it. Reusing the keeper-write path and the
  picture grounding keeps one rule for restores and AI edits.
- **Not done here:** realtime `artifactDoc.updated` (the viewer polls while something is active), "채팅에서 계속"
  (continue the session in a chat of one's own), cancelling a waiting request, and number grounding.
