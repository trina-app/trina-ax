# A member's turn in a shared or project chat uses all of their own memories, without showing their words

- Date: 2026-12-22
- Status: accepted
- Supersedes: "What the chat sees" of [20261125-auto-memory-shared-chats](20261125-auto-memory-shared-chats.md) (a
  shared chat's turn got only the asker's memories kept in that chat; `replaces`, near duplicates, "already kept" and
  `forget` saw only those); the "memories kept in this very chat" line of
  [20261207-memory-no-provenance-gate](20261207-memory-no-provenance-gate.md) "Kept as they were"
- Branch: feat/shared-chat-own-memories (the owner, 2026-12-22, picked from options: "공유 채팅에서도 내 기억 전부 쓰기")
- Plan: [docs/AGENTS/plan/20261222-0451-shared-chat-own-memories.md](../AGENTS/plan/20261222-0451-shared-chat-own-memories.md)

- **Ask:** in a shared chat the owner asked Trina to mail a quote to a customer. Trina sent it from the personal Gmail,
  because the owner's memory "customer quotes and sales mail go from the company account" never reached the AI: a
  shared chat's turn got only the memories kept in that chat. The owner: "왜 기억을 못해?".
- **Rule:**
  - A member's turn in a shared or project chat gets **all of the asker's own memories**, as in their own chat (the
    same block, budget and cap: prompt.ts `promptMemories`, turn.ts `memoriesForPrompt` of the asker). A guest's turn
    there gets none. Another person's memories never: only the asker's are loaded, and each person keeps their own
    engine session in a shared chat ([20261123-shared-chat-own-session](20261123-shared-chat-own-session.md)), so one
    person's memory block never reaches another's turn. A sub-agent gets none, as before.
  - The memory block of a shared turn adds: everyone here reads the answer and its steps and the memories are the
    asker's alone; use one only where the request needs it (which account or address to send from), quietly; never
    quote, list, sum up or name a memory, or say you remember something about the asker; when the asker asks what you
    remember, point to Settings › Memory and a chat only they see; a memory kept or changed here holds only what the
    asker said here (prompt.ts `sharedMemoryUse`). The shared memory rule (`sharedMemoryRule`) says the memories from
    all their chats are given, no longer "not given to you here: do not guess them". The chat-copy note no longer
    names memories as what was different there.
  - `remember` and `forget` in a shared chat see and change all of the asker's memories (`replaces`, the near-duplicate
    merge, "already kept", `forget`). A step there, which everyone in the chat reads, shows a memory's words only when
    the memory was kept in this very chat (`memories.shared_chat_id`, its words are in the transcript): a change to it
    or a forget of it shows them with 되돌리기, as before. For any other memory the step has no words and no undo (undo
    needs the words): "기억 고침", "이미 기억하고 있음" or "기억 지움" (server/src/chat/i18n.ts `memoryChanged`,
    `alreadyKept`, `forgot`), and the tool result tells the AI not to write them in its answer.
  - In a shared chat a remember step has no words while it runs ("기억하는 중"), nor when it is not kept ("기억하지 않음",
    also an error or "too long"): the call's words may rewrite a private memory. A near copy of a memory kept elsewhere
    that a silent save would not rewrite (the person's own) answers "already kept" with no words; a new memory made in
    place of one kept elsewhere ("replaces" on the person's own) has no words on its step and no mark (review of #1559).
  - **The mark:** a memory kept in a shared chat is still marked with it, as today; the mark now decides only whether a
    step in that chat may show the memory's words. A change in Settings or a private chat sets it back to none (as
    before); so does a change in a shared chat to a memory kept elsewhere (its new words were shown nowhere).
  - Unchanged: who may keep memories on their own in a shared chat (members, from their own words), the guest rule,
    and side chats, scheduled runs, Slack, templates and confidential chats. Those already got all of the person's
    memories (they are the person's own places), and their auto-save rule was not about this privacy concern.
  - The share check (chat/audience-check.ts) still looks for memories only in the answers of a chat's private time.
    The answers of its shared time were written for the people who see it, under the words above.
- **Why:** the asker's preferences (which account sends quotes, how they sign off) are as much theirs in a project
  chat as in their own. Without them the AI does the wrong thing where others watch. Claude Code uses its memory
  wherever the person works, and Claude Code is the floor. The old filter kept private words out of a chat others read.
  The block's words and the steps without words now do that job, without leaving the AI blind.
- **Known gaps:** the model may still paraphrase a memory in a shared answer against the block's words (measured in
  the memory eval, P1 and P2). A forget of a private memory from a shared chat has
  no undo there; Settings › Memory has the list.
- **Left out:** steps filtered per viewer; asking before using a memory in a shared chat.
- **Tests:** tests/unit/auto-memory-shared.test.ts (all own memories in a member's turn, the other member's turn gets
  none, `replaces` / "already kept" / `forget` of a private memory with no words on the stored steps, a chat memory's
  steps with undo, marks; the live frames another member receives and the skip and error paths carry no memory words),
  b-shared-chats.test.ts (promptMemories for a member, a guest and a sub-agent; the block's
  shared words), b-share-existing-chat.test.ts; memory eval P2 (tests/ai-scenarios/memory-eval.ts).
- **Version impact:** minor (the AI in shared and project chats now follows the asker's memories: behaviour people see).
