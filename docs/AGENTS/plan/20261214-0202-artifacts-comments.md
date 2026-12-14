# Comments on artifacts (artifacts phase 2)

- Date (UTC): 2026-12-14 02:02
- Branch: `feat/artifacts-comments`
- Status: done
- Where: Team AX core, `server/src/artifacts/`, `web/src/pages/ArtifactView.tsx`. Why: artifacts are core Drive files
  and their viewer is core (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new feature, five endpoints, an additive migration readable by older builds)

## Goal

People who can open an artifact (`/a/<id>`) talk about it there: a comment on a slide (or page) or on one block of it,
@mentions, resolve and reopen. An editor turns a comment into an AI edit request ("AI에게 반영 요청"), so a viewer's
suggestion reaches the deck without copy and paste. Design: docs/design/artifacts.md (branch `docs/artifacts-design`)
§11 Phase 2, §6, §6.4, §7.

## Scope

In:
- Migration 376 (`_c_`, 375 is taken on dev): `artifact_comments` (doc, version, page index, slot path, author, body,
  mentions, resolved, the AI edit it became) and `artifact_comment_notices` (the Activity row of a mention).
- `server/src/artifacts/comments.ts`: list, post, resolve/reopen, delete own, apply with AI. Every route opens the
  artifact with `openDoc` (`{ grants: true }`, the viewer's rule): anyone it refuses gets the missing artifact's 404.
  Who: read (view or edit, also a guest where the folder rules let them read) may comment; the author or an editor
  resolves and reopens; an editor applies with AI through `startArtifactDocEdit` (lock, queue, limits, §6.4 scope).
- Mentions: the picker lists the people who can read the artifact now; the server keeps a mention only for a person
  `openDoc` opens it for at send time, and refuses the comment (409 `mention_no_access`, nothing saved) when one cannot,
  so a mention never grants access or names the artifact to them. The viewer then offers Share (to someone who may).
- Activity notice `artifact.comment_mention` (no push, like file shares): title and link read live, only while the
  person still opens the artifact; else "a comment you can no longer see".
- Life with the file: trash keeps them (the row waits), purge and account forget delete them with the artifact rows
  (`file-life.ts`), a move keeps them (they hang on the artifact id, not the path).
- The AI: `artifact_doc read` does not return comments (decision below); "apply" hands one comment's words as the
  editor's own request.
- Viewer: Comments button with a count in the header, a side column on a computer (tabbed with History), a bottom sheet
  on a phone, a marker with a count on the slide and the pager, composer anchored to the slide shown and an optional
  block, "older version" on comments made on an earlier version. Strings in all 6 locales.
- API docs, security matrix entries, route coverage.

Out: editing a comment, replies (threads), reactions, push for mentions, comments in search, comments on free-form
(page) artifacts' inner elements (a page is one page), realtime (the panel refreshes on open, on post and every 15 s
while open).

## Steps

1. Migration, contract (`shared/src/api/artifact-docs.ts`), notification event type.
2. `comments.ts` + routes + file-life hooks + notices + account cleanup.
3. Web: panel, sheet, markers, header count, mention picker (rooms' TokenTextarea/useMentionMenu), i18n.
4. Tests: unit/API (roles, 404, guest, resolve, mentions, apply, purge, move, old version), security matrix, web e2e,
   screenshots.
5. Decision file, `changes/artifacts-comments.md`, API docs.

## Decisions

- `docs/decisions/20261214-artifacts-comments.md`: who comments, resolves and applies; mentions of non-readers are
  refused; the AI does not read comments; storage and life with the file.

## Risks

- Migration number: 376 checked free on dev and in open PRs (parallel PRs team templates and direct edit may need
  another number: whoever lands second renumbers).
- Leaks: comment text and the artifact title only through `openDoc` as the reader; notice text read live.
- Viewer page is shared with the direct-edit PR: changes kept to a new component and a few lines in the page.

## Tests

`bun run typecheck`, `check:prepush`, `check:docs`, `check:i18n`, `tests/unit/c-artifact-comments.test.ts`,
tests/security, `web/test/e2e/artifact-comments.spec.ts`, screenshots in /tmp/artifacts-comments/.

## Result

Built as planned: migration 376, `server/src/artifacts/comments.ts` and `comment-notices.ts`, six routes
(`routes/artifact-comments.ts`), the viewer's Comments tab / sheet, slide markers, header count and the Activity row, in
6 languages. Differences from the plan: delete is the author's only (editors resolve); block anchoring is a list of the
slide's blocks in the box, not a click inside the slide (the frame has no script); markers count a page's open comments
whatever version they were made on (the list says "older version"). Tests: `tests/unit/c-artifact-comments.test.ts`
(15), the permission matrix cases, all of tests/security, `web/test/e2e/artifact-comments.spec.ts`. PR: see the
branch's pull request into dev.
