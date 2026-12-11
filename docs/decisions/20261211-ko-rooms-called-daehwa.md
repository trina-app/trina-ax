# Korean: 대화 is the rooms only, 채팅 is a Trina chat (대화방 is gone)

- Date: 2026-12-11
- Status: accepted
- Supersedes: the Korean name 대화방 in [20261121 plan "the project room is 대화방"](../AGENTS/plan/20261121-0222-ko-daehwabang-wording.md),
  in "Rule, names" of [20261209-simple-member-ui-team-talk](20261209-simple-member-ui-team-talk.md) ("the rooms rail
  item, when shown, is 대화방"), in [20261209-simple-member-ui](20261209-simple-member-ui.md) and in "Names" of
  [20261210-rail-order](20261210-rail-order.md) (대화방 stays 대화방). Order and everything else in them stay.
- Branch: feat/ko-rooms-daehwa (the owner Dion, 2026-12-11: "대화방 말고 대화라고 하자")

- **Ask:** call the Slack-like rooms surface 대화 in Korean, not 대화방.
- **Rule:** every user-facing Korean 대화방 reads 대화, with the particles of a word that ends in a vowel: 대화가, 대화를,
  대화에, 대화로, 대화와, 대화예요. The rail item and the phone tab are **대화**; "대화방에 보내기" is **대화에 보내기**; the
  project's room is **프로젝트 대화** and its button **대화** / **대화 열기**; "팀 대화방" in Team settings is **팀 대화**.
  A line that would then say 대화 twice for two things says it once and names the other (프로젝트 대화와 그 지난 메시지).
- **Kept:** the archive's headings and older decision files (quoted by title), code comments, CHANGELOG history. The AI
  still takes 대화방 (and 채팅방, 방) after a room's name in what people type (server/src/rooms/reader.ts).
- **Rule, one word each (the owner, 2026-12-11, after the PR listed the collisions):** in Korean, **대화** means the
  rooms only (channels, DMs, group chats, a project's room); **채팅** means a chat with Trina only (private, shared,
  project, side chat, confidential). Every Trina-chat label that said 대화 now says 채팅: the project row's **새 채팅**,
  **채팅 {n}개**, **채팅 없음**, **기존 채팅 가져오기**; 알림 **트리나가 채팅에 답했어요**; Settings › 허용 **채팅**, **공유 채팅에서
  …**; ⌘K **나만 보는 새 채팅에서**; 기밀 채팅, 공유 채팅, 채팅이 너무 길어졌어요, the memory notes, account deletion,
  connectors ("내 채팅에서"), onboarding drafts, the Chrome side panel's **새 채팅**. Where 대화 only meant "what was said"
  in a Trina chat it says 내용 (지금까지의 내용, 지난 내용 전체).
- **Kept as 대화:** room words ("대화에 보내기", "이 대화", the side chat's "이 대화에 대해 묻기", room notices), the share
  dialog's **이 대화** (the side chat's room when its name is unknown: a room, so 대화 is right), e-mail threads ("메일
  대화"), customer conversations of an outside app, and words that cover both ("파일·대화 내용" in push privacy lines).
- **Other languages:** unchanged (en conversation / chat, ja トーク, es conversación, id percakapan, zh 聊天).
- **Version impact:** patch (Korean wording only; no keys, no protocol).
