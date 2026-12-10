# Folder sync: four small QA fixes (chat folder words, history sentences, removed person's reason, chat link)

- Date (UTC): 2026-12-05 22:47
- Branch: `fix/folder-sync-qa-1206`
- Status: done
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

Built as planned, plus three later QA reports added to the same PR (owner's coordinator, 2026-12-06):

- GitHub mode (5-7): the bar says a failed repository list or "Use this repository" with Try again; each server
  refusal has its own sentence in the person's language; `SyncMode.signedOut` (the linker's sign-in lapsed) apart from
  `gone`; `SyncMode.canReset` and "Switch back to normal sync" on the owner's and admins' pane (asked first, calls the
  existing reset API). Decision 20261205-folder-sync-github updated.
- Desktop pane (8-13): plain GitHub-mode words (no git, commit, hook); no clone line for a gone repository; the quiet
  link cleared when the server gives no mode; "synced just now" not shown while files wait to be combined; the
  ask-once line says one thing. 9 (the "Synced" segment): no change needed. The server names a solo chat's folder in
  its creator's language when it makes it (`SYNCED_DIR_NAMES`), and the pane shows the real name as Files does; the
  QA's English "Synced" came from the e2e fake server.
- Windows QA (14-15): a case-only rename goes through (the server's look-alike check skips the entry being renamed;
  a send's delete that frees the new spelling runs before the write; the merge's clash check leaves out a name the
  computer renamed away; a receiving computer renames its unedited file to the new spelling before the delete).
  Refusals map to plain lines (`bad_path`, `read_only`, the server's own words, a bare 409 as busy).
- Bug 4 (Open the chat at 390 px): no deterministic cause found; the link's tap area was about 20 px high, now larger.
