# The Files area is called Drive; Google's service is always "Google Drive"

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/rename-files-to-drive (the owner, 2026-12-09)

- **Ask:** rename the app's **Files** area to **Drive**: the rail item, the list panel, the phone tab, the page titles
  and every place that names the area ("Open in Files", "on the Files screen", "Files › Trash"). Keep the words for
  items. Make sure Google's service is never a bare "Drive".
- **Rule:** the area's name per language:

  | en | ko | ja | zh | id | es |
  |---|---|---|---|---|---|
  | Drive | 드라이브 | ドライブ | 云盘 | Drive | Drive |

  Google's service is **Google Drive** in full in every language (Google Drive 파일, Google Drive 전체, 회사 Google
  Drive, the Google Drive API). Google's own "Shared drive" term (공유 드라이브, 共有ドライブ, 共享云端硬盘, Drive
  bersama, Unidad compartida) stays: it only shows inside the Google Drive share dialog.
- **What stays:** the routes (`/files`, `/files/view`, `/projects/<id>/files`), API names, disk paths, product ids
  and test ids; the item words (file, My files, Recent files, Shared with me, Team folders, Project folders, Trash);
  search's "Files" result tab and the composer's "Files" (files from this device), which name files, not the area; a
  project's own "Files" section (now its own key, `projects.page.files`); a room's or channel's "Files" list.
- **AI words:** the server text the AI repeats to the user says "in Drive" / "Drive › Trash" where it said "on the
  Files screen" / "Files › Trash", and the localized labels it quotes (policy/refusal.ts, delete-files.ts,
  route-messages.ts, skills/text.ts) follow the table. The app map tells the AI that Drive is the app's own file area,
  not Google Drive. Path words for the AI (folderLabels, prompt paths) are unchanged.
- **Why these words:** they are the words Google Workspace uses for Drive in each language (Drive, Google 드라이브,
  Google ドライブ, Drive untranslated in Spanish and Indonesian), so people read them as "the team's files in the
  cloud". In Chinese, Google calls its own product 云端硬盘; we use 云盘, the plain word Chinese office apps use for a
  team's cloud files, which also keeps our area apart from Google's.
- **Version impact:** patch (words only).
