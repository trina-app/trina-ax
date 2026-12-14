# The phone's share sheet sends in one tap, with no note to add

- Date: 2026-12-14
- Status: accepted
- Supersedes: the sheet part ("Picking one shows the message field … and Send") of [docs/decisions/20261130-share-into-trina.md](20261130-share-into-trina.md)
- Branch: fix/share-in-one-tap (the owner: "공유 가 뜨고 한마디 덧붙이기? 가 있는데 그거 없애줘 그냥 바로 보내기만 하게";
  then "이미지 공유하면 이미지가 안가고 덧붙인 메모만 가는데?")

- **Ask:** sharing a photo from another app to Trina AX showed "Add a note" and Send after picking a conversation, and
  the photo did not arrive, only the note. Send right away, and send the photo.
- **Rule, the sheet:** what came on top (pictures, files, the text), the search, "Ask Trina", the conversations. One
  tap on a conversation sends: the files go up as its files with the shared text (a link, a text) as the message, the
  toast says where with Open. No note field and no Send button. While it goes, that row shows a spinner and the others
  wait; a failure says why and keeps the sheet, and a second tap does not upload the files already up. Nothing to send
  (every file left out, no text): the conversations are greyed. On a phone the focus starts on what came, so the
  pictures stay in sight. The same sheet is the Mac app's share menu, so it sends in one tap there too.
- **Rule, the iPhone's copy:** the share extension hands over `file:///private/var/mobile/…/AppGroup/<id>/<name>`;
  expo-file-system names the App Group `/var/mobile/…/AppGroup/<id>` (`URL.standardizedFileURL` takes off
  "/private"). The app compares by path with "/private" taken off (mobile/src/share-in.ts `inFolders`), never by a
  plain prefix: with the prefix no file was ever in the App Group on a real iPhone, every picture was left out and
  only the text went. The simulator's paths have no "/private", which is why the 11-30 check there passed.
- **Rule, Android's copy:** the app's module (modules/share-name `copy`) copies another app's content:// file as a
  stream into the app's cache, at most the size limit, and refuses any other address or target. A file handle read 0
  bytes from a provider that hands over a pipe (Google Photos for a picture kept in the cloud, chat apps), and such a
  file was left out.
- **Left out:** "Add a note" in "Share to conversation" for an AI answer (chat/ShareToRoom.tsx) stays: it is another
  dialog, on every device.
- **Tests:** tests/unit/mobile-share-in.test.ts (the App Group paths, the copy's guard), web/test/e2e/phone-share-in.spec.ts
  (one tap; several pictures with no text; a failed upload keeps the sheet and is not uploaded twice; pictures in
  sight). By hand against qa.trina.app: iPhone simulator (Photos: a PNG, a 7.7 MB JPEG, a HEIC) and an Android 16
  emulator (Google Photos: one and two pictures). The real-iPhone cause needs a store build to check on a phone.
- **Version impact:** patch (a fix and a smaller sheet; no API change). The phone part needs a new phone app store build.
