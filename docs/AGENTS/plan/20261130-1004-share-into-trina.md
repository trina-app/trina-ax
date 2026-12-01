# Share into Trina AX from the phone's share sheet

- Date (UTC): 2026-11-30 10:04
- Branch: `feat/share-into-trina`
- Status: done
- Where: `mobile/` (share target, bridge), `web/` (the share sheet in the page). Why: the phone app is a shell around
  the team page, so the picker that knows rooms, people and permissions lives in the page (docs/REPOSITORY-RULES.md).
- Version impact: minor. A new feature on the page (a backwards compatible bridge capability, `share-in-v1`); the phone
  app gets store version 1.0.15 for both platforms.

## Goal

Owner (2026-11-30): Trina AX does not show up in the phone's share sheet. A person who shares a photo, a file, a link or
a text to Trina AX should be able to (1) ask Trina about it or (2) send it to people (a room, a 1:1, a project's room).
The common pattern of team chat apps (pick a place with search and recent places, an optional message, Send, then
"Open"), in our own words.

## Scope

In:
- Android: share targets for `ACTION_SEND` / `ACTION_SEND_MULTIPLE` (images, videos, PDF, office files, any file, plain
  text) through `expo-sharing`'s share-into config plugin.
- iPhone: `expo-sharing`'s share extension (an App Group hands the items to the app, which it opens at once), shown as
  "Trina AX" in the sheet.
- The app copies what was shared into its own cache (safe names, 50 MiB a file, 200 MiB and 20 files together, text up
  to 4,000 characters) and tells the page. The page takes it over the bridge (`share-in-v1`: `share-take`,
  `share-chunk`, `share-done`; the same nonce, generation and chunk rules as `photo-pick-v1`). A navigation or session
  reset does not lose it: it waits until a signed-in page takes it (sign-in first when signed out), at most 30 minutes.
- The page's share sheet (a bottom sheet on phones): what came (thumbnails, names, the text), **Ask Trina** first
  (a new chat only the person sees, with the files and text in its box, never sent by itself), then the rooms I am in
  (recent first, search; rooms, 1:1s, group chats and project rooms). Picking one shows a message field and Send:
  the files go up as room files and the message is sent; a toast says where with **Open**. Rooms where I may not send
  files are not offered for files. With more than one team the sheet names the team and offers "Switch team" (the
  app's own team screen); the share stays for the team chosen.
- English first, then ko, ja, es, id, zh.
- Tests: unit (protocol, the app's inbox, the page's adapter), Android on the real phone, iPhone in the simulator.

Out:
- The Mac app's share menu: the desktop app is Electron; a macOS Share extension needs its own signed app extension
  target in the build. Written down as a follow-up (docs/decisions file).
- Posting straight from the iPhone extension without opening the app (an extension UI of its own): later, if wanted.

## Steps

1. `mobile/src/protocol.ts`: `SHARE_IN_CAPABILITY`, the three messages, reply fields, validation.
2. `mobile/src/share-in.ts` (pure): the inbox; `mobile/src/share-in-io.ts`: reads `expo-sharing` payloads, copies.
3. `App.tsx` + `src/bridge.ts`: take shares at start, on the share link and on foreground; tell the page
   (`mycel:mobile-share`); answer the messages.
4. `app.config.ts`: the `expo-sharing` plugin (Android filters, iOS extension and App Group), a small plugin that names
   the extension after the product; version 1.0.15.
5. `web/src/lib/mobile.ts`: `takeShareFromApp`; `web/src/store/shareIn.ts`; `web/src/components/ShareInSheet.tsx` in
   the signed-in layout; files handed to the new-chat box (lib/teamAttach.ts registry).
6. i18n, README (Native/web contract), changes note, decision file.
7. Unit tests, device and simulator checks, screenshots at 390 light/dark, ko/en, review, PR.

## Decisions

- The picker is the page's, not a native screen: one list, the same permissions and words as everywhere else.
- `expo-sharing`'s resolved payloads are not used: on Android they copy to a name the sharing app chose and fetch a
  shared link over the network. The app reads the plain payloads and copies to names it makes safe itself.

## Result

- Built as planned. The sheet is mounted with the signed-in app (App.tsx), not Layout: a sign-in that comes back to
  Settings has no Layout under it on a phone; Settings leaves in place before the sheet opens.
- Review (independent) added: Android reads only another app's `content://` file (modules/share-name checks the
  provider is not ours: "Dirty Stream"), the iPhone only the App Group's copy; copies stop at the size limit; Send
  again does not upload twice; Ask keeps an edited message; expired copies go on a timer; App Group leftovers go at
  start (never its hidden system file).
- Device checks found: a take cut off by the sign-in's session reset (now asked again), a share shown again after
  Ask on Android (the done was dropped under a re-installed bridge; now a `finished` set), file names from My Files
  ("6021.pdf" before modules/share-name).
- Tested: unit (14), e2e (5 + screenshots), Android Note10 (Gallery, My Files, text; signed in, signed out then in),
  iPhone 17 simulator (Photos, cold and warm). Store builds: 1.0.15 for Play and the App Store (App Group
  `group.app.trina.ax` must exist for the team's App ID; Xcode's automatic signing registers it).
- Mac app share menu: follow-up (docs/decisions/20261130-share-into-trina.md "Left out").
