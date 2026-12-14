# Artifacts are typed JSON content checked in three steps and saved as Drive files through the team-files write path

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-content-model (artifacts phase 1, PR 3; design `docs/design/artifacts.md` §3, §4, §6.4, §9,
  §11 in PR #1300; stacked on PR #1305)
- Plan: [20261209-1059-artifacts-content-model](../AGENTS/plan/20261209-1059-artifacts-content-model.md)

- **Ask:** the owner started artifacts phase 1 and asked to move fast. PR 3 is the content model, its validation,
  the `artifact_doc` tool, the tables and the Drive write. Templates, the viewer, sharing and exports come later.
- **Rule:**
  - **Content** (`server/src/artifacts/model.ts`): a template is code. It has an id, a version, a kind, names,
    layouts with named slots (`text`, `bullets`, `number`, `table`, `chart`, `image`, `status`) and the order of its
    slides. The AI writes slides `{ slides: [{ layout, slots, notes? }] }`, documents `{ meta, blocks }` or dashboards
    `{ filters?, tiles: [{ layout, slots, w }] }`. It never writes markup, coordinates or colours: no slot takes them.
    The limits are §3.3's: 3–30 slides, one chart or table on a slide, tables ≤ 8 × 8 and charts ≤ 4 × 12 on slides,
    document tables ≤ 12 × 200 and ≤ 20 charts, ≤ 24 dashboard tiles and ≤ 2,000 rows, and 2 MiB per file.
  - **Validation** (`validate.ts`) runs before anything is saved and stops at the first step with problems:
    1. Schema: zod, built per layout as a strict object, so an unknown slot or layout is an error and never dropped.
    2. Fit: the engine's fitter on every text whose slot gives its box. Then a slides template's layout reports what
       it could not place (`Template.problems`).
    3. Grounding, as the caller: every picture must be a PNG, JPEG, WebP or GIF Drive file the caller can read now,
       or one already in the artifact. Numbers are a hook (`Grounding.numbers`) with a TODO for PR 8, which will wire
       the turn's read record. The tool passes none yet.

    Problems go back to the AI as `path: reason` lines (`slides[3].slots.title: 31 characters do not fit 1 line
    (about 22 fit)`), and the AI is told that nothing was saved.
  - **The engine contract** (`engine/template.ts`, from the review of #1305):
    - `Template.problems(out)` gives `{ path, reason }` for the repair loop. The intro deck maps its own checks into
      it, and its behaviour is unchanged.
    - `Template.kind` is `'slides'` only, because the display list is a 1920 × 1080 page. Documents and dashboards
      get a separate renderer seam (`model.ts PrintRenderer`: a browser print with Paged.js, and DOCX) in a later PR.
      They are never faked as 16:9 pages.
    - `BrandTokens` gains optional `logo`, `footer` and `theme`, so the brand kit's tokens (#1307) map onto it
      without this PR depending on that branch.
    - Template metadata (name, layouts, order) is on `ArtifactTemplate`, which holds the engine template.
  - **Tables** (migration 370, additive):
    - `artifact_docs`: link id, path, ino and dev, kind, template id and version, creator, source chat,
      confidential, share and thumbnail version.
    - `artifact_doc_versions`: version, content sha256, size, asked_by, a request of up to 500 characters,
      restored_from and turn.

    A move updates `artifact_docs.path` in the same step that updates `file_versions.path`. The number is 370, the
    next free one in component C's range (300–399), clear of #681's 367 and the brand kit's 144. `created_by` is a
    plain id like `file_shares.created_by`: the file stays with the team when its creator leaves.
  - **The file** (`store.ts`): `{ format, kind, template, brandKit, title, content }` as JSON in a `.tslides`, `.tdoc`
    or `.tboard` file (Q9: three extensions). It is written with `FileService.writeBytes`, which applies the
    folder-rule write check as the caller, the size limits, the produced-type check, file events, and a
    `file_versions` row for the content it replaces.
    - Where it goes: `users/<me>/Artifacts/` from a person's own chat (Q1: only me), `<project folder>/Artifacts/`
      from a project chat (the project's members), or a folder the person named, after the wider-audience card.
    - A taken name gets " (2)".
    - Version n is the file itself when n is the newest. Otherwise it is the `file_versions` row of that path with
      the hash recorded for n. Retention follows the file-version rules (Q7's floor of 50 comes with the history
      route).
    - When the file has changed outside the tool, read shows it as it is, and edit and restore refuse.
  - **The tool** (`tool.ts`, `artifact_doc`) has five actions: `templates`, `create`, `read`, `edit` (a JSON Pointer
    patch on version `base`; a stale base is refused, and the patch cannot reach a prototype) and `restore` (an old
    version's content saved as the newest).
    - It is not offered to a guest (it is not in `GUEST_TURN_TOOLS`, and `run` refuses one).
    - It is not offered in a template or restricted run (`chat/tools.ts`), or in a shared chat (it is not in
      `SHARED_TOOLS`).
    - It is not offered to a sub-agent (`PARENT_ONLY_TOOLS`), because the chat card and the source chat belong to
      the main turn.
    - It is loaded on demand in the API engine (`ON_DEMAND_TOOLS`).
    - Content read back is data (`neutralizeTags`).
    - **It is offered only while a template exists.** Production registers none until PR 4 (S1, S3), so this PR
      changes nothing anyone sees. Tests register a test-only template (`tests/lib/artifact-test-template.ts`).
  - **§6.4:** every call runs with the caller's rights. Read and write go through the folder rules of the file's
    place, and new pictures must be readable by the caller. `source_chat_id` is named to the creator only.
  - **Restore is checked like an edit** (review of #1310). It runs the same three steps as the person restoring. A
    picture in the newest version stays allowed; any other picture must be one they can read. Otherwise an editor
    could bring back, by restoring, a picture they could not add by editing.
  - **The row is pinned to its file** (review of #1310, the way `file_shares` is):
    - `artifact_docs.state` is `live`, `trashed` (with `trash_id`) or `dead`. The trash, a restore from the trash, a
      purge, a move and a removed account update it in the same step as the file (`artifacts/file-life.ts`, called
      from `team-files/service.ts`).
    - `openDoc` opens only a live row whose file has the recorded inode and device. A different file written at the
      path is refused as "no artifact you can open". A file that came back as a copy with the artifact's newest
      content is pinned again.
    - A new artifact never takes a path that a live or trashed row holds. So a new artifact can never inherit an old
      one's versions, askers or requests.
    - A change made outside the app that replaces the file (and so its inode) also stops the row from opening. Direct
      editing is phase 2.
  - **Control and direction characters** (U+0000–U+001F except a line break, U+007F, U+200E/U+200F, U+202A–U+202E,
    U+2066–U+2069):
    - Refused in every content string.
    - A line break is allowed only where the slot has several lines by design: a text slot with `lines` > 1,
      speaker notes, a document paragraph, a callout.
    - Stripped from the title and the file name, so an RLO can't fake a file extension.
  - **A change to a file changed outside the app** (edit or restore) is refused before its content is parsed, so a
    file broken outside the app gets the same refusal.
  - **The pin also compares the birth time** (merge-queue run of #1310) wherever the file system reports one (it is
    stored as `artifact_docs.birth_ms`). Linux hands a freed inode number to the next new file, so inode and device
    alone let a new file at the same path pass.
  - **Not in the public demo:** `artifact_doc` is on the free-roam refused list (`demo/guard.ts`). It is new and not
    yet reviewed for a public visitor. Each artifact would stay as a file of the shared demo team, with its history,
    and the demo has no viewer or sharing for it yet. It is on demand in the API engine, like `intro_deck`.
  - **The intro deck's icon groups are numbered per slide** (`intro-deck/draw.ts Canvas`), not by a counter shared by
    the whole process. With the shared counter, the same deck got another display list once the process had drawn
    other decks, and the golden test failed in a CI shard where an earlier file drew decks.
    - The name only tells neighbouring paths apart: the PowerPoint writer gives each group its own sequential id. So
      the HTML, slide pages, PPTX and typst hashes are unchanged.
    - Only the `display` hash of the 7 cases with icons changed in the snapshot.
    - A new golden case checks that laying a deck out twice in one process gives the same display list.
  - **The app map** gets one line ("slides, documents and dashboards … artifacts from templates … saved in Files"),
    but only while the tool is offered, and never in a shared chat or a free-roam demo.
- **Why:**
  - Typed slots keep every layout intact and make the HTML safe: content is text that the engine escapes.
  - The team-files write path already holds every access check and the versioning, and an artifact must follow
    them, not repeat them.
  - Gating on the catalogue lets the plumbing merge before any template ships.
- **Left out:**
  - Templates and their renderers (PR 4).
  - The viewer `/a/<id>`, the chat card, and the history and restore routes (PR 5).
  - Thumbnails (PR 6).
  - Edit grants and sharing (PR 7). Until then, access is the folder rules only.
  - The edit session, the lock and queue, and numbers grounding (PR 8).
  - Exports (PR 9).
  - `audit_log` rows for `artifact.*`, which need labels on the Admin screen and come with PR 7 and PR 8. Every call
    is in `tool_events` now.
  - The server's safe fixes after two repair rounds (§4.2), which need real layouts (PR 4).
  - No route, so no security-matrix entry and no API docs change.
  - Pictures are judged by their extension only. The renderer PR (PR 4) must check the bytes (PNG, JPEG, WebP or
    GIF) before it draws or embeds one.
  - The request text kept with a version has no confidentiality check yet (a request typed in a confidential chat
    shows in the history). That comes with sharing (PR 7).
  - No lock per artifact and no rate limit yet. Two edits at once are kept safe only by the base version and
    `stale`. The lock, the queue and the limits of §7 come in PR 8.
- **Tests:** `tests/unit/artifacts-validate.test.ts`, `artifacts-store.test.ts` and `artifacts-tool.test.ts`. The
  intro-deck golden test passes unchanged.
- **Version impact:** minor. A new AI tool and two new tables, inert in production until templates exist.
