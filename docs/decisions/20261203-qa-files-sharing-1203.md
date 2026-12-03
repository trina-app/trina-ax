# Files, sharing and Activity say one true thing: system names kept, one name per place, counts that match

- Date: 2026-12-03
- Status: accepted
- Supersedes: none
- Branch: fix/qa-files-sharing-1203 (12-03 real-use re-QA of qa.trina.app, area B, plus #38 and #46)

## Names the system keeps

- **Ask:** a member made a folder named `_FILES.md`, and `.attachments` (chat attachments) showed in My files (#28).
- **Rule:** `_FILES.md` (the file list the AI reads in every folder) and `.attachments` are names the system keeps. A new
  folder, a new file, a rename or move target, a copy and an upload under one of them is refused (400, "The app uses
  this name itself", any case or width). The Files list does not show `.attachments` in a person's own folder; its
  files still open by their links. The server's own writes do not go through these checks.

## One name per Files place

- **Ask:** the Files root said "Personal" and "Projects" while its places said "My files" and "Project folders" (#29).
- **Rule:** the root's `users/` row is my own folder, "My files" (`users/` holds nothing else for anyone), and
  `projects/` is "Project folders" everywhere the Files screen names it (rows, breadcrumbs, toasts, trash). The AI's
  words (shared/src/folder-labels.ts) are unchanged.

## Smaller rules

- Content search leaves out a match inside encoded data (after `base64,`, or in a long run of base64 or hex characters
  that mixes cases and digits), in any text file (#27).
- Copy link says beside the button that it works only for people with access (#31). A Share dialog names a folder by
  its screen name, never its disk name (NEW-B-5).
- Suggest edit names who reviews it: up to two names, owners first, and how many more (#32; `SkillEditDraft.reviewers`).
- A project's new-chat chip says "N people, not guests" when the project has guests (#33).
- Shared with me gets a search box (name or who shared it). Still no folder or path in a row: [No path,
  ever](20261116-files-shared-with-me.md) stands (#34).
- A guest sees no empty Channels or Direct messages section and one line "As a guest, you see only the places you were
  invited to" (#36).
- Activity folds the same words on one day when they open the same page; the item a link points at (`?mine=<id>`) no
  longer keeps them apart. A thread-reply notice whose thread the person can no longer see is read and dropped from
  the list, like a deleted shared file (#37).
- A message written offline in an AI chat or a chat thread says it goes by itself once back online, with Cancel, as a
  room's has since #971 (#38).
- The web push line waits a day after an account's first sign-in on a device (NEW-B-3).
- "Share with the room" says the number leaves out the room's guests (`ChatAudience.room.guests`); an unnamed group
  chat is not written with "#" (NEW-B-4).
- A guest's delete-account page names no "Your files"; the line about their AI's files shows only when their AI is on
  (NEW-B-6).
- Signed-in devices: this device first, sign-ins with the same name as one row with a count, and "Sign out of all other
  devices" (asked first) (#46).

Version impact: patch (wording and small behaviour fixes; two optional API fields).
