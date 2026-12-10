# Folder sync: three low notes from the post-merge QA of #1130

- Date (UTC): 2026-12-06 03:58
- Branch: `fix/folder-sync-postmerge-nits`
- Status: done
- Where: server/src/team-files, server/src/sync, web/src/lib, desktop/src/main/sync, shared/src/api. Why: post-merge QA of folder sync (batch #1130) (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a refusal reason, a badge count and a history row are fixed; no new feature

## Goal

1. Renaming `shared` to `Shared` (case only, on a case-sensitive server disk) is refused with the protected-folder
   reason. It said "This is the synced folder of the chat X" because `shared/` now holds chats' synced folders and the
   chat check ran first.
2. A chat's synced folder shows the same count on its badge for a member and an admin, in every language. An admin got
   the split count ("2명", admins in the tooltip) while a member got the total ("7 people ... and admins").
3. A first send the desktop splits into parts (2001 files: 6 parts) shows as one Version history row, "sent the folder
   for the first time" with the total count. It showed 6 rows, none called the first send.

## Scope

In:
1. `TeamFilesService.moveChecks`: a case-only rename of `shared/` or `skills/` itself on a case-sensitive disk is
   refused with `protectedFolder` (409) before the chat-folder check.
2. `chipOf` (web/src/lib/folder-access.ts): a chat's folder never takes the owner's and admins' split; the badge says
   the total with "people in the chat and admins".
3. Desktop: a send in more than one part sends a form field `sendId` (one id) with every part. Server: the commit of a
   part carries trailer `Sync-first-send: <id>` when it is the person's first send (no earlier computer send by them on
   main) or right after a part of the same send. History: such consecutive parts are one point (newest part's commit,
   all parts' files, `first: true`); `offset` still counts points.

Out: the other rename and trash refusals of `shared/` (an admin may still rename it to another name, as before); the
admin's split count on ordinary folders; joining parts of later (non-first) sends.

## Steps

1. Server rename order + test in tests/unit/b-sync-chat.test.ts.
2. Web chip + test in web/test/unit/folder-access.test.ts.
3. Desktop field, shared `SyncSendFields.sendId`, server trailer, history grouping + tests/unit/e-folder-sync-first-send-parts.test.ts.

## Decisions

none (folder history: docs/decisions/20261203-folder-history.md; a first send in parts is one point, as the screen
already describes a first send).

## Risks

No migration. `sendId` is a separate multipart field: an older server ignores it, an older desktop sends none (rows as
before). History paging walks main from the top to group parts (batches of 200 commits).

## Tests

- `bun run typecheck`, `bun run check:prepush`
- tests/unit: a-folders-keep, b-sync-*, c-files*, e-folder-sync*, the new e-folder-sync-first-send-parts
- web: test/unit/folder-access.test.ts

## Result

All three fixed as in Scope.
