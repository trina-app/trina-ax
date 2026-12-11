# Send a message while its files are still uploading

- Date (UTC): 2026-12-10 17:12
- Branch: `feat/send-while-uploading`
- Status: done
- Where: `web/` (the chat message box, the chat and people-message stores, the message view). Why: a web UI change
  only; the server API stays as it is (see docs/REPOSITORY-RULES.md)
- Version impact: minor. A new user-visible ability (Send is no longer blocked by an upload), no API change.

## Goal

The owner (12-11): Slack lets you press Send while files are still uploading; the message shows at once and the files
appear when they are up. In Trina the Send button stays grey until every upload is done, so with a big zip the person
waits with the text typed. After this change they can press Send right away.

## Scope

In:

- The AI chat's box (components/chat/Composer.tsx): every Trina chat, a new chat on Home and on a project's page, shared
  project chats and group chats (to Trina and to people).
- Send while a file from this computer uploads: the message goes into the chat at once, its file chips show the upload's
  progress, and the box is empty and usable again.
- The upload goes on in the background in this tab (a new module that holds handed-over uploads), also when the person
  opens another chat. Closing or reloading the tab while one runs asks first (`beforeunload`), and the page does not
  reload by itself after an update while one runs (lib/busy.ts).
- The message is posted to the server only when all its files are uploaded: so the AI turn starts after the upload, and
  in a shared or group chat other people see the message only with its files (the server never has a half message).
  The person who sent it sees it right away with "uploading" chips and a quiet "sends when the files are uploaded" line.
- An upload that fails: the message is not sent and stays on screen as "not sent", with Retry (upload again), ✕ on the
  file (remove it) and "Send without the file". No AI turn starts on a failed file.
- A message sent while an answer runs and its files are uploading: it is posted after the upload; the server turns it
  away while the answer runs (409) and it waits under the answer as usual, with all its files.
- A reload of the tab while files upload (after the warning): the message is not kept on the device until its files
  are up (another tab could otherwise send it again without them), so it is lost with the files.
- Old clients: nothing changes for them (the API is the same; they keep waiting before Send).

Out (later):

- A room's box (rooms/RoomComposer.tsx) and the Trina side chat beside a room (rooms/SideChatPanel.tsx): they have their
  own upload code and keep waiting before Send for now.
- A team-folder file being attached (a quick server check, not an upload): Send still waits for it.

## Steps

1. `web/src/lib/sendUploads.ts`: a small store of uploads handed over from the box to a message (status, progress,
   attachment, error, the File for Retry); `settled(ids)` waits until none of them is uploading; Retry runs the upload
   again; a `beforeunload` guard and `markBusy('upload')` while any runs.
2. `ComposerFiles.tsx`: every running upload also reports to that store (once handed over); the box can hand its running
   uploads over and let them go from its row without stopping them.
3. `Composer.tsx`: Send is allowed while files from this computer upload (not while a team file is being attached); it
   hands the running uploads over and passes their ids with the message (`onSend`'s new last argument).
4. `store/chats.ts`: `send` takes `uploads`; the message shows at once with them; `deliver` waits for them before the
   POST and adds their attachments; a failed one marks the message "not sent" with the file actions (retry, remove,
   send without). `onConflict` gets the final attachments. A message kept for a reload never keeps unfinished uploads.
5. `store/peopleMessages.ts`: the same for a group chat's message to people.
6. `pages/Chat.tsx`, `NewChatComposer.tsx`: pass the uploads through (a message that has to wait while files upload is
   sent and waits after the server's 409, instead of going into the waiting list without its files).
7. The message view (`Messages.tsx`, group chat people rows): the uploading chips with progress, and the failed actions.
8. Words in the five languages, `changes/send-while-uploading.md`, a decision file.

## Decisions

- `docs/decisions/20261210-send-while-uploading.md`: a message sent during an upload is held in this tab and posted when
  its files are up (client-side, no new API), rather than posted at once with placeholders.

## Risks

- No migration, no API change.
- The send order: a second message sent while the first still uploads can reach the server first; nothing is lost (the
  first waits under the answer after the 409).
- Stop while a message is still uploading does not wait for it (there is no turn yet); the message still goes after the
  upload unless it is deleted.
- Five languages for the new words; phone width for the chips in a message.

## Tests

- Unit: the upload hand-over store (settled, retry, remove), the chats store (a send waits for uploads, adds their
  attachments, a failed upload marks it not sent, send without the file), the box (Send enabled while uploading, the
  ids passed, the box emptied).
- e2e (one worker): throttle an upload, send in the middle, see the message with the uploading chip, then the turn
  starts after the upload ends.
- `bun run typecheck`, `bun run check:prepush`, the touched unit tests, the full `tests/unit` once.

## Result

Built as planned. `web/src/lib/sendUploads.ts` holds the handed-over uploads (also `beforeunload` + `markBusy`);
`Composer.tsx` sends with `uploads`; `store/chats.ts` and `store/peopleMessages.ts` wait for them before the POST;
`SendUploadChips.tsx` shows them on the message (Messages.tsx, GroupChat.tsx) with Try again / ✕ / Send without the file.
Also: a message waiting for its files (or behind one) does not count as "sending" for the box (Chat.tsx `busy`), so the
box stays a normal box and a message sent next goes after it (store/chats.ts `withUploads`, `afterUploads`), also while
an answer runs. After review: the box opts in (`sendWhileUploading`; the comments panel too), sign-out stops handed-over
uploads (`forgetSendUploads`), ✕ on the last file of a file-only message discards it, such a message is not kept on the
device while its files upload (no "not sent" copy another tab could send without them), and the chips announce only an
upload's start and end. The e2e
`chat-recovery.spec.ts` "preparing a request preserves an upload in progress" expected Send disabled during an upload;
it now expects it enabled. Rooms and the side chat beside a room are left for later, as planned.
