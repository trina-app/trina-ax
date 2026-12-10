# @person mentions come back in a shared chat's main box; they never start Trina

- Date: 2026-12-10
- Status: accepted
- Supersedes: [20261122-ai-session-no-main-mention](20261122-ai-session-no-main-mention.md)
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md), Phase 3a item 8; the owner Dion, 2026-12-10)

- **Ask:** with a shared chat as a group chat ([20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md)),
  people mention each other where they talk: in the main box.
- **Rule:** "@" in a shared chat's main box opens the list of the people who see the chat now (Trina first, as
  "@트리나"). The server keeps a mention only for a person who sees the chat now and passes its gate for themselves,
  never the sender; the rest are dropped without a word (the thread rule). **An @person never starts Trina**; only
  "@트리나" in the text does (since [20261210-group-chat-at-only](20261210-group-chat-at-only.md); a reply to her answer starts with it). A mention rings like a room mention (an 알림 row,
  push, desktop notice, sound) at the levels 모든 메시지 and 멘션만, and nothing at 끄기, as rooms do.
- **Why the old rule went:** in 2026-11 every main-box message went to the AI, so "@dion ㅎㅇ" was answered by the
  AI; now a people message goes to people only.
- **Tests:** a mention of someone outside the chat is dropped; a people message with a mention starts no turn; the
  ring follows the level.
- **Version impact:** minor (with Phase 3a).
