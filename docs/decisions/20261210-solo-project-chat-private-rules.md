# A project or shared chat nobody else wrote in follows private-chat rules

- Date: 2026-12-10
- Status: accepted
- Supersedes: the per-place browser notice of [20261126-shared-chat-own-tools](20261126-shared-chat-own-tools.md); in
  part [20261118-shared-chat-connections](20261118-shared-chat-connections.md) (every change asks in a shared chat)
  and the "Auto off in shared and project chats" rule of [20261206-terminal-auto-mode](20261206-terminal-auto-mode.md),
  for chats only one person wrote in
- Branch: feat/solo-project-chat-private-rules (the owner, 2026-12-10)

- **Ask:** the owner, 2026-12-10, on how often the app asks compared with Claude Code: "클로드 코드는 자유롭게 보잖아.
  왜 더 못한 길로 계속 가는걸까?" and "빡세게 병렬로 ㄱㄱ". The asks audit found the multiplier: team project chats are
  shared chats by default (migration 292), so a project chat nobody else ever wrote in ran every strict shared-chat rule.
- **Rule:** one helper decides it, `server/src/chat/solo-chat.ts` `soloChat`. A shared or project chat is **solo** for a
  person while nobody else wrote in it (a chat message or a people message) and no guest is in it. Once a second person
  wrote or a guest was found, the chat is marked (`chats.not_solo_at`, migration 709) and is never solo again, for anyone,
  even after the message is deleted or the guest leaves. The stricter rules apply from the moment another person writes
  (the turn reads it live). The mark is also set the moment a second person's chat or people message is stored, or a
  guest's (`noteChatWriter`), so a deleted message never leaves the chat solo. A shared project chat's or people chat's
  audience never holds a guest but its creator (chat/shared.ts chatAudienceOf, chat-audience.ts resolveSubjects), so
  there is no other moment a guest joins one; the turn and the chat lists use one guest check (`guestInChat`). A solo chat follows the private-chat rules:
  1. Auto mode for the AI's commands works there (server `terminal-auto.ts`, the desktop app through `shared.solo` on the
     call, the web pill through `Chat.shared.solo`). It stays off where someone else wrote or a guest is.
  2. Changes at a connected service use the private-chat rules: the connection's own rule, the person's Always, the
     "you asked for it" skip and an earlier yes in the chat (`connections/tools.ts` `strictShared`). Which calls are
     reads and when a team card offers Always: [20261210-connector-reads-no-ask](20261210-connector-reads-no-ask.md); its
     "shared chat" rules hold only where the chat is not solo.
  3. The read card ("The AI wants to read {sources}. {m} of the {n} people…", and its skill, copy and save forms) does
     not come for the person's own things: their folder, and what their own browser, terminal or connections bring. The
     project's other members still see a solo chat, so a team place some of them cannot open (a group's folder, someone
     else's file shared with the person, a room) keeps its card (independent review of #1350: anything else would show
     it to them silently), and so does a copy of the person's own things into the chat's own files or work folder (everyone
     who sees the chat opens those as files, now and later). What goes without a card is recorded as the person's yes, as the own-folder skip of
     20261123-do-then-undo: the people who see the chat now see the answer, someone added later does not. Where the card
     shows, its yes holds for that place in the chat for 12 hours (`chat_card_approvals` `shared_read`, the same or fewer
     people who cannot open it), not only for the answer. Not with a guest; a no is never kept. The Auto pill says how
     many people see the chat, so a solo chat never reads as a private one.
  4. No one-time "other people in this chat can see…" notice (connections, Drive, Slack, terminal, browser). Where it
     still shows, the browser's is once per person like the others (`seen:browser:*`; rows kept per place count).
  5. Auto mode (cards) decides a connector change that reaches nobody else and deletes nothing (`connector_change`,
     `auto-if`): not a send to other people, a delete, `api_request`, team files or code an app runs. Its floor still
     holds (no guest, no other people's words in the chat).
- **Why:** in a chat only the person wrote in, nobody else's words can steer the AI, which is what the strict rules
  guard. Claude Code asks once per tool and never because a session is visible to others. The chat footer already says
  how many people see the chat.
- **Left out:** the web address card (url-gate, another change), the terminal command checker, folder pick and "team
  files came in" (free-reads change), answer/project share and Slack post (just-sends change), the save-wider and
  folder-access cards, and the audit's "keep" rows (room cards, the browser change card after others wrote, sends to
  other people, cost, deletes).
- **Tests:** `tests/unit/g-solo-chat.test.ts` (the helper; each changed ask solo against another person's message),
  `tests/unit/b-terminal-auto-mode.test.ts`.
- **Version impact:** minor (fewer cards, Auto in more chats; one additive migration that older builds ignore).
