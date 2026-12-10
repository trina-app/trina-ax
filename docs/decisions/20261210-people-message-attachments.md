# A message to people in a shared chat can carry photos and files

- Date: 2026-12-10
- Status: accepted
- Supersedes: none (extends [20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md), "Rule, people messages")
- Branch: feat/people-message-attachments (plan: [docs/AGENTS/plan/20261210-0556-people-message-attachments.md](../AGENTS/plan/20261210-0556-people-message-attachments.md); the owner Dion, 2026-12-10: "사람에게 보낼때도 사진 같은거 파일같은거 첨부할 수 있지 않아??")

- **Ask:** with the box on 사람들에게, attach photos and files as in Slack or KakaoTalk: several at once, by +, paste and
  drag and drop, with or without words.
- **Rule, where they are kept:** exactly where the same chat's messages to Trina keep theirs, through the same steps
  (routes/chats.ts: the sender's uploads and team files of this chat, a computer upload from before the share as a
  reference, a "My files" file some people cannot open as a copy kept with the chat). A chat shared with people keeps a
  computer upload with the chat (`chat/chat-files.ts`, source `chat`); a project's chat puts it in the project's chat
  attachments folder as a team-file reference (`uploads/shared-chat.ts`). No new store and no new access rule. The
  limits are the upload's (50 MB a file, the blocked and mismatched types, the storage check, the guest's limit, at most
  `MESSAGE_ATTACHMENTS_MAX` files a message).
- **Rule, who opens them:** a people message makes a chat file "sent" (`ChatFiles.sent`/`carriers` read
  `chat_people_messages.attachments` beside `messages`), so whoever sees the chat now opens it (chatFor 'view' and
  `seesChatFiles`) and nobody else; someone taken out of the chat loses it with the chat. A team-file reference is
  opened by each person's own access, as before. Each viewer gets the list as they may see it (`ChatStore.attachmentsOf`).
  A deleted people message drops its files from the message. In a chat shared with people, a chat file nothing carries
  any more is its uploader's again, and the unsent sweep takes it a day later, unless the chain is held by someone else:
  another person's version in it (theirs, or the AI's for their turn) or another chat that points to it (a fork's copy):
  then it is kept (`ChatFiles.held`). In a project chat the file stays in the project's chat attachments folder, a team
  file like any other there; only the message's reference goes.
- **Rule, hidden files:** a file an answer kept from people who may join carries (`ChatFiles.kCarried`: a connection's)
  is never sent again by its person, to Trina or to the people: the send's lookup does not find it. A push or Slack line
  never names such a file.
- **Rule, export:** the owner's team export and each person's own export list a people message's files (the team export
  by name; a person's export names the files kept with the chat and counts team folder files).
- **Rule, how they show:** above the words, photos as thumbnails and other files as a file row (the existing tile);
  a click opens the image viewer or the preview beside the chat. A photo or file sent alone has no bubble, no Copy and
  no "트리나에게 묻기".
- **Rule, Trina:** the people-words block she already reads lists each message's files by name and place (the same
  lines as a message's own `<attachments>`: `chat/attachment-lines.ts`), never their contents; she opens one with her
  file tools as the person she answers.
- **Rule, notices:** the push line of a message with no words says what was sent with the existing six-language words
  ("Sent a photo", "Sent 2 files", "Sent a file: name" only for a file kept with the chat); a quote of such a message
  carries `files` and says the same. The notice levels, safe operations, confidential chats and `unsafeForPush` (a file
  name too) are unchanged.
- **Rule, guests:** the upload rule decides: a guest may attach where they may upload today (a chat shared with them;
  a project chat whose folder they may write), never another person's file.
- **Data:** `486_b_people_message_attachments.sql`, additive: `chat_people_messages.attachments` (JSON, default `[]`).
- **Left out:** changing a message's files after sending; a live update of a people message's tile when its chat file
  gets a new version (shown on the next read).
- **Tests:** `tests/security/people-message-attachments.test.ts`, `tests/unit/b-people-message-attachments.test.ts`,
  `web/test/unit/group-chat.test.tsx`, `web/test/e2e/group-chat.spec.ts` (1440 and 390).
- **Version impact:** minor (a visible new ability in shared chats; additive migration).
