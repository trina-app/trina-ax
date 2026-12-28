# After a one-tap share, the app opens that conversation at the message just sent

- Date: 2026-12-15
- Status: accepted
- Supersedes: the toast part ("the toast says where with Open") of [docs/decisions/20261214-share-in-one-tap.md](20261214-share-in-one-tap.md)
- Branch: fix/share-in-open-chat (the owner, after sharing a photo from the iPhone's Photos app: "해당 채팅방에 보내고
  나면 바로 그 채팅방이 보여야지")

- **Ask:** after one tap on a conversation in the share sheet, the sheet closed with a toast ("Sent to …", Open) over
  whatever page was there. Show that conversation right away.
- **Rule:** once the files are up and the message is on its way, the sheet closes and the app opens that conversation
  at its bottom, with the message just sent in sight, as Slack and KakaoTalk do. No toast: the message in the
  conversation is the confirmation. The room page goes to the bottom for any send of mine that shows there, from its
  own box or from outside (store/rooms.ts `freshSend`), and a room left part way up a moment ago opens at the bottom
  when a send of mine started after it was left (`openingPlace`). The conversation already on screen behind the sheet:
  its entry is replaced, so Back does not step to the same room. A failure is unchanged: the sheet stays with the
  reason, and a second tap does not upload the files already up.
- **Where:** one sheet (web/src/components/ShareInSheet.tsx) for every app: the iPhone and Android apps (share-in-v1,
  the web view), the Mac app's share menu and Windows' Send to (the app's window comes forward as before). Nothing in
  mobile/ or desktop/ changes.
- **Left out:** "Share to conversation" for an AI answer (chat/ShareToRoom.tsx) keeps its toast with Undo and Open:
  there the person stays in their AI chat on purpose.
- **Tests:** web/test/e2e/phone-share-in.spec.ts (one tap lands in the conversation with the message in sight and no
  toast; the conversation already on screen and read part way up: the send lands at its bottom, Back leaves it),
  web/test/unit/room-switch-cache.test.ts (`openingPlace`, `freshSend`).
- **Version impact:** patch (where one action lands; no API or app-bridge change). Only the server's web bundle
  changes: no new phone or desktop app build is needed.
