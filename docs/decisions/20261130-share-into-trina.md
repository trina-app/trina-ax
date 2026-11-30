# Trina AX is in the phone's share sheet: ask Trina about it, or send it to a conversation

- Date: 2026-11-30
- Status: accepted
- Supersedes: none
- Branch: feat/share-into-trina (the owner: "사진 같은 거 공유하기에 우리 Trina AX 앱이 안 떠 … 트리나한테 질문하거나 사람들에게 보낼 수 있게")

- **Ask:** sharing a photo (or a file, a link, a text) from another app did not offer Trina AX. Make it appear, and let
  the person ask Trina about it or send it to people, the way team chat apps do.
- **Rule, the phone:** Android is a share target for one or several items of any type; the iPhone has a share
  extension (texts, a link, up to 20 pictures, videos or files) that hands them to the app through the App Group
  `group.<bundle id>` and opens it. The app copies each file into its own cache under a name it makes safe itself,
  keeps one share (a newer one replaces it) for 30 minutes across page loads, a sign-in and a team change, and hands
  it only to a signed-in page of the team (`share-in-v1`). Limits as the photo picker: 50 MiB a file, 200 MiB and 20
  files together; what was left out is named. Nothing goes anywhere until the person chooses.
- **Rule, the sheet (the page):** what came on top (pictures as small squares, other files by name, the text), one
  quiet line with the team and "Switch team" (the app's own team screen; the share waits for the team chosen), the
  search, then **Ask Trina** first (a new chat only the person sees, the files and the text in its box: never sent by
  itself) and the person's conversations, recent first (rooms, 1:1s, group chats, project rooms). Picking one shows
  the message field (the shared text in it) and Send: the files go up as that conversation's files (10 a message, more
  as further messages), the toast says where with Open. A conversation that takes no files from this person (a
  project's room they may only read) stays in the list, greyed, with "Can't send files here". ✕ or Back puts the share
  away and the app deletes its copies. A guest without AI has no Ask row. Settings, when it is open (a sign-in comes
  back to it), closes in place first, so only one dialog is on screen.
- **Rule, whose share:** the phone's, not a session's. It waits through a sign-out and the next sign-in (a person who
  shared while signed out signs in and finds it), and through a team change (the team chosen gets it). The person
  chooses every place it goes; nothing is sent without Send or the chat's own send.
- **Rule, what the app reads:** on Android only another app's `content://` file (never a `file://` address or a
  provider of this app: a sharing app could otherwise hand the app its own private files, its cookies, to send on);
  on the iPhone only the extension's copy in the App Group. A copy stops at the size limit whatever the sharing app
  said. Copies go when the person is done, when a newer share comes, after 30 minutes, and at the next start.
- **Why the picker is the page's:** the app is a shell around the team page; the page already knows the
  conversations, the people, who may send what and the words in six languages. A native picker would copy all of that.
- **Why not expo-sharing's resolved payloads:** on Android they copy each file to the name the sharing app chose
  (a name like `../x` leaves the cache) and fetch a shared link over the network. The plain payloads and our own copy
  (with the content provider's display name, `modules/share-name`) avoid both.
- **Left out:** the Mac app's share menu. The desktop app is Electron: a macOS Share extension is an app extension
  target of its own, signed and embedded in the app bundle by the build, with an App Group to hand files to the
  running app. Follow-up, not in this change. On a computer, dragging a file onto a chat already does the same.
  Also left out: posting straight from the iPhone extension without opening the app.
- **Tests:** tests/unit/mobile-share-in.test.ts (protocol, names, refused addresses, limits, copies, chunks, fences,
  done by id, expiry, routing), web/test/unit/mobile-share-in.test.ts (the page's adapter and store: a take cut off by
  the sign-in's reset is asked again, a done that was lost does not show the share twice),
  web/test/e2e/phone-share-in.spec.ts (Ask, a conversation, signed out, signed out and in again over Settings, an
  older app; screenshots at 390 in ko/en, light/dark). By hand: Android on a Galaxy Note10 (Gallery and My Files share
  sheets, a photo, a PDF, a text; signed in, signed out then sign in), iPhone in the simulator (Photos' share sheet,
  cold and warm).
- **Version impact:** minor (a new feature; an older app or page keeps working without it). Phone app 1.0.15 for
  both stores.
