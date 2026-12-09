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
  - **An edit grant restores**, for a grant reader and also for someone the folder rules let read but not write (a team
    artifact in a read-only folder shared as Can edit). Without folder write, the new version is written through the
    normal write path as the file's writer: its person for a personal file, the share's owner for a team file. A team
    file with no owner known takes no edit grant at all (400 `edit_no_owner`); it is never written as the server. The
    version row names the editor (`asked_by`), the file's own event names the writer. The picture check in
    `restoreChecked` still runs with the editor's own rights (§6.4). A file changed since it was read is refused as
    `stale` before the write, so the write path never leaves a conflict copy in the owner's folder.
  - **Pictures for a grant reader.** The pages are laid out from a copy of the content where every picture they cannot
    open themselves points at a placeholder (`maskPictures`), so no path of the owner's folders reaches the page. A
    restore or copy refused for such a picture does not name it to them either.
  - **Through a grant, an artifact is its viewer only.** Its raw JSON names the owner's pictures, so a file share or a
    shared folder never serves it: the download answers 409 `artifact_use_viewer` (with the artifact id for a file
    share), and the AI's reads through a grant (a `/f/` link, a shared path, a file inside a shared folder) refuse with
    the same code. The AI's `artifact_doc` stays on the folder rules until PR 8. Shared with me, the `/f/<id>` page and
    the AI's shared-with-me list point at `/a/<id>`. Someone a shared folder lets in has no viewer yet (the viewer opens
    through a file share only); that is a follow-up with L5 below.
  - **Undo** of a removal brings an editor back as an editor, while the file is still a live artifact.
  - **The request words do not widen.** `requestVisible` and the stored `request_scope` (#1312) decide them as before.
    A grant changes who opens the artifact, not whose words they read.
  - **The link page** `/a/<id>`: signed out → sign in and back (`?next=`). Someone it does not open for gets the one 404
    card, with **Request access**. `POST /api/artifact-docs/:id/request` answers `sent` alike for an unknown, trashed,
    confidential or already-open artifact, so it never tells that one exists. A real request is the existing
    `file_access_requests` row on the file's share row (made on first use, as `linkFor` would). The owner gets the
    existing `file.access_requested` notice, which names the file they can open, and answers with the existing Share or
    Decline (a view grant). They raise it to edit in the dialog.
    - The body is the same for every id: `askedAt` is always the moment of this call, never an earlier request's time
      (review of #1323).
    - Every call costs one from the asker's hourly budget (20): a real request by its row, any other call (unknown,
      trashed, confidential, already open, already asked) by an in-memory entry. The 429 comes at the same count either
      way.
    - Every refusal behind it (already asked, nobody to ask, the owner's daily limit of 5) is answered `sent` too. The
      per-owner daily limit stays a weak oracle in what it does, not in the answer: after about 6 links to one owner the
      owner is no longer asked, which the asker could notice only by never being let in.
    - Timing: a real id does more work than an unknown one (about 2 ms against 0.2 ms), so every call is padded to at
      least 5 ms (`ARTIFACT_REQUEST_MIN_MS`), refusals included. We chose a fixed floor over doing the same lookups
      for fake ids: it covers every path, now and as the work changes.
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
- **Not done here:** pictures drawn for a grant reader (they see an empty frame, which fails closed; the artifact's own
  picture route comes later), an edit choice in the owner's request notice, editing through the AI (PR 8) and exports
  (PR 9).
- **Follow-up (an existing gap, not this PR's):** a confidential artifact's file inside a folder its owner shared is
  reachable through that folder's `/f/` link like any file there. The folder share should leave confidential artifacts
  out (review of #1323, L5).
