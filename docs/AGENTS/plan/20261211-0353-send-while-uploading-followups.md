# Send while uploading: follow-ups from the review of #1382

- Date (UTC): 2026-12-11 03:53
- Branch: `fix/send-while-uploading-followups`
- Status: done
- Where: `web/` (the hand-over store, the chat store, the message view, the message box). Why: small fixes to #1382's
  web change (see docs/REPOSITORY-RULES.md)
- Version impact: patch. Fixes to an unreleased feature, no API change.

## Goal

Four small things the re-review of #1382 (docs/decisions/20261210-send-while-uploading.md) left:

1. A phone can close a background tab without asking. A message still waiting for its files would then be lost with its
   words. On `pagehide`, its words go back into that chat's draft when the draft is empty.
2. A doc comment in `web/src/lib/sendUploads.ts` misses a word.
3. A text-only message waiting behind another message's upload says "Sends once the files are uploaded", but it has no
   files. It says "Sends after the message above" instead, in the six languages.
4. When the chat for an upload cannot be made, the upload stays in the box. If it was the message's only content, Send
   then sends an empty message. Nothing is sent then: the box keeps the file with the error.

## Scope

In: the four items above. Out: everything else (rooms and the side chat still wait before Send).

## Steps

1. `lib/sendUploads.ts`: the comment fixed.
2. `store/chats.ts`: when the page is hidden or goes, each send of this page still waiting for its files (or behind one)
   writes its words (and the draft's base) into its chat's draft when that draft is empty; taken back when the page is
   in sight again or the send ends.
3. `components/chat/Messages.tsx`: the line for a message behind another's upload; new key `chat.sendsAfterAbove`.
4. `components/chat/Composer.tsx`: nothing sent when the message would be empty after `takeForSend`.
5. Tests: web unit for 2–4; `changes/send-while-uploading-followups.md`.

## Decisions

None (the rule of docs/decisions/20261210-send-while-uploading.md stays; its reload line gains "the words go back into
the draft").

## Risks

Six languages for one new line. `pagehide` also fires on a normal navigation away; the draft is written only when empty.

## Tests

The touched web unit tests, `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, the e2e
`send-while-uploading`.

## Result

Built as planned: `keepWaitingWords` (store/chats.ts) on `visibilitychange` to hidden and `pagehide` (a phone often
kills a hidden tab with no `pagehide`), with the draft's base (what the app wrote: never back as typed) and several
waiting messages joined by a blank line; `takeBackWaitingWords` empties what it wrote, if unchanged, when the page is in
sight again, back from the back/forward cache (`pageshow` persisted) or the send ends (no double words); `chat.sendsAfterAbove` in the six languages, the
empty-send guard in Composer.tsx, the comment in lib/sendUploads.ts. The decision's reload line now says the words go
back into the draft.
