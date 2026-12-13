# Everyone a chat is shared with opens every file of "이 채팅의 파일", read only, for as long as they are in it

- Date: 2026-12-13
- Status: accepted
- Supersedes: Rules 1, 2 and 5 of [20261121-share-chat-files.md](20261121-share-chat-files.md) (the copy step at
  share time and the "ask to add it" dead end) for this app; its copies already in chats stay and still open
- Branch: fix/chat-files-follow-membership (plan [20261213-0319-chat-files-follow-membership.md](../AGENTS/plan/20261213-0319-chat-files-follow-membership.md);
  the owner, 2026-12-13)

- **Ask:** the owner shared a private chat ("플로라 클러스터 녹음 전사·회의록") with the group leads. The chat had
  written `민재 KPI 통화 - 전사본.md` and `- 회의록.md` in the owner's own folder; leads opened 회의록 and not 전사본.
  "기본적으로 이 대화의 모든 파일들이 공유되어야 하는 거 아닌가?"
- **Cause:** sharing never gave access to the files; the Share dialog offered to copy the files the chat "made"
  (`madeInChat`). 전사본 was written by `write`, then replaced in the next answer by `copy_files` from the chat's work
  folder. A later write counted only from write/edit/make_file/edit_hwp/stamp_pdf, so 전사본 was not offered and stayed
  the owner's alone. 회의록 was copied, so the work card also listed it twice (original and copy).
- **Rule 1, the chat decides who reads its files:** in a chat shared with people, everyone who sees the chat now opens,
  read only, every team file the chat lists as its own: what an answer of it saved (not put in the trash since) and
  what someone uploaded to it. Wherever it is (someone's own folder included) and however the chat wrote it (write,
  edit, a hand-over from the work folder, make_file, a copy). Nothing is copied and no grant is stored: the server works
  it out at each read (`server/src/chat/chat-file-grant.ts`).
- **Rule 2, only that file, only as it is:** the file must be the one the chat wrote: since the newest 'create' at its
  path a turn of this chat created or changed it (a file deleted and made again elsewhere at the same path is not the
  chat's). The read is the writer's own, so it reaches exactly what they can read now; the writer must still see the
  chat. An answer hidden from someone (shared-answers.ts) hides its files from them too. No listing of the folder, no
  search, no versions, no thumbnail, no write: someone's own folder is written only by them (the reason of
  20261121-share-chat-files.md stands). Editing together stays with chat files (`chat:files/`).
- **Rule 3, membership:** taken out of the chat (by name or with their group), a person loses this access at the next
  read. Access they have another way (a file share, a group folder, a project) is the folder rules' own and stays.
  Guests and people of a side chat's room follow the chat's own audience (a guest is never in a chat shared with people).
- **Where:** the file routes take `chat=<id>` (GET /api/files/content, /download, /preview); the side panel sends it for
  a file opened from a chat (a link in an answer, the work card, "모두 보기"). Without it, or with a chat that does not
  list the file for the caller, every route answers exactly as before (the same 404). The AI of anyone in the chat reads
  such a file with its read tools (`FileService.readAuth`, counted as a grant read: someone else's words are in the turn).
- **Share dialog:** the "파일도 같이 공유" checkbox and its copies go. While the chat is (or is about to be) shared, one
  quiet line under the people: "이 채팅의 파일 N개도 함께 볼 수 있어요." No new card or warning
  (memories sharing-model, shared-connector-warn-once). The audience still sends `madeFiles` for an older app.
- **Left out:** following a file after it is moved or renamed outside the chat; HWP page previews and an HTML page's
  embedded files through the chat (they open with Download); the server's `file-access` ask flow stays for older apps.
- **Tests:** tests/unit/chat-file-grant.test.ts; tests/security/chat-file-grant.test.ts; web/test/unit/chat-share-dialog.test.tsx;
  web/test/e2e/share-chat-files.spec.ts (1440 and 390).
- **Version impact:** minor (a new optional `chat` query on three file routes and `ChatAudience.chatFiles`; no migration).
