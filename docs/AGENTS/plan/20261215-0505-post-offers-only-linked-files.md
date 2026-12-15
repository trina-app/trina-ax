# A post offers and shares only the files it links

- Date (UTC): 2026-12-15 05:05
- Branch: `fix/post-offers-only-linked-files`
- Status: done
- Where: `server/src/chat/share-next-steps.ts`, `server/src/chat/post-to-room.ts`. Why: the next step after a post and
  the view its card grants are both worked out there.
- Version impact: patch (a wrong offer and a wrong grant go away; no new screen, setting, API or table)

## Goal

The AI posted one number as plain text in a thread. The app then said that a person there cannot open some files and
offered "Let them view". The files were those the chat had read to find the number; a press shared all of them. The
post linked none. The post's own card has the same fault without a button: its yes shares the files the chat read.

After this change a post offers, asks for, or shares only files the post itself links, when they did not go as copies.

## Scope

In: the offers after a post, the card's view grant and its "sending shares it" line, what the AI is told.
Out: whether a post needs its card, "Always allow", copies, the provenance and its `post_sources` approvals,
share_with_person, every access check.

## Steps

1. Tests that fail today: a chat read private files, the post is plain text (card, Always allow, new 1:1 chat); a post
   links one of several read files.
2. `fileGapsOf`: delete the provenance branch and its `sources` option. `planFor` in post-to-room.ts loses the special
   case for a Send with copies.
3. Check that the card decision does not lean on the removed files (`viewNone` in `plainPost`).
4. Decision file, changelog note, related tests.

## Decisions

`docs/decisions/20261215-post-offers-only-linked-files.md`. It replaces the "file the text came from" part of
[who can open](../../decisions/20261116-ai-share-who-can-open.md), [one card](../../decisions/20261117-post-to-room-one-card.md)
and [a Send with copies](../../decisions/20261122-bulk-move-card-share-notice-project-add.md).

## Risks

Access only gets narrower. The card must not be skipped more often: `hiddenSource` already asks again for a source some
people there cannot see, so a smaller view plan does not change that.

## Tests

`bun run typecheck`, `bun run check:prepush`, the unit tests of posts, sharing and always allow, the related security tests.

## Result

Built as planned. Before the fix, the new tests failed for both callers (the offers after the post and the card's
grant). `plainPost` keeps its card through `hiddenSource`, with a test. No existing test asserted the old source-file
offer, so none changed.
