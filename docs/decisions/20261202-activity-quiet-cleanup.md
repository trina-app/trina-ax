# Activity and the rooms list: fewer dead rows, one quiet "added you" line, a dot for followed replies

- Date: 2026-12-02
- Status: accepted
- Supersedes: for files that were deleted only, the unread "You can no longer open the file …" row of
  [20261120-file-share-gone-notice.md](20261120-file-share-gone-notice.md); adds a dot (not a number, not bold) to the
  rule of [20261119-room-unread-after-read.md](20261119-room-unread-after-read.md)
- Branch: fix/rooms-notices-p2 (full audit 2026-12-02, area C items 37, 40, 42)

## A deleted file shared with me leaves no row

- **Ask:** Activity showed "You can no longer open the file QA… shared with you. It was deleted." for files the person
  never opened, with no name, as if access had been taken away.
- **Rule:** a "shared with you" notice whose file was deleted is read and dropped when Activity is read
  (notifications/service.ts list). Stopped sharing and moved files still say so once, as before: there the person may
  want to ask again.

## Being added to a group chat is one quiet line

- **Ask:** someone added me to a group chat or a private channel; nothing told me until someone wrote.
- **Rule:** one Activity line "{who} added you to {chat}" (an unnamed group chat: "a group chat"), never a push, shown
  whatever the settings (like "{who} joined '{project}'"). Its own table `room_added_notices` (migration 478), source the
  room's event line. It opens the chat while I am in it, and opening the chat reads it. Project rooms are not included
  (their people come from the project, which has its own line).

## Followed thread replies mark the row with a dot

- **Ask:** a reply in a thread I follow in a DM left the DM row and the rail as they were; only Activity counted it.
- **Rule:** the row gets a small grey dot while a followed thread there has unread replies and nothing else marks the
  row. No number and no bold, so a room read to its end still looks read, and the totals do not change. Not in a room
  turned off (끄기) or hidden.

## Smaller rules

- Same words on the same day fold into one Activity row with "3 times"; opening it reads them all. Requests, handovers,
  app pauses and key-file notices never fold (each has its own buttons).
- "Your suggested edit was reviewed" names the skill and the answer (approved / declined), to the suggester only.
- "Not now" on the browser notification line keeps it away for 30 days (was 7).
