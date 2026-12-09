# Rename the Files area to Drive

- Date (UTC): 2026-12-09 08:40
- Branch: `feat/rename-files-to-drive`
- Status: done
- Where: web/ (i18n, rail, panel, phone tab, page titles), desktop/src/common/i18n.ts, server text that names the
  area to the user. Why: the owner renamed the area (2026-12-09); see docs/REPOSITORY-RULES.md
- Version impact: patch. Only words change; no API, route, path or data change.

## Goal

The rail item, the list panel, the phone tab and the page titles say **Drive** instead of **Files**, in all six
languages. Every place that means Google's service says **Google Drive** in full, so the two never read alike.

## Scope

In:
- The area's name: rail item and phone tab (`sidebar.files`), panel title, page title (`files.title`), "Open in
  Files"/"Show in Files", "on the Files screen", "Files › Trash" and the like in web, desktop and the server's
  user-facing and AI-facing words (policy/refusal.ts LABEL, delete-files.ts, route-messages.ts, skills/text.ts, the
  "the Files screen" words the AI repeats to the user).
- Words per locale: en Drive, ko 드라이브, ja ドライブ, zh 云盘, id Drive, es Drive.
- Google's service: bare "Drive" (Drive 파일, Drive 전체, 회사 Drive…) becomes "Google Drive" in every locale.
- A project's own "Files" section keeps "Files": it gets its own key instead of reusing `files.title`.

Out:
- Routes (`/files`…), API names, disk paths, product ids, test ids.
- Item words: file, My files, Recent files, Shared with me, Team folders, Project folders, Trash.
- Search's "Files" result tab and the composer's "Files" (pick from this device): they name files, not the area.

## Steps

1. web i18n: area keys in six locales; new `projects.page.files` for the project section.
2. web i18n: Google's Drive in full.
3. desktop i18n and server words that name the area.
4. Tests that look for the old labels: change the expected text only.
5. Decision file, changes/ note, screenshots (ko, en, dark, 1440 and 390).

## Decisions

docs/decisions/<date>-rename-files-to-drive.md: the area is called Drive; Google's service is always "Google Drive".

## Risks

Six languages must stay in step (`check:i18n`, `i18n-still-english`). Server words the AI repeats change, so server
tests that match them change too. Path words for the AI (folderLabels, prompt paths) keep their meaning.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`, web unit tests, the web
e2e for rail, files, phone tabs and onboarding, the server unit tests that match the changed words.

## Result

Built as planned in web i18n (six locales), desktop i18n, the server words the AI repeats, the help docs and the
tests. Two additions: the app map tells the AI that Drive is the app's own file area, not Google Drive; and the demo
practice label became "Practice: Gmail, Google Drive, Higgsfield" to stay within its 42 characters. The engine prompt
pin fixtures were updated by hand (the fake engine does not run on macOS); Linux CI checks them.
PR: https://github.com/trina-app/trina-ax/pull/1302
