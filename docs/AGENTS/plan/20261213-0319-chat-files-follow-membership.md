# Everyone a chat is shared with opens every file of "이 채팅의 파일"

- Date (UTC): 2026-12-13
- Branch: `fix/chat-files-follow-membership`
- Status: done
- Where: server/src/chat, server/src/routes/files.ts, server/src/files/service.ts, web/src (FileBody, ChatShareDialog). Why: the access rule lives with chat sharing (docs/REPOSITORY-RULES.md)
- Version impact: minor (a new optional `chat` query on three file routes and a new optional audience field; no migration)

## Goal

Owner report 2026-12-13: a private chat made `민재 KPI 통화 - 전사본.md` and `- 회의록.md` in the owner's own folder. The
owner shared the chat with the group "leads"; leads opened 회의록 but not 전사본. The owner's rule: when a chat is
shared, everyone it is shared with opens every file listed under "이 채팅의 파일", however the file got there.

Root cause (read from the server's own records): sharing never gave access to the files themselves. The Share dialog
offered to COPY the files the chat "made" (chat/chat-files-share.ts madeFilesOf → chat/shared-actions.ts madeInChat).
전사본 was written by `write` in the first answer, then in the second answer replaced by `copy_files` from the chat's
work folder (`detail: {tool: 'copy_files', from: 'work folder'}`). madeInChat accepts later updates only from
write/edit/make_file/edit_hwp/stamp_pdf, and handedOverInChat only when the file was *created* by a hand-over, so
전사본 counted as "not made here", was never offered, and stayed the owner's alone. 회의록 (write, then edit ×5) was
offered and copied, which is also why the card showed a second 회의록 (the copy next to the original).

## Scope

In:
- One server rule (chat/chat-file-grant.ts): in a chat shared with people, someone who sees the chat may READ a team
  file the chat lists as its own (an answer's saved files, an upload of a message), when the chat wrote the file as it
  is now, the answer is not hidden from them, and the person who wrote it can still read it. Nothing is copied, no grant
  row is stored: it follows the chat's audience at every read, so a file saved later is included and someone taken out
  loses it at once (other routes to the file stay as they are).
- The file routes take `chat=<id>`: content, download, HEIC preview. The side panel sends it for a file opened from a
  chat. Versions, the Files screen, search and writes do not change (read only, the current file).
- The AI's read tools in that chat open such a file the same way (FileService.readAuth).
- The Share dialog: the "파일도 같이 공유" copy step goes; one quiet line "이 채팅의 파일 N개도 함께 볼 수 있어요".

Out: write access to someone's own folder through a chat (users/<id>/ stays written only by its owner); following a
file after it is moved or renamed outside the chat.

## Steps

1. chat/chat-file-grant.ts: chatTeamFiles + chatFileReader.
2. routes/files.ts: content, download, preview fall back to the chat's rule with `chat`.
3. files/service.ts TurnFiles.chatReads + readAuth; chat/turn.ts sets it for chats shared with people.
4. shared API: `chat` on ContentQuery, DownloadQuery, preview's query; ChatAudience.chatFiles.
5. web: FileBody/api pass chat; ChatShareDialog line; i18n in 6 languages; mock server.
6. Decision file, changes/ note, tests (unit, security, web unit, e2e).

## Decisions

docs/decisions/20261213-chat-files-follow-membership.md (amends 20261121-share-chat-files.md).

## Risks

Security: a member must reach nothing outside the chat. The rule fails closed (any lookup error: no access), never
lists files, never writes, and checks the chat, the answer, the path's history and the writer at every read.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/chat-file-grant.test.ts, tests/security/chat-file-grant.test.ts,
web unit for the share dialog, web e2e share-chat-files.

## Result

Built as planned. The server keeps sending `madeFiles` in the audience for an older app (its copy step still works
there); this app shows only the line. HWP page previews and an HTML page's embedded files are not read through the
chat (Download works). After the security review (grade B, two leaks): the grant binds the file's current sha256 to
one of this chat's own writes in an answer the reader sees, since the last delete; the routes read the path as checked;
the dialog's count matches what opens and says that an edited file opens whole. Tests: tests/unit/chat-file-grant.test.ts, tests/security/chat-file-grant.test.ts, the dialog's
web unit test and web/test/e2e/share-chat-files.spec.ts rewritten for the rule.
