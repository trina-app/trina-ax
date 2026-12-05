# Folder sync: four small QA fixes (chat folder words, history sentences, removed person's reason, chat link)

- Date (UTC): 2026-12-05 22:47
- Branch: `fix/folder-sync-qa-1206`
- Status: in progress
- Where: server/src/sync, desktop/src/main/sync, web Files. Why: QA of folder sync (#1105) on qa.trina.app found four
  low bugs (see docs/REPOSITORY-RULES.md)
- Version impact: patch, bug fixes to words and refusal reasons; no new feature, no API break (one optional field)

## Goal

1. A chat-managed folder in Files says one thing: the banner, the badge and the chat line all say "people in the chat and
   admins".
2. Version history rows are plain sentences: "Dion changed 3 files on their computer", "Dion combined two versions",
   "Dion sent the folder for the first time (5 files)". Never "0 files", never a bare name.
3. A person taken out of a chat (or never in it) who syncs its folder gets a specific reason and the server's plain
   sentence in the pane ("You're no longer in this chat, so this folder stopped syncing. Your copy stays on your
   computer."), not "Didn't sync" or the hidden old-server line.
4. "Open the chat" on the managed-folder banner works on the first tap on a phone.

## Scope

In: the four fixes, one sentence in the purge decision that an unshared chat's folder stays where it is.
Out: moving the folder back on unshare (not a bug).

## Steps

1. Web: `files.chatManaged` names admins; the chip of a chat-managed folder says what it counts
   (`folderAccess.peopleChat`). All six locales.
2. Server: `SyncPoint.first` (optional) for a computer's first send (a point with no parent). Web: `pointText` makes a
   sentence for every kind with the count inside it (left out when it is 0); the second line keeps only the time (and
   "Waiting to combine").
3. Server: `SyncService.chatPlace` asks `chatFor` in the person's language and turns its bare 404 into reasons:
   `no_longer_shared` (taken out of the chat) with a sync sentence, `no_access` (never in it) with a sync sentence.
   Desktop engine: `no_longer_shared` and a `no_access` with a sentence keep the sentence for the pane.
4. Web: the banner link gets a phone-sized tap area.
5. Tests: tests/unit sync tests for both refusal cases; web unit test for the history sentences.

## Decisions

None new. One sentence added to `docs/decisions/20261205-folder-sync-purge.md`: unsharing a chat leaves its folder where
it is.

## Risks

Older desktop apps: they map `no_access` already; `no_longer_shared` reads as "Didn't sync" there (as today). The
link's 404 now has a reason, so an older app no longer mistakes it for an old server either. Older web: `first` is
optional and ignored.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/*sync*`, web unit tests for Files history and folder
access, `bun run check:i18n`.

## Result

(at the end)
