# Artifacts phase 1, PR 3: content model, validation, `artifact_doc` tool, tables, Drive file write

- Date (UTC): 2026-12-09 10:59
- Branch: `feat/artifacts-content-model` (stacked on `feat/artifacts-template-engine`, PR #1305)
- Status: done
- Where: server/src/artifacts/ (new: model, validation, catalogue, store, tool), server/migrations/, the tool wiring
  (tools/index.ts, chat/tools.ts, chat/subagents.ts, rooms/ai-tools.ts, step labels), the app map. Why: the artifacts
  design (PR #1300, `docs/design/artifacts.md` §3, §4, §6.4, §9, §11 PR 3)
- Version impact: minor. A new AI tool and two new tables (additive). The tool is inert in production until PR 4 adds
  the first templates (its catalogue is empty, so it is not offered)

## Goal

The AI makes slides, documents and dashboards as **artifacts**: typed JSON content filled into a template's named
slots, checked on the server, and saved as a Drive file (`.tslides`, `.tdoc`, `.tboard`) through the team-files write
path. This PR is the model and the plumbing; the templates (S1, S3), the viewer, sharing and exports come later.

## Scope

In:

- **Content model** (`server/src/artifacts/model.ts`): the template type (§3.3: layouts with named slots `text`,
  `bullets`, `number`, `table`, `chart`, `image`, `status`) and the content per kind (slides, document, dashboard), with
  the phase 1 limits (§3.3 table) and a 2 MiB cap on the file.
- **Validation** (`validate.ts`) in the doc's three steps: (1) schema (zod, unknown slots rejected, slot limits),
  (2) fit with the engine's fitter (`fitText` / `perLine`): "slides[3].slots.title: 31 chars, fits about 22 on 1 line",
  (3) grounding: pictures must be Drive paths the requester can read (done here), numbers must come from the material
  (a hook, `groundNumbers`, called with the content and the requester; a TODO until the turn's read record is wired,
  as the intro deck's truth checks are, in PR 8). Problems are specific paths and reasons for the AI to fix.
- **Catalogue** (`catalogue.ts`): `registerArtifactTemplate`. Production registers none (PR 4 adds S1, S3), so the tool is
  not offered. Tests register a minimal test-only template (`tests/lib/artifact-test-template.ts`) with an engine layout
  so the HTML escaping is tested end to end.
- **Tables** (migration 370, additive): `artifact_docs` (id = link id, path, ino, dev, kind, template id and version,
  created_by, source_chat_id, confidential, share_id, thumb_version, created_at, updated_at) and `artifact_doc_versions`
  (doc_id, version, file sha256, asked_by, request ≤ 500, restored_from, turn_id, created_at). A move keeps the row (the
  same move step that moves `file_versions` and `file_shares`). 370: the next free number in component C's range
  (300–399; `bun run check:migrations`), clear of #681's 367 and the brand kit's 144.
- **Drive write** (`store.ts`): the file is `{ format, kind, template, brandKit, content }` JSON, written with
  `FileService.writeBytes` (folder-rule write check, limits, type check, `file_versions` row of the earlier content,
  file events). Place: `users/<me>/Artifacts/` from a person's own chat, `<project folder>/Artifacts/` from a project
  chat, or a `place` folder the person named (write-checked). A name taken gets " (2)". Version n's content is the file
  (newest) or the `file_versions` row whose sha256 is the one recorded for n.
- **`artifact_doc` tool** (`tool.ts`): `templates`, `create`, `read`, `edit` (JSON-patch-like ops on version `base`;
  `stale` when base is not the newest), `restore`. Offered like other file-writing tools; never to guests (not in
  `GUEST_TURN_TOOLS`, and refused in `run`), template or restricted runs, shared chats (not in `SHARED_TOOLS`), or
  sub-agents (`PARENT_ONLY_TOOLS`: the chat card and `source_chat_id` belong to the main turn). Errors come back as
  fixable messages. Content read back is wrapped as data (`neutralizeTags`).
- **§6.4 scope rule**: a call runs with the caller's own rights: read checks the file with the caller's folder rules;
  `source_chat_id` is returned to the creator only; grounding checks pictures with the caller's rights.
- **App map**: one line ("slides, documents and dashboards are made as artifacts from templates and saved in Drive"),
  only while a template exists (so production prompts do not change until PR 4).
- Decision file `docs/decisions/20261209-artifacts-content-model.md`.

Out: templates S1/S3 and their renderers (PR 4), viewer `/a/<id>`, chat card, history route and restore route (PR 5),
grid thumbnails (PR 6), edit grants and share (PR 7), edit session, lock and queue, numbers grounding (PR 8), exports
(PR 9). No route, so no security-matrix entry and no API docs change. No UI, so no `changes/` file.

## Steps

1. This plan.
2. Model, validation, catalogue, test template; unit tests (Korean and English fixtures, overflow cases).
3. Migration 370 and the store (Drive write, versions, move hook); tests.
4. The tool and its wiring and gating; tests (create/read/edit/restore, stale, owner / project member / guest).
5. App map line, step label, decision file; typecheck, check:prepush, check:docs, check:i18n, unit tests, intro-deck
   golden test, tests/security from a short worktree.
6. PR into `dev`, stacked on #1305.

## Open questions (design §12), answered with the doc's proposal

- Q1 default scope: only me (My files), or the project's members (project folder).
- Q7 versions: every save is a file version; retention is the file-version rules (the "at least 50" floor comes with
  the history route in PR 5).
- Q9 extensions: three, `.tslides`, `.tdoc`, `.tboard`.

## Risks

- A person edits the JSON file directly (Files' text editor): the newest file sha256 no longer matches the newest
  version. Edit and restore then refuse with a clear message ("changed outside artifact_doc: read it again"), and read
  shows the file as it is with its problems. Direct editing is phase 2.
- Migration number taken by another PR before merge: re-check dev before the queue.
- Prompt pins: the tool is not offered and the app map line is absent without templates, so production prompts are
  unchanged.

## Tests

- `tests/unit/artifacts-validate.test.ts`: schema, limits, unknown slot, fit overflow (ko, en), pictures readable,
  grounding hook called, script in content escaped in the engine's HTML.
- `tests/unit/artifacts-store.test.ts`: migration columns, create in My files / project folder, versions map to
  file_versions, move keeps the row.
- `tests/unit/artifacts-tool.test.ts`: create/read/edit/restore, stale base, owner, project member, guest refused,
  another person's personal artifact not readable, source chat only to the creator, not offered without templates,
  parent-only.
- `tests/unit/b-intro-deck-golden.test.ts` unchanged and green.
