# A chat's title menu leaves out what the list and the header already do; a phone answer's row is 복사 and ⋯

- Date: 2026-12-12
- Status: accepted
- Supersedes: in part, [20261126-shared-menus.md](20261126-shared-menus.md) (a chat's title menu no longer offers pin /
  unpin or "볼 수 있는 사람"; the one order is unchanged)
- Branch: feat/ux-cuts-chat (the owner delegated the picks to the agent and an independent UX reviewer, 2026-12-11)

- **Ask:** the 12-11 UX review found the same action twice in a chat: 상단에 고정 in the title menu and in the chat
  list, 볼 수 있는 사람 in a phone's ⋯ and on the header's faces, 링크 복사 in ⋯ and in the who-sees dialog, every action
  of a phone's newest answer in a row under it and again in its long-press sheet, and "파일 1개 저장" under an artifact
  card that already says it was saved.
- **Rule: the title menu.** A chat's title menu (and a phone group chat's ⋯) has no 상단에 고정 / 고정 해제: pinning is
  the chat list's ··· and long press (components/chat/chatMenuItems.tsx), for anyone who sees the chat. It has no
  볼 수 있는 사람: the header's faces open the same dialog. 링크 복사 is not in it wherever the faces open the who-sees
  dialog, which has 링크 복사 (any chat shared with people, also one I only see); a project chat, whose faces open the
  project's members, keeps it. Where the header has no faces to tap (a phone's group chat on a server where every chat is
  confidential reads none), the ⋯ keeps 볼 수 있는 사람 and 링크 복사, so both still have a way in. 나만 보는 새 채팅에서 이어 하기 stays. A phone project chat's ⋯ reads 이 채팅의 댓글 (N) ·
  이 채팅의 파일 (N) (only with files) · 알림 설정 · 링크 복사 · 이름 바꾸기 · '…' 프로젝트 열기 · 대화 열기 · 나만 보는 새
  채팅에서 이어 하기 · ── · 숨기기 / 삭제 (rooms are 대화, Trina chats 채팅).
- **Rule: a phone answer's row.** On a touch screen under 768 px the answer's row shows 복사 and a ⋯ that opens the same
  sheet as a long press (the other actions, 텍스트 선택, the model as its title). A computer keeps every action in the row.
- **Rule: one note per saved file.** "파일 N개 저장" is left out when each file it lists is a new file with its artifact
  card in the same answer; the card's small line says the folder ("내 파일 › 아티팩트"). A list with an edit, a move, a
  file without a card, a conflict, a refusal or a file in the trash stays. The card list (GET /api/chats/:id/artifact-docs)
  gives each artifact's `path` for this (optional: an older server's cards keep "드라이브에 저장됨" and the note).
- **Tests:** web/test/unit/chat-title-pin.test.tsx, ux-cuts-chat.test.tsx; e2e ux-cuts-chat.spec.ts (1440 and 390),
  chat-pins.spec.ts (pin and unpin from the list menu).
- **Version impact:** patch (UI only).
