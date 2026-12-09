# Artifacts phase 1, PR 7: share with view or edit, the link page `/a/<id>`, audit

- Date (UTC): 2026-12-09 15:07
- Branch: `feat/artifacts-share` (stacked on `feat/artifacts-viewer` #1312, which is stacked on
  `feat/artifacts-content-model` #1310)
- Status: in progress
- Where: server/migrations (372), server/src/files/shares.ts (the edit level, artifact files only),
  server/src/artifacts/ (grant access in `openDoc`, restore by an editor, copy, request access), the routes and
  contract of artifact-docs and file-shares, web/src/components/FileShareDialog.tsx, web/src/pages/ArtifactView.tsx,
  the audit words, the mock team server. Why: the artifacts design (PR #1300, `docs/design/artifacts.md` §6, §9, §10.4,
  §11 PR 7)
- Version impact: minor. New share level, new routes (copy, request access), the viewer's Share. Nothing changes for
  plain files.

## Goal

The owner of an artifact shares it from the viewer's Share or from Drive's ⋯ › Share, with people, groups or the whole
team, each as **can view** or **can edit**. "Copy link" copies `/a/<id>`. A person a grant reaches opens the link and
sees the artifact; an editor can also restore versions. Everyone else gets the same 404 as for a missing artifact, with
an optional "Request access" that names only the link. A viewer can make their own copy ("사본 만들기").

## Decisions taken (owner: "use the doc's proposals")

- Q1: no change to where a new artifact is saved (only me, or the project's members).
- Q2: no public or external links.
- Q4: a member may give edit on an artifact they own while "Members can share files they own" is on (the existing
  `shareRight`); the team owner and admins on any team artifact.
- Q12: "사본 만들기" is in, because it reuses `createDoc`.

## Scope

In:

- **Migration 372** `ALTER TABLE file_share_grants ADD COLUMN edit INTEGER NOT NULL DEFAULT 0` (§6.1). An older build
  ignores it and reads every grant as view, which can only narrow access. 370 is #1310 and 371 is #1312.
- **The edit level, artifact files only.** `PUT /api/files/shares` takes an optional `edit` on each added person or group
  and a `levels` list (change view ↔ edit on a grant already there). Both are refused (400 `edit_artifact_only`) unless the
  file is a live artifact. The audit row for an artifact file is `artifact.share` / `artifact.unshare` (with the view and
  edit counts) instead of `file.share` / `file.unshare`. `GET /api/files/shares` adds `artifact: { id }` for an artifact
  file and `edit: true` on rows with edit.
- **Confidential artifacts** (§6.3): never shared. Adding people to one is refused (409 `artifact_confidential`) by
  both ways in (the dialog's PUT and the AI's share tool, both through `FileShares.change`).
- **Grant access in the viewer.** `openDoc` takes `{ grants: true }` from the viewer's routes only. When the folder
  rules refuse, the artifact opens only if the file's live `file_shares` row opens for the caller by a grant
  (`FileShares.open`: not a guest, the row live and pinned to the same file, the owner still edits it, a grant reaches
  them). It is then read as the file's keeper (its person for a personal file, else the server). Trashed, dead or moved
  rows follow `file_shares` (a move by someone else to a narrower folder drops the grants; the trash parks them).
  The AI tool keeps reading by the folder rules alone. Editing through the AI is PR 8.
- **Restore by an editor.** An edit grant lets the person restore. The write goes through the normal write path as the
  keeper (the grantee has no folder write), and the version row names the editor. The §6.4 picture check
  (`restoreChecked` → `groundingFor`) stays with the editor's own rights.
- **Meta for a grant reader**: `path` is null (a grant never shows the folder), `canEdit` comes from the edit grant,
  `canShare` is false, and `via: 'grant'`. The request words stay exactly as `requestVisible` decides; sharing never
  widens them.
- **Link page `/a/<id>`**: a signed-out visitor goes to sign in and comes back (the app's `?next=`). Someone who
  cannot open it gets the one 404 card, now with **Request access**: `POST /api/artifact-docs/:id/request`. The answer
  is the same whether the artifact exists or not (`sent`), so it never tells. For a real one, the existing
  `file_access_requests` row is made on the file's share row (made on first use, owned as `ensure` records it). The
  owner gets the existing `file.access_requested` notice and answers it with the existing Share/Decline (a view grant),
  and can raise it to edit in the Share dialog.
- **Copy** `POST /api/artifact-docs/:id/copy { version? }`: anyone who can open it copies that version into
  `users/<me>/Artifacts/` as a new artifact. It has its own history starting at v1, no request words, no source chat,
  and keeps the source's `confidential`. It is checked like an edit with the copier's own rights (pictures). Audited
  `artifact.copy`. 20 a minute per person.
- **Web**: the viewer shows Share (opens `FileShareDialog` on the file's path for a rules reader; a grant reader gets
  Copy link). It shows 사본 만들기 for everyone who can open it. `FileShareDialog` gains a level picker per row and for new
  picks (can view / can edit) when the server says the file is an artifact, plus the line from §10.4. Its Copy link
  copies `/a/<id>`. The 404 card gets Request access.
- **Audit words** for `artifact.share`, `artifact.unshare`, `artifact.copy` in six locales.
- **Security matrix and route coverage** for the two new routes, `docs:api` regenerated.

Out: the AI edit session (PR 8), exports (PR 9), pictures drawn for a grant reader (they need the artifact's own
picture route; the frame shows them only where the viewer can read them, which fails closed), Request access with an
edit choice in the owner's notice (the owner raises a view grant to edit in the dialog).

## Steps

1. Migration 372, `FileShares` edit level + confidential refusal + artifact audit names, contract.
2. `openDoc` grant path, keeper write, http meta/restore, copy, request access, routes, contract.
3. Unit/API tests: owner, view grant, edit grant, group, whole team, no grant, guest, moved away, trashed, revoked,
   request access, copy.
4. Web: dialog level control, viewer Share and Copy, 404 Request access, i18n, mock server, unit + e2e.
5. Security matrix, docs:api, decision file, changes file, checks, screenshots.
