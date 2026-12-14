# Phone share sheet: one tap sends, and shared pictures really arrive

- Date (UTC): 2026-12-14 07:31
- Branch: `fix/share-in-one-tap`
- Status: done
- Where: web/src/components/ShareInSheet.tsx (the sheet), mobile/src (the phone's copy of a share),
  mobile/modules/share-name (Android). Why: the share sheet is the page's; the copy of what came is the phone app's
  (docs/decisions/20261130-share-into-trina.md).
- Version impact: patch: a fix (pictures shared from the phone were left out) and a smaller sheet; no API change. The
  phone part reaches people with the next store build of the phone app.

## Goal

The owner (2026-12-14): "우리 아이폰이나 안드에서 공유할때, 공유 가 뜨고 한마디 덧붙이기? 가 있는데 그거 없애줘 그냥 바로
보내기만 하게", then "그렇게 해서 이미지 공유하면 이미지가 안가고 덧붙인 메모만 가는데?". Sharing a photo from another app
should send the photo, in one tap on the conversation, with no note to write first.

## Scope

In:
- The share sheet (phone app and Mac share menu, one component): no "Add a note" field and no Send button; a tap on a
  conversation sends the files with the shared text (a link, a text) as the message. The pictures stay in sight on a
  phone (the focus no longer scrolls the list over them).
- iPhone: the extension's copy in the App Group was never taken: its address says `/private/var/…`, the App Group
  folder expo-file-system names says `/var/…`, and the plain prefix check failed, so every file was "left out" and only
  the text went. Compare by path with `/private` taken off.
- Android: copy a shared file as a stream in the app's own module (modules/share-name), at most the size limit. A
  provider that hands over a pipe (Google Photos for a picture in the cloud, chat apps) read as 0 bytes through a file
  handle and was left out too.
- Tests: unit (paths, the copy's guard), e2e (one tap, several pictures, a failed upload, pictures in sight).

Out: "Add a note" in "Share to conversation" for an AI answer (chat/ShareToRoom.tsx): another dialog on every device,
not the phone's share sheet. A store build.

## Steps

1. `filePath`/`inFolders` in mobile/src/share-in.ts; share-in-io.ts checks the App Group with it.
2. ShareName.copy (Kotlin) streams a shared content:// file under cache/share-in with the size cap; share-in-io.ts uses
   it on Android.
3. ShareInSheet: one tap sends; no note, no Send; focus on what came.
4. Tests, decision file, changes note.

## Decisions

docs/decisions/20261214-share-in-one-tap.md. Changes the sheet part of docs/decisions/20261130-share-into-trina.md.

## Risks

- A tap sends at once: a wrong tap sends to the wrong conversation (as in other chat apps' share lists).
- The streaming copy keeps the Dirty Stream rule: only another app's content:// file, only into cache/share-in.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/mobile-share-in.test.ts, web/test/unit share-in tests,
web/test/e2e/phone-share-in.spec.ts. By hand: iPhone simulator (Photos: PNG, 7.7 MB JPEG, HEIC) and an Android emulator
(Google Photos, two pictures) against qa.trina.app.

## Result

Built as planned. The iPhone cause cannot show in the simulator (its paths have no `/private`); macOS Foundation shows
the same `standardizedFileURL` behaviour. A real iPhone check after the next store build.
