# Files and sharing say what is true: the folder row, a deleted group's folder, waiting guest links, plain access toasts

- Date: 2026-12-02
- Status: accepted
- Supersedes: none
- Branch: fix/files-sharing-p1 (full audit 2026-12-02, area B items 1–4 and 6; plan
  docs/AGENTS/plan/20261202-1132-files-sharing-p1.md)

- **Ask:** the 12-02 audit found five places in files and sharing that told a non-developer something untrue or
  nothing: a team file's Share dialog listed only the owner while 18 people open it, and its "add people" box only sent
  a request; deleting a group said nothing about its folder, renaming it never said the folder keeps its name; a member
  could not see, copy again or cancel a guest link they made (each one held a guest place for 7 days); making a project
  showed the maker a toast with a raw path; Projects › Trash rows without Restore gave no reason and no date.
- **Rule:**
  1. A team file's Share dialog ends its list with "Everyone who can open <folder>" and, where the person may know it
     (the same rule as the folder's chip: only where they can write), how many people or "Everyone on the team". Someone
     who may not share sees one button "Ask <owner> to share it"; the people search shows only after it.
  2. Deleting a group says its folder and what is in it stay, open to admins only from then on. Each member who loses
     the folder gets one Activity row ("<admin> deleted the group <name>. Its folder <folder> is now open to admins
     only."), never pushed. Renaming a group says the folder keeps its name; the folder is **not** renamed with it:
     scheduled tasks, file links, skills and chats point at the path, and an admin can rename the folder in Files.
  3. A place's guest links nobody has used yet are listed in its Share dialog to their maker (the owner and admins see
     every one): until when each works, "Copy new link" and Cancel. The token stays hashed, so the old address can't be
     shown again: "Copy new link" makes a new link for the same guest name, place and AI and stops the old one in the
     same write (it never takes a second guest place); the new link is the renewer's (an admin who renews a member's link
     makes it theirs). Cancel frees the guest place at once.
  4. The folder-access toast names places in words ("You can now open the project “Quotes”.", "You can no longer open
     the folder “Sales”.") and is not shown to the person who made the change (their lists still read again). Older
     apps keep the paths line.
  5. Projects › Trash rows say when the project is deleted for good, and a row without Restore says who can restore it.
     A row past that date is hidden (nobody can bring it back).
- **Why:** people compare these screens with Google Drive and Slack, which never show a partial access list or a path,
  and always let you see and revoke pending invitations.
- **Permissions:** unchanged for files. New routes: `GET /api/guest-invites` (403 for someone who may not invite into
  the place; a member gets only their own links), `DELETE /api/guest-invites/:id` and `POST /api/guest-invites/:id/renew`
  (its maker, the owner, an admin; 404 for anyone else, a guest, a used or cancelled link and a member invite). The
  folder count comes from the existing `GET /api/files/audience` answer, so a member learns no number they could not
  read before.
- **Left out:** renaming a group's folder with the group; mail for guest links; the list in a group chat's invite
  surface (the route takes `kind=room` already; only the project's Share dialog shows it for now).
- **Tests:** `tests/unit/a-guest-links.test.ts`, `tests/unit/a-group-delete-notice.test.ts`,
  `tests/unit/b-access-notice-words.test.ts`, `web/test/unit/access-notice-text.test.ts`, the permission matrix cases,
  e2e `web/test/e2e/files-sharing-p1.spec.ts`.
- **Version impact:** minor (new routes, a new Activity row, migration 137).
