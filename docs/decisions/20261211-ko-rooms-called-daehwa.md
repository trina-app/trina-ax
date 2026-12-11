# Korean: the rooms surface is 대화, not 대화방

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
- **Open (listed in the PR, not changed here):** a few Trina-chat labels say 대화 too (the project row's 새 대화 beside
  대화 열기, Settings' "대화" for a Trina chat, the 알림 line "트리나가 대화에 답했어요"). The settled rule is 채팅 for Trina,
  대화 for people (20261209-simple-member-ui-team-talk); moving those to 채팅 is the owner's call.
- **Other languages:** unchanged (en conversation / chat, ja トーク, es conversación, id percakapan, zh 聊天).
- **Version impact:** patch (Korean wording only; no keys, no protocol).
