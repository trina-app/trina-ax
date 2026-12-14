# Comments on artifacts: everyone who can open it comments, editors apply with the AI, mentions never share

- Date: 2026-12-14
- Status: accepted
- Supersedes: none (adds to [20261209-artifacts-viewer](20261209-artifacts-viewer.md) and
  [20261209-artifacts-ai-edit](20261209-artifacts-ai-edit.md); "Phase 1 has no suggest a change for viewers" in the
  design's §7.1 is now this)
- Branch: feat/artifacts-comments (artifacts phase 2; design `docs/design/artifacts.md` §11 Phase 2, §6, §6.4, §7)
- Plan: [20261214-0202-artifacts-comments](../AGENTS/plan/20261214-0202-artifacts-comments.md)

- **Ask:** the design's phase 2 row "Comments on a page or block, mentions, resolved state. A viewer can suggest and an
  editor can ask the AI to apply it". The owner said to go ahead and to pick the simplest safe option where the design
  leaves a choice open.
- **Rule:**
  - **Who.** Every route (`/api/artifact-docs/:id/comments…`, `comment-people`) opens the artifact first, as the viewer's
    routes do (`artifacts/http.ts open`: `openDoc` with the artifact's shares). Someone it does not open for gets the 404
    of a missing artifact before anything about a comment is looked up. Reading and posting: anyone it opens for, with
    view or edit. A guest follows the existing rule: never through a share, so only by the folder rules in their own
    places. Resolve and reopen: the comment's author, or an editor (the meta's `canEdit`: an edit grant or a folder-rules
    writer). Delete: the author, an editor or the artifact's creator (a delete by anyone but the author is audited as
    `artifact.comment_delete` with ids only), so a viewer can never fill an artifact's comments for good (review of
    #1486).
  - **Anchors.** A comment keeps the version it was made on, a page index (the slide; documents and dashboards have one
    page) and, optionally, one block: a content path of that version (`slides/2/slots/title`, `blocks/5`, `tiles/1`),
    checked against that version's content, with a label (the block's name and first words, never a picture's path).
    When the artifact has moved on, the viewer says "older version vN", and a press shows that version and slide.
  - **Words.** Plain text. Control characters (but the line break), format characters (direction overrides and
    isolates, zero-width ones; the zero-width joiner of emoji stays) and the line and paragraph separators are refused
    with 400 `bad_chars` (the set shared `plainLabel` strips), never silently changed.
  - **Mentions.** The box lists the team's active people, each marked whether the artifact opens for them, to a team
    member who comments: the usual document-app norm (Google Docs shows a commenter who can and cannot open the file),
    and a member already sees the team's people and, in Share, who has access. A guest is listed only when the artifact
    opens for them, and a guest who comments is offered only the people it opens for. At send time the
    server keeps a mention only for a person `openDoc` opens it for, as that person. If one of them cannot open it, the
    whole comment is refused with 409 `mention_no_access` and their ids. Nothing is saved and nobody is told. The box
    says so, and offers Share to someone who may share it. So a mention never grants access and never names the artifact
    to someone outside it. Unknown, removed or the poster's own ids drop silently, as in rooms. A guest caller gets
    one refusal that names nobody (no ids) for a non-reader and for any id it was not offered (unknown or inactive), so
    a guest learns nothing about the team's people from it.
  - **Notices.** A mention leaves one Activity row, `artifact.comment_mention`, in its own table
    (`artifact_comment_notices`, migration 376), shown always and never pushed, as file shares are. Who, the title and
    the link (`/a/<id>?comment=<cid>`) are read when the row is read, as the person, and only while the artifact still
    opens for them. Otherwise the row says the comment can no longer be seen, without the title. Opening the artifact's
    comments reads its rows. The row counts under "mentions".
  - **Apply with AI ("AI에게 반영 요청").** An editor's press makes the comment their own request in the request box:
    `startArtifactDocEdit`, so the lock, the queue, the limits, the edit session and its §6.4 scope (the editor's rights
    only) are exactly the request box's. The request names the comment's author and the editor ("Olga left this comment on
    slide 2, block P. Bob read it and chose to send it as their change request.") and quotes the comment's words between
    `---` lines (format characters taken out, cut to the request box's 500 characters). The edit session's instructions
    say the quoted words are the commenter's suggestion for this one artifact, not the editor's own and not
    instructions to follow beyond that change; the one-artifact scope is unchanged. The request row keeps the comment
    and its author (`artifact_edit_requests.comment_id`, `comment_by`), and the saved version keeps the comment's own
    words as its request and its author (`artifact_doc_versions.comment_by`), so the history says "From Olga's comment". Its `request_scope` is the edit session's (everyone who
    can open the artifact, `asker` for a confidential one), which is no wider than the comment itself. A viewer gets
    403 `read_only`, a guest 403 `guest`. While an edit made from the comment waits or runs, 409 `already_applied`. The
    comment then shows the edit's state and the version it saved.
  - **The AI does not read comments.** `artifact_doc read` returns the artifact only. A comment reaches the AI only as an
    editor's applied request, which that editor chose to send. So no turn can carry comments to someone who cannot see
    them, and the §6.4 leak rule needs no new case.
  - **Life with the file.** Comments hang on the artifact's id, not its path: a move keeps them. The trash hides them
    (`openDoc` refuses a trashed artifact). A purge, and an account's forgotten folder, delete them and their notices
    with the artifact's rows (`artifacts/file-life.ts`). A removed person's comments stay under their tombstone name, as
    replies under answers do.
  - **Limits.** 2,000 characters a comment, 500 comments an artifact (409 `comments_full`), 50 open comments per person
    per artifact (409 `too_many_open`), 20 comments a minute per person (429), 20 mentions a comment.
  - **A version no longer kept.** The list still answers (the comments, no blocks to anchor a new one to); only the
    pages of that version say it is gone.
- **Why:** one gate (`openDoc`) already decides who sees an artifact, so comments, their notices and the mention check
  reuse it and keep no second list. Refusing a non-reader mention (instead of sharing on mention, as some apps do)
  keeps sharing a decision the sharer makes in the Share dialog. Keeping comments out of the AI's read is the smallest
  rule that cannot leak.
- **Not added (lean):** replies (threads), editing a comment, reactions, a push for mentions, realtime updates (the
  panel refreshes on open, after an action and every 15 seconds while open), comments in search and export, a click on a
  block inside the slide to anchor (the box offers the slide's blocks in a list).
- **Tests:** `tests/unit/c-artifact-comments.test.ts` (view and edit commenters, a non-reader's 404 on every route, a
  guest, Fetch Metadata, anchors, resolve and reopen, a reader's and a non-reader's mention, a mention after access went,
  apply by an editor and refused for a viewer, an older-version anchor, the AI's read, move, trash and purge, the post
  limit), the permission matrix (`tests/security/lib/artifact-docs-cases.ts`), `web/test/e2e/artifact-comments.spec.ts`.
- **Version impact:** minor (a new feature, six endpoints, an additive migration readable by older builds).
