# A shared chat's comments take "@전체" (@everyone), and a chat the whole team sees takes it only from owners and admins

- Date: 2026-12-21
- Status: accepted
- Supersedes: none (adds to [20261211-comments-under-answers](20261211-comments-under-answers.md) and the archive's
  "@전체")
- Branch: feat/comment-mention-everyone (the owner, 12-21: "여기에 all 이 없는게 아쉬운데?"; plan
  [20261221-0223-comment-mention-everyone](../AGENTS/plan/20261221-0223-comment-mention-everyone.md))

- **Ask:** the "@" list of the 댓글 panel listed only people; the owner wants an "everyone" choice there, as rooms have.
- **Rule:** the comment box's "@" list shows the rooms' "@전체" row (same word per language, same icon and hint "이
  대화의 다른 {n}명에게 알림") when the server offers it (GET …/mention-people `everyone`: how many it tells, 2+; under an
  answer without the people that answer is hidden from, so the number is who is told). A send with fewer than 2 to
  tell (someone left since) goes as plain text: no mark, plain notices. A comment whose text then has "@<word>" (the rooms' roomMentionAllIn) goes with `mentionsAll`:
  everyone a single "@name" may notify (the people who see the chat now and pass its gate; never the writer; nobody an
  answer is hidden from) gets the same mention notice. The comment keeps a mark (chat_people_messages.mentions_all,
  migration 494) that draws the word as a mention; an edit keeps it while the word stays and never adds it.
- **Limit:** as the rooms' everyone room (owners and admins only), a chat that every active member of the team sees
  (a team-wide project's chat, a chat shared with everyone) takes "@전체" only from an owner or admin (403
  chat_mention_all, not offered in the list). Smaller chats: anyone who may comment.
- **Why:** reuse one mechanism (the word, the row, the text check) rather than a second one; a team-wide chat would
  otherwise let any member ping the whole company, which the rooms already decided against.
- **Left out:** the shared chat's main box (it always asks Trina; its "@name"s ride on the Trina message, a separate
  path); the rooms' "N people, send?" confirm card (no extra UI).
- **Version impact:** minor (a new feature; additive API fields and migration).
