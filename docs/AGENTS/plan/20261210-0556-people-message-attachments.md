# Photos and files on people messages in a shared chat

- Date (UTC): 2026-12-10 05:56
- Branch: `feat/people-message-attachments`
- Status: done
- Where: server/src/chat (people-messages, chat-files), server/src/uploads, shared/src/api, web chat. Why: chat and
  files are Team AX core (docs/REPOSITORY-RULES.md).
- Version impact: minor (a visible new ability in shared chats; additive migration)

## Goal

The owner: "사람에게 보낼때도 사진 같은거 파일같은거 첨부할 수 있지 않아??". With the box on 사람들에게, a message can
carry photos and files (several at once; +, paste, drag and drop), with or without text, as in Slack or KakaoTalk.

## Scope

In:
1. `chat_people_messages.attachments` (migration 486, additive; JSON as `messages.attachments`).
2. Send: `SendPeopleMessageBody.attachmentIds` (empty text allowed with files). The same pipeline as a message to
   Trina in the same chat (routes/chats.ts attachments → sharedUploads → the shared-chat check → attachCopies for a
   chat shared with people), so the files are stored where this chat's Trina uploads already go: a chat shared with
   people keeps them with the chat (chat/chat-files.ts, source 'chat'); a project's chat puts them in the project's
   chat-attachments folder as team-file references (uploads/shared-chat.ts). No new store, no new access rule.
3. Access: a chat file counts as sent when a people message carries it (ChatFiles.sent/carriers), so whoever sees the
   chat now opens it and nobody else (chatFor 'view' + seesChatFiles); a person removed loses it with the chat. Team
   references follow the folder rules. Unsent sweeps (chat files, team refs) and the chip discard count people
   messages as senders. A deleted people message drops its attachments.
4. Show: `PeopleMessage.attachments` as each viewer may see them (ChatStore.attachmentsOf); photos as thumbnails, other
   files as a file row (the existing AttachmentView), clicking opens the preview beside the chat.
5. Trina: peopleForPrompt lists the files (names, and the chat place path / team path) in the people message she
   reads, never their contents; she opens them with the existing file tools.
6. Notices: the push line uses the message's files ("Sent a photo" …, existing 6-language words); a reply's quote of a
   files-only message says so (ReplyQuote.files). Notice and push rules unchanged.
7. Guests: the existing upload rule decides (a guest may attach only where the upload route lets them).
8. Fork (새 채팅으로) copies a people message's attachments by reference, as for messages.

Out: editing a message's attachments after sending; a live refresh of a people message's tile when its chat file gets
a new version (shown on the next read). (Exports list the files: added after the security review.)

## Steps

1. Plan (this), decision file, migration 486.
2. shared API: attachmentIds, PeopleMessage.attachments, ReplyQuote.files.
3. Server: people-messages send/list/out/delete/fork/prompt; chat-files carriers; team-refs sweep/discard;
   message-notices push; reply-quote files.
4. Web: Composer (+ in people mode, paste, drop), store/peopleMessages (attachmentIds, local tiles, retry),
   GroupChat PeopleMessageView tiles, files-only text in quotes, mock server.
5. i18n (6 languages), docs:api, changes file.
6. Tests: unit (server + web), security (non-member, removed member, guest, limits), e2e group-chat at 1440 and 390.

## Decisions

docs/decisions/20261210-people-message-attachments.md. Builds on 20261210-shared-chat-group-chat.md.

## Risks

Migration number (486: origin/dev's highest in B's range is 485 after merging dev). Access: a people message must never widen who may open
a file (only `sent()` changes, and only for messages of the same chat). Push text: unchanged rules (safe ops,
confidential, unsafeForPush on a file name).

## Tests

typecheck, check:prepush, test:web, engine-prompt-pin, tests/unit people-messages, tests/security
people-message-attachments, web e2e group-chat.

## Result

Built as planned. Also: the work card's file list includes people messages' files; a files-only message has no bubble,
Copy or "Ask Trina"; the push line of a files-only reply says what was sent instead of the quote. Pre-existing guest
rule confirmed by the security test: a guest of a project may upload into their own project chat while the project's
folder is theirs to write, and loses it when narrowed to read.

Security review of #1344 (fixes F1-F3): a chat file chain held by another person's version or another chat's reference
is never swept or discarded as unsent (`ChatFiles.held`); a file a hidden answer (k group) carries can't be sent again and
is never named in a push or Slack line; both exports list people messages' files.
