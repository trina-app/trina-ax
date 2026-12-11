# Send while files upload: the message waits in this tab and is posted when its files are up

- Date: 2026-12-10
- Status: accepted
- Supersedes: none
- Branch: feat/send-while-uploading (the owner, 12-11: "슬랙은 다 업로드가 안되어도, 미리 보내고 업로드가 되고 나면 실제로
  보이거나 그런거 같은데 우리도 그러면 좋을듯")

- **Ask:** press Send while a big file still uploads, as in Slack, instead of waiting with the text typed.
- **Rule:** in the AI chat's box (every Trina chat, a new chat on Home or a project's page, shared and group chats) and
  a chat's comments panel, Send works while files from this computer upload (the box opts in with `sendWhileUploading`;
  a box whose caller does not post the handed-over uploads keeps waiting). The box hands those uploads over to the message (`web/src/lib/
  sendUploads.ts`) and is empty again. The message shows in the chat at once, with each file's progress and "sends once
  the files are uploaded". It is posted to the server, with all its attachments, only once every file is up: the AI turn
  starts then, and in a shared or group chat nobody else sees it before its files are attached (the server never holds a
  half message). A failed upload keeps the message "not sent", with Try again, ✕ on the file and Send without the file;
  no turn starts. ✕ on the last file of a message with nothing else takes the message away. A message sent after it in
  the same chat goes after it, also while an answer runs (it is posted after it and waits under the answer after the
  server's 409, rather than going into the waiting list, which would send it first); it shows "sends once the files are
  uploaded" meanwhile, and the box stays a normal box. While a handed-over upload runs, closing or reloading the tab
  asks first and the page does not reload by itself after an update. Such a message is not kept on the device until its
  files are up (another tab could otherwise send it again without them), so a reload anyway loses its files; its words
  go back into the chat's draft when that is empty (`pagehide`, also when a phone closes a background tab without
  asking). Sign-out stops
  every handed-over upload, and their messages are never posted without them.
- **Why client-side:** posting at once with placeholders would need a new message state on the server (a message without
  its files, a turn that waits for them, other people's view of it, older clients that do not know the state). Holding the
  message in the tab keeps the API as it is: older clients keep waiting before Send, and nothing on the server changes.
  The cost: the upload lives in the tab, so closing it loses the files (hence the warning).
- **Left out:** a room's box and the Trina side chat beside a room (their own upload code: they still wait before Send);
  a team-folder file being attached (a quick server check, still waited for).
- **Tests:** `web/test/unit/send-while-uploading.test.ts`, `web/test/unit/composer-send-uploading.test.tsx`,
  `web/test/unit/comments-send-uploading.test.tsx`, e2e
  `web/test/e2e/send-while-uploading.spec.ts`.
- **Version impact:** minor (a new ability, no API change).
