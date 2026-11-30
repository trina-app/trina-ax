# Share into Trina AX from the phone's share sheet

- Date (UTC): 2026-11-30 10:04
- Branch: `feat/share-into-trina`
- Status: in progress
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

(filled in at the end)
