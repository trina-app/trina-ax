# An artifact is shared through its file's share, with a view or edit level per grant; its link page answers everyone without access with the same 404

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-share (artifacts phase 1, PR 7; design `docs/design/artifacts.md` §6, §9, §10.4, §11 in PR
  #1300; stacked on PR #1312 and PR #1310)
- Plan: [20261209-1507-artifacts-share](../AGENTS/plan/20261209-1507-artifacts-share.md)

- **Ask:** the owner wants artifacts phase 1 fast, and said to take the design doc's proposals for its open questions:
  Q1 (where a new artifact is saved: unchanged), Q2 (no public links), Q4 (members may give edit on artifacts they own
  while "Members can share files they own" is on), Q12 ("사본 만들기" in phase 1 if it stays small).
- **Rule:**
  - **One share, the file's.** An artifact's sharing is its file's `file_shares` row and grants (§6.1). Everything that
    already governs a file share governs it: who may share (`shareRight`: its owner with edit access, a member only
    while the team switch is on; the team owner and admins for a team file), guests never through a grant, the owner
    must still edit the file, the row follows moves and the trash, and a move by someone else to a narrower place
    removes the grants.
  - **The edit level** is `file_share_grants.edit` (migration 372). The `role` CHECK stays: migrations are additive, and
    an older build reads every grant as view. It is allowed only on a live artifact's file. `PUT /api/files/shares`
    refuses `edit` on an add and `levels` elsewhere with 400 `edit_artifact_only`, and a folder share never takes it.
    Changing a level needs the same right as adding someone.
  - **A confidential artifact is never shared** (§6.3): an add on its file answers 409 `artifact_confidential`, by every
    way in (the dialog's PUT and the AI's share tool both go through `FileShares.change`).
  - **Opening through a grant.** `openDoc` takes `{ grants: true }` from the viewer's routes only. When the folder rules
    refuse, the artifact opens when its file's live share row opens for the caller by a grant (`FileShares.open`). The
    file is then read as its keeper: its person for a personal file, else the server. The caller never gets the path
    (`meta.path` is null, as `/f/<id>` never shows a folder). The AI's `artifact_doc` tool keeps reading by the folder
    rules alone until the edit session (PR 8) brings grants in with its own scope rule.
  - **An edit grant restores.** The grantee has no write on the folder, so the new version is written through the normal
    write path as the file's keeper. The version row names the editor (`asked_by`). The picture check in `restoreChecked`
    still runs with the editor's own rights (§6.4), so a picture they cannot read never comes back through their restore.
    The file's own event names the keeper.
  - **The request words do not widen.** `requestVisible` and the stored `request_scope` (#1312) decide them as before.
    A grant changes who opens the artifact, not whose words they read.
  - **The link page** `/a/<id>`: signed out → sign in and back (`?next=`). Someone it does not open for gets the one 404
    card, with **Request access**. `POST /api/artifact-docs/:id/request` answers `sent` alike for an unknown, trashed,
    confidential or already-open artifact, so it never tells that one exists. A real request is the existing
    `file_access_requests` row on the file's share row (made on first use, as `linkFor` would). The owner gets the
    existing `file.access_requested` notice, which names the file they can open, and answers with the existing Share or
    Decline (a view grant). They raise it to edit in the dialog. The hourly budget is checked for every id alike. The
    per-owner daily limit is only reached on real artifacts; we accept that small tell (it needs six link ids from one
    owner).
  - **사본 만들기** `POST /api/artifact-docs/:id/copy`: anyone who opens the artifact (also through a grant) copies one
    version into `users/<me>/Artifacts/` as a new artifact, through `createDoc`. It has its own history from v1, no
    request words, no source chat, and the source's `confidential`. It is checked like a new artifact with the copier's
    own rights: a picture they cannot read makes it 409 `not_copyable` (nothing of the source counts as kept). Audited
    `artifact.copy`, 20 a minute per person.
  - **Audit**: a grant change on an artifact's file is `artifact.share` / `artifact.unshare` (not `file.share`), with the
    counts and `edit` (grants given or raised to edit). Copy is `artifact.copy` with the source's link id only.
  - **The dialog** is `FileShareDialog`. When the server says the file is an artifact (`artifact: { id }`), each row and
    the new picks get Can view / Can edit, one line says what editors can and cannot see, and Copy link copies `/a/<id>`.
    The viewer's **Share** opens it for someone the folder rules let read the file. A grant reader gets Copy link there
    instead, since the dialog works on a path they never see.
- **Why:** reusing the file share keeps one model of who opens what, with one set of rules for moves, the trash, guests
  and the team switch. Reading and writing as the keeper keeps the grant to that one file, while the checks that could
  bring in other material (pictures) stay with the person. A uniform answer from Request access is the only way the 404
  can stay the same for a missing and a forbidden artifact.
- **Not done here:** pictures drawn for a grant reader. The frame inlines pictures with the viewer's own rights, so a
  grant reader sees an empty frame where they cannot read the picture, which fails closed. The artifact's own picture
  route comes later. Also not here: an edit choice in the owner's request notice, editing through the AI (PR 8) and
  exports (PR 9).
