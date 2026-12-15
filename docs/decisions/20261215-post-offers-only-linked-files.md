# A post offers and shares only the files it links

- Date: 2026-12-15
- Status: accepted
- Supersedes: one part of each of these; the rest of them stands.
  [The AI says who can open a thing](20261116-ai-share-who-can-open.md): the offer after a post for "a file the text came
  from". [A post to a room and the view it gives are one card](20261117-post-to-room-one-card.md): "(or used a file as a
  source)". [A Send with copies grants no source file](20261122-bulk-move-card-share-notice-project-add.md): the "Let them
  view" button that stayed for source files, and "A Send with no copies is unchanged".
- Branch: fix/post-offers-only-linked-files (the owner, 2026-12-15)

Where: `server/src/chat/share-next-steps.ts` (`fileGapsOf`) and `server/src/chat/post-to-room.ts` (`planFor`).

- **Ask:** in a thread's side chat the AI posted a short reply with one number as plain text. The answer then said that
  one person there cannot open some files and pointed to "Let them view". The press gave that person a price document
  and nine other files. The owner: the person needs only the number, so why does the app ask to share the document?
- **Cause:** the offer after a post listed the linked files and also every file in the post's provenance, which is what
  the chat read. The post's card used the same list: with no copies to send, its yes shared those files without a
  button of their own.
- **Rule:** a post offers, asks for, or shares only files the post itself links (a team-path link or an `/f/<id>` link)
  that did not go as copies. A file the chat only read is never offered, asked for, shared or mentioned: not on the
  card, not after the post, not in what the AI is told. This holds with the card, under "Always allow", for an explicit
  ask, for a scheduled post and for a new 1:1 chat, since they use one function.
- **Why:** the post is complete without the files it was written from. A link that does not open is a problem the reader
  meets; a source nobody mentioned is not. Sharing a source is a separate wish, and the person can ask for it
  ("share that file with Jun").
- **Kept:** whether a post needs its card. The provenance still decides that (the explicit-ask floor, the earlier yes in
  the chat, the `post_sources` approvals), so a post written from files some people there cannot see still asks.
  Every access check, copies, "Always allow", the offers for linked files and share_with_person are unchanged. Access
  only gets narrower.
- **Removed:** the provenance branch of `fileGapsOf`, its `sources` option, and the special case for a Send with copies.
- **Not touched:** offers already under older answers keep their button until it is pressed or expires. They share
  nothing without a press.
- **Tests:** `tests/unit/c-who-can-open.test.ts`, "files the chat only read".
- **Version impact:** patch (a wrong offer and a wrong grant go away; no API, setting or table).
