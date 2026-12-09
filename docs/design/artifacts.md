# Artifacts: slides, documents and dashboards from templates, saved in Drive

- Date: 2026-12-09
- Status: proposal for the owner (Dion). Nothing here is built yet.
- Decision: [20261209-artifacts-direction](../decisions/20261209-artifacts-direction.md) (proposed)
- Plan: [20261209-0915-artifacts-design](../AGENTS/plan/20261209-0915-artifacts-design.md)

Trina AX is a team AI workspace for Korean office workers. Local Claude Code and the local-dev features are gone, so
the product can stay simple. The next big thing is **artifacts, like Claude's**, but made for office work: a person
asks in chat and gets a branded deck, report or dashboard. The deck is saved in Drive, shared like any file, changed by
asking the AI again, and downloaded as PowerPoint, PDF or Word.

---

## 1. Goals and non-goals

**Goals**

| # | Goal | Done when |
|---|------|-----------|
| G1 | The AI makes slides, documents and dashboards **from templates** | It writes structured content (titles, bullets, numbers, tables, chart data), never free-form HTML, for these kinds |
| G2 | The team's **brand kit** is on every artifact | An admin sets logo, colours, font and footer once, and every new artifact and export uses them |
| G3 | Every artifact is **a Drive file with its own link** | It shows in the Drive grid with a first-page thumbnail and opens at `/a/<id>` |
| G4 | **Share** with view or edit, using the sharing model we already have | Only me, people or groups, or Everyone on the team, each with view or edit |
| G5 | **Edit through the AI** | An editor opens it full screen, types a change request, and gets a new version. History shows who asked, and any version can be restored |
| G6 | **Export** | Editable PPTX, PDF and DOCX |

**Non-goals**

- **Not a Google Docs or Slides clone.** There is no free canvas, no drag handles and no text cursor in phase 1.
  People edit by asking the AI. Direct text editing for documents comes in phase 2, and live co-editing in phase 3.
- No public web publishing. A link opens only for people who already have access (see §6).
- No imported third-party template packs. Slidesgo and SlidesCarnival forbid redistribution inside a product, and
  "free with credits" decks have the same problem.
- Free-form chat artifacts (`html`, `react`, `svg`, `mermaid`, `markdown`, `code`) stay. Templates are the default
  for slides, documents and dashboards; free-form is the fallback for what no template fits (owner decision
  2026-12-09). Until PR 13 they stay as they are, in the chat panel; PR 13 gives them the same Drive file, link,
  sharing and versions as template artifacts (§4.4).

---

## 2. What exists vs what is new

The repo already has most of the pieces. The key existing piece is the **intro deck** (`intro-deck`, "D2"). It works
exactly the way this design wants: the AI fills typed slots, the server checks them, lays them out once as a display
list, and draws that one list as the preview, the PPTX and the PDF.

| Area | Exists today (file:line) | New in this design |
|------|--------------------------|--------------------|
| Chat artifacts | `artifacts` table, one row per version grouped by `key` in a chat (`server/migrations/001_init.sql:66`). `asked_by` and `restored_from` (`server/migrations/440_b_artifact_versions.sql:8`). Tool actions create, update, rewrite, read, restore (`shared/src/tools.ts:406`). Size limits of 10 MiB per version, 200 versions and 100 MiB per chat (`server/src/tools/artifact.ts:23-29`) | Template artifacts live in **Drive**, not in the `artifacts` table. A chat keeps only a card that points at the file |
| Restore | `POST /api/artifacts/:id/restore`, 30 per minute per person, writes the chat line and tells viewers (`server/src/tools/artifact.ts:221-264`, `server/src/routes/artifacts.ts:21`) | The same idea for a Drive artifact: `POST /api/artifact-docs/:id/restore` |
| Panel and sandbox | Opaque-origin iframe, `sandbox="allow-scripts"`, fixed receiver `/sandbox/frame`, vendor modules only (react, recharts, lucide) (`web/src/lib/artifacts.ts:2-27`). CSP with `connect-src 'none'` (`web/src/lib/artifacts.ts:39-52`). A confidential chat outside the desktop app gets no scripts (`web/src/lib/artifacts.ts:212`). Versions ‹ v2 / 3 › and Restore (`web/src/components/ArtifactPanel.tsx:1-3,210-218`). "Save to the team folder" (`ArtifactPanel.tsx:113-119`) | A **full-screen viewer** at `/a/<id>` that uses the same frame. Template HTML is made by the server from checked data, so content never becomes markup (§9) |
| Slot-filled decks | `intro_deck` tool: outline → slide → review steps (`server/src/intro-deck/build.ts:1-13`). Typed slide kinds (`shared/src/api/intro-deck.ts:23`). Themes from the brand colour (`server/src/intro-deck/theme.ts:1-10`). Layout to a display list on a 1920 × 1080 grid (`server/src/intro-deck/layout.ts:1-20`). That one list is drawn by `html.ts`, `pptx.ts` and `typst.ts`. Text fitter (`text.ts`) | Generalise this engine from one deck kind to **templates**: slides (S1–S3), and new layout code for documents and dashboards |
| PPTX writer | Our own writer, **not pptxgenjs**. pptxgenjs "writes the Chinese charset on Hangul runs, has no gradients, no line-break control and no font embedding" (`server/src/intro-deck/pptx.ts:1-7`). It embeds Pretendard (`pptx.ts:25`, `eot.ts`) and sets `eaLnBrk="0"` so an edit never splits a Hangul word | Add native **tables** and **charts** to our writer. Native Excel chart XML already exists for make_file (`server/src/tools/make-file.ts:15`, `xlsx-chart.ts`) |
| PDF | typst for the intro deck (`server/src/intro-deck/typst.ts:1-5`). A headless-browser print of HTML for make_file (`server/src/tools/make-file.ts:29`) | Slides: typst, as the deck does now. Documents and dashboards: the headless-browser print, with Paged.js for documents |
| DOCX | make_file through pandoc with an optional reference doc (`server/src/tools/make-file.ts:2-3`, decision [20261118-any-file-template](../decisions/20261118-any-file-template.md)) | A DOCX writer from the document model, using `docx` (MIT). Pandoc stays the fallback |
| Brand | The company profile keeps brand colours (`shared/src/api/onboarding.ts:12,63-65`) and a brand-images folder (`onboarding.ts:134-137`). Team logo: `PUT /api/admin/team-icon` (`shared/src/api/admin.ts:808`). The deck reads `brand_color` or the profile's first colour (`server/src/intro-deck/spec2.ts:204`) | **Admin › Brand**: one brand kit per team (logo, primary and secondary colour, font, footer), first filled from the company profile |
| Sharing | `file_shares` + `file_share_grants`, with subjects user or group and Everyone as group `*` (`server/migrations/355_c_file_shares.sql:17-45`, decision [20261116-file-share-everyone](../decisions/20261116-file-share-everyone.md)). **role is CHECK `('view')` only** (`355_c_file_shares.sql:39`). `shareRight` (`server/src/files/shares.ts:571`), audit on share and unshare (`shares.ts:237`). Shared with me (decision [20261116-files-shared-with-me](../decisions/20261116-files-shared-with-me.md)). Folder shares (decision [20261116-folder-share-server](../decisions/20261116-folder-share-server.md)). Dialog `web/src/components/FileShareDialog.tsx:86`, `ShareEveryone.tsx:12` | An **edit** level on a grant. Today a file share can only be view |
| Drive grid | List/grid switch, 폴더 / 사진 / 문서 sections (decision [20261209-files-grid-view](../decisions/20261209-files-grid-view.md)). `GET /api/files/thumb` does the download's read check, makes one thumbnail per version, and refuses quarantined files and cross-site requests (`shared/src/api/files.ts:359`, `server/src/routes/files.ts:188`) | A fourth kind of grid card, **artifact**, with a first-page thumbnail made by the server from the artifact's own layout |
| File versions | `file_versions` (path, version, author_id, turn_id, kind edit/conflict_copy/restore) (`server/migrations/001_init.sql:97-102`). The AI reads versions (decision [20261117-ai-file-versions](../decisions/20261117-ai-file-versions.md)) | Each artifact version is one file version. Artifact history is visible to anyone with access through its share (§3.3) |
| Deck progress | `web/src/components/chat/DeckProgress.tsx`, `web/src/lib/deckProgress.ts`: slide-by-slide progress in chat | Reused for every template build: an outline first, then each page as it is filled |
| Where the AI saves | My files unless a place is named (decision [20261117-ai-save-my-files-default](../decisions/20261117-ai-save-my-files-default.md)) | Unchanged. Artifacts follow the same rule |

---

## 3. Data model

```
                 ┌──────────────┐        ┌───────────────┐
                 │  brand_kits  │        │   templates   │  built in (code) in phase 1,
                 │ (one a team) │        │ S1..S3 D1..D4 │  team templates (table) in phase 2
                 └──────┬───────┘        │    B1 B2      │
                        │ version used   └──────┬────────┘
                        ▼                       ▼ id@version
  Drive file  users/<me>/Artifacts/주간보고.tslides   (JSON content = the artifact)
      │                │
      │ file_versions  │ artifact_docs (one row per artifact: link id, kind, template, chat it came from)
      │ (every save)   │      │
      ▼                ▼      ▼
   v1 v2 v3 …     file_shares + file_share_grants (+ new `edit` column)
                        │
                        ▼
                  /a/<link id>   (full-screen viewer, Share, Download)
```

### 3.1 An artifact is a Drive file

- **The file is the artifact's content as JSON**: `{ format, kind, template, brandKit, content }`. It is not HTML.
  HTML, PPTX, PDF and DOCX are all made from this one file.
- **One extension per kind**, so the grid and the icons know the kind without opening the file:
  `.tslides` (slides), `.tdoc` (documents), `.tboard` (dashboards). The name is the artifact's title, e.g.
  `2026 4분기 영업 보고.tslides`. (The extension names are an open question, Q9.)
- **Where it lives** follows the existing save rule:

  | Asked from | Saved in |
  |------------|----------|
  | My own chat | `users/<me>/Artifacts/` (My files › Artifacts, a normal folder the person may move or rename) |
  | A project chat | The project's folder, `Artifacts/` inside it |
  | The person names a place ("팀 폴더 영업/에 저장해 줘") | That place, after the usual wider-audience card (decision 20261117-ai-save-my-files-default) |
  | A guest | Their own places only, as today |

- Because it is a normal file, everything Drive does already works: move, rename, trash, restore from trash, search
  by name, Recent files, Shared with me, folder rules, storage limits and backup.
- **`artifact_docs`** (new table, additive) keeps what a file cannot: `id` (the link id), file identity (`path`, `ino`,
  `dev`, like `file_shares`), `kind`, `template_id`, `template_version`, `created_by`, `source_chat_id` (nullable),
  `share_id` (the `file_shares` row), `thumb_version`. A move keeps the row (the same move hook that `file_shares`
  uses).
- **The chat keeps a card, not a copy.** The chat's message shows "📊 주간 보고 v3 · 열기" and links to `/a/<id>`. The
  chat's `artifacts` table is not used for template artifacts. So the 100 MiB per chat limit does not apply, and
  deleting a chat never deletes the Drive file.
- **Free-form artifacts** (HTML or React from chat) keep working as now. "Save to Drive" on them stays a plain
  `.html` file, with no template, no AI-edit view and no PPTX.

### 3.2 Versions map to file versions

- Every save of the artifact file is a normal file write, so each save gets a `file_versions` row: `author_id` = the
  person who asked, `turn_id` = the AI turn, and `kind` = `edit` or `restore`.
- The **change request text** ("3페이지 표를 막대 차트로") is kept in a small new table, `artifact_doc_versions`
  (`doc_id`, `file_version`, `asked_by`, `request` (≤ 500 chars), `restored_from`, `turn_id`), so the history can say
  what was asked as well as who asked.
- A restore copies an old version's content as the newest version (kind `restore`), the same rule as chat artifacts
  (`server/src/tools/artifact.ts:221`). Nothing is deleted.
- Retention: the existing file-version rules. The proposal is to keep at least the last 50 versions of an artifact
  (Q7).
- **One gap in today's rules:** "a file shared one by one shows no earlier versions" (decision
  20261117-ai-file-versions). For artifacts, anyone who may **open** the artifact sees its history, through the
  artifact's own endpoint `GET /api/artifact-docs/:id/versions`, checked by the share. Path-based file history stays
  as it is.

### 3.3 Templates

A template is code we ship, versioned, with **typed layouts and named slots**. It is the intro deck's `DECK_KINDS`
idea (`shared/src/api/intro-deck.ts:23`) made general.

```ts
// shared/src/artifacts/templates/types.ts (sketch)
type Template = {
  id: 'S1' | 'S2' | 'S3' | 'D1' | 'D2' | 'D3' | 'D4' | 'B1' | 'B2'   // phase 2: 'team:<uuid>'
  version: number                       // bumped on any layout change; old artifacts keep rendering with theirs
  kind: 'slides' | 'document' | 'dashboard'
  name: { ko: string; en: string; … }    // five app languages
  layouts: Record<string, Layout>       // e.g. cover, agenda, bullets, two-column, kpi-row, chart, table, quote, closing
  order?: { first?: string[]; last?: string[]; max: number }
}
type Layout = { slots: Record<string, Slot> }
type Slot =
  | { t: 'text'; max: number; lines?: number }      // fitted by text.ts; a line budget in Korean characters
  | { t: 'bullets'; max: number; items: [number, number] }
  | { t: 'number'; unit?: string }                  // KPIs, with a label and a delta
  | { t: 'table'; cols: [number, number]; rows: [number, number] }
  | { t: 'chart'; types: ('bar'|'line'|'donut'|'stacked')[]; series: [number, number]; points: [number, number] }
  | { t: 'image'; from: 'brand' | 'drive' }         // a Drive path the asker can read; never a web URL
  | { t: 'status'; values: ('on-track'|'at-risk'|'late'|'done')[] }
```

**Content model per kind** (what the AI writes, checked with zod):

| Kind | Content | Limits (phase 1) |
|------|---------|------------------|
| Slides | `{ slides: [{ layout, slots, notes? }] }` | 3–30 slides; 1 chart or table per slide; table ≤ 8 × 8; chart ≤ 4 series × 12 points |
| Document | `{ meta: { title, date, author, docNo? }, blocks: [heading \| para \| bullets \| table \| chart \| callout \| signature \| pagebreak] }` | ≤ 40 pages; table ≤ 12 columns × 200 rows; ≤ 20 charts |
| Dashboard | `{ filters?, tiles: [{ layout: kpi \| chart \| table \| list \| status, slots, w: 1..4 }] }` on a 12-column grid | ≤ 24 tiles; data inline (phase 1); ≤ 2,000 rows a table |

The whole file is at most 2 MiB of JSON. Pictures are referenced by Drive path, never inlined.

**Validation** runs on the server, in three layers, before anything is saved:

1. **Schema**: zod for the template and layout. Unknown slots are rejected, not dropped (the same rule as
   `server/src/intro-deck/accent.ts:8-10`).
2. **Fit**: the layout engine measures every text against its box with the existing fitter (`server/src/intro-deck/text.ts`).
   Too long → a problem "slide 4 title: 31 chars, fits 22".
3. **Truth checks** that already exist for the deck: numbers and names must appear in the material, and pictures
   must be readable by the asker (`server/src/intro-deck/spec2.ts`).

---

## 4. How the AI fills templates

### 4.1 The tool contract

One new tool, `artifact_doc` (the old `artifact` tool stays for free-form artifacts).

| Action | Input | What the server does |
|--------|-------|----------------------|
| `templates` | `kind?` | Lists the templates for the team, with their layouts and slot limits. Short, so it fits in a turn |
| `create` | `template`, `title`, `place?`, `content` | Validates, lays out, saves the Drive file (v1), makes the thumbnail, returns `{ id, link, version: 1, problems: [] }` |
| `read` | `id`, `version?` | Returns the content JSON (≤ 60k chars, like `ARTIFACT_READ_MAX_CHARS`, `server/src/tools/artifact.ts:46`) and the layout problems |
| `edit` | `id`, `base: n`, `patch` | Applies a **JSON patch on version n**: `set /slides/3/slots/title "…"`, `insert /slides/4 {…}`, `remove /slides/6`, `move`. Fails with `stale` if n is not the newest (§7.2) |
| `restore` | `id`, `version` | Only when the person asked to go back |

Big decks are built the way the intro deck is built: `create` with an **outline** first (layouts and titles), then
the slides in batches of 3–5. `DeckProgress` shows each one as it lands (`web/src/components/chat/DeckProgress.tsx`).

### 4.2 Validation and repair loop

```
AI: create/edit ──▶ schema check ──fail──▶ problems back to the AI (exact path + reason)
                         │ ok                       │
                         ▼                          │  at most 2 repair rounds per call,
                    layout + fit ──overflow──▶ ─────┘  then the server applies safe fixes:
                         │ ok                          shrink the font one step (within the template's floor),
                         ▼                             split a bullet list onto a new slide of the same layout,
                    save version n+1                   or cut the table into "계속" pages. Otherwise it fails
                         ▼                             with the problems and nothing is saved.
                    thumbnail + card
```

The repair rounds count toward the turn's normal limits. A failed edit leaves the artifact as it was.

### 4.3 Keeping layouts intact on edit

- A patch can change **slot values**, add or remove whole pages/blocks/tiles, and change a page's layout to another
  layout of **the same template**. It cannot write coordinates, styles, colours or HTML, because no slot takes them.
- The template id and version stay fixed for the artifact's life. "Change it to the KPI template" means a **new
  artifact** made from this one's content ("다른 템플릿으로 다시 만들기"), and the old one stays.
- The brand kit is applied when the artifact is drawn, not copied into the content. The file keeps `brandKit:
  { id, version }`. A brand change shows on old artifacts only after an editor presses "새 브랜드 적용" (apply the new
  brand), which saves a new version. So nobody's sent deck changes colour under them.

### 4.4 When free-form is allowed

- Something no template fits (a diagram, an interactive calculator, a poster): the AI keeps using the free-form
  `artifact` tool in the chat panel, as today.
- The template picker (§10.5) ends with "템플릿 없이 (free-form)". Until PR 13 it makes a chat artifact; from PR 13 a
  free-form artifact is a Drive artifact too.
- **One system for both (PR 13, owner decision 2026-12-09):** a free-form artifact is saved as a Drive file of its own
  kind (for example `.tpage`: its source and type, sandbox rules unchanged), gets a `/a/<id>` link, the same share
  dialog (view / edit), version history and AI edits by editors. The differences: the brand kit is applied as base
  colours and font only (no guaranteed layout), downloads are HTML and PDF (no editable PPTX or DOCX), and the
  viewer runs it in the existing script sandbox (`/sandbox/frame`), never as static pages.
- The AI picks: a request that fits a template uses one (or asks which); one that needs interaction or a unique
  layout is free-form; the person's explicit words win ("템플릿 없이", "보고서 템플릿으로").
- A dashboard tile may hold one free-form **chart spec** (a small Recharts JSON subset). Never code.
- Phase 1 never makes a free-form PPTX.

---

## 5. Brand kit

**Where:** Admin › Brand (owner and admins). One kit per team in phase 1.

| Field | Values | Default with no brand set |
|-------|--------|---------------------------|
| Logo | PNG or SVG ≤ 1 MB. An SVG goes through the accent sanitizer allowlist (`server/src/intro-deck/accent.ts`) or is rasterised | The team icon (`PUT /api/admin/team-icon`), else no logo |
| Primary colour | `#rrggbb` | The company profile's first colour (`onboarding.ts:63-65`), else Trina's neutral ink |
| Secondary colour | `#rrggbb`, optional | Derived from the primary by `theme.ts`'s rules |
| Font | Pretendard (sans, default) · Noto Serif KR (formal) · 맑은 고딕 / Malgun Gothic (system only, no embed) | Pretendard |
| Footer | text ≤ 80 chars, plus page numbers on or off, plus a confidentiality mark on or off ("대외비") | Team name and page numbers |
| Theme preference | paper · ink · brand, or "auto" (the deck's three themes, `shared/src/api/intro-deck.ts:8-10`) | auto |

**How it becomes output**

```
brand_kits row ──▶ tokens (one function, server)
                    │  --brand, --brand-2, --ink, --paper, --line, --font, contrast-checked to 4.5:1
                    │  (theme.ts: contrast(), towardContrast(), usableBrand())
      ┌─────────────┼────────────────────┬──────────────────────┐
      ▼             ▼                    ▼                      ▼
  HTML preview   PPTX master          PDF (typst / print)    DOCX styles
  CSS variables  one master + layouts  same tokens            heading/body styles,
  in the frame   logo, footer, theme   same fonts             header logo, footer
                 colours, fonts
```

- Colours that fail contrast are moved toward contrast, never used as they are. This is today's deck rule.
- `brand_kits` (new table): `id`, `name`, `logo_path`, `primary`, `secondary`, `font`, `footer`, `footer_flags`,
  `theme`, `version`, `updated_by`, `updated_at`. Every save bumps `version`. The audit records `brand.update`.
- The first time Admin › Brand opens, it is filled from the company profile and the team icon. The admin presses Save.
- A per-project brand (a client's colours for an agency) is phase 2 (Q6).

---

## 6. Sharing and permissions

### 6.1 Reuse the existing model

An artifact's sharing **is** its file's sharing: a `file_shares` row plus grants, Everyone as group `*`, the same
`shareRight`, the same notices and Shared with me. On top of the folder rules:

| Who | View | Edit (ask the AI to change) |
|-----|------|-----------------------------|
| The creator | ✔ | ✔ |
| Folder rules (a project member, someone with write on the team folder) | ✔ if the folder lets them read | ✔ if the folder lets them write |
| A grant `view` | ✔ | — |
| A grant `edit` (new) | ✔ | ✔ |
| Team owner and admins | as for any team file. Never other people's personal folders (unchanged) | same |
| Guests | only inside their own places and rooms, as today. Never by grant | only in their own places |

**The new `edit` level.** `file_share_grants.role` is `CHECK (role IN ('view'))`, and migrations are additive, so we
add a column instead of changing the CHECK: `ALTER TABLE file_share_grants ADD COLUMN edit INTEGER NOT NULL DEFAULT 0`.
An older build ignores the column and reads every grant as view, so it can only narrow access. `edit = 1` is allowed
**only on artifact files** (`artifact_docs.share_id`). Plain files stay view-only, so the decision "a member shares
their own files: view only" does not change for them.

**Default scope** when the AI creates an artifact: **only me**, or the project's members when it is saved in a
project. This follows the existing save rule. (Q1)

### 6.2 Links

- Every artifact has `/a/<id>`. The link page checks the share on every open, like `/f/<id>` does now. Someone without
  access sees "요청하기 (Ask <owner> for access)", the existing access-request flow.
- **No public or anonymous links.** No existing rule allows one: a team file link opens only for signed-in team
  members with access. Guest links exist only for rooms and projects (decision
  [20261202-files-sharing-p1](../decisions/20261202-files-sharing-p1.md)). Sharing outside the team is Q2. If Dion
  wants it, it would be a separate, expiring, view-only, PDF-only link with its own audit, and not in phase 1.
- The link id is a random id like `file_shares.id`. It is not a secret token: the check is who you are, not knowing
  the URL.

### 6.3 Confidential chats and files

- An artifact made in a **confidential chat** is saved with `confidential = 1` on `artifact_docs`. It cannot be shared
  beyond the chat's own audience without the same confirmation the chat's files need. In the browser it renders
  **without scripts** (`frameRunsScripts`, `web/src/lib/artifacts.ts:212`). This is fine, because template output is
  static HTML (§9), and dashboards draw their charts as static SVG there.
- A Drive file in a folder the viewer can't read never shows up through an artifact, not even as a thumbnail.

### 6.4 What an editor's AI request may read

This is the main new risk. Bob has edit on Ann's deck, and Ann made it in her chat with her files.

- An edit request runs as **Bob's turn, with Bob's permissions**. It may read the artifact's content (which Bob can
  see anyway) and what Bob can read. It **never** reads Ann's source chat, Ann's memories, or files only Ann can read.
- `source_chat_id` is shown to and usable by the creator only. For anyone else, the artifact has no chat behind it.
- The edit runs in a small **artifact edit session**, not inside Ann's chat. Bob's request and the AI's short reply
  are kept with the version (`artifact_doc_versions.request`), and Bob can continue it in a new chat of his own
  ("채팅에서 계속").
- Pictures already in the artifact are drawn for anyone with view, through the artifact. The artifact's share is what
  allows it, and it covers only the bytes that the artifact shows, not the picture's file or folder. This is the same
  as a shared folder's files (decision 20261116-folder-share-server).
- A new picture or number that the editor adds must come from what **the editor** can read (the truth checks in §3.3
  run with the editor's scope).

### 6.5 Audit

New audit actions: `artifact.create`, `artifact.edit` (with the version), `artifact.restore`, `artifact.export`
(format), and `brand.update`. `file.share` and `file.unshare` gain `edit: true|false`. The chat card and the history
are the human-readable side. The audit log is the admin side.

---

## 7. Editing through the AI

### 7.1 Who can request

Anyone with **edit** (§6.1). A viewer sees the history but not the request box. A guest only in their own places.
Phase 1 has no "suggest a change" for viewers. Comments are phase 2.

### 7.2 Concurrent requests: one at a time per artifact

- **A lock per artifact while an edit runs**, held by the server for the turn (at most 3 minutes, then released).
- A second editor who sends meanwhile is **queued** (at most 3 waiting). They see "지민 님의 요청을 처리하는 중이에요.
  다음 차례로 넣었어요 (queued)". Queued requests run in order, each on the newest version. Each request is applied as
  the AI's patch on top of the newest version, not merged with stale text, so nothing is silently lost.
- The `edit` action takes `base: n`. If the AI's patch was made on an older version (the person had an old version
  open), the server returns `stale`, and the AI re-reads and re-applies once.
- Restore by a person goes through the same lock.

### 7.3 Version attribution and restore

- Each version: "v4 · 김지민 요청 · '표를 차트로' · 12월 9일 14:02". A restore shows "v5 · 박서준 · v2로 되돌림".
- Restore is one press with Undo (the toast pattern in `ArtifactPanel.tsx:128-140`).
- The `artifact.updated` realtime event (`server/src/tools/artifact.ts:174`) gets a Drive twin,
  `artifactDoc.updated`, sent to everyone who has the artifact open. Their view jumps to the newest version unless
  they are looking at an old one.

### 7.4 Rate and usage limits

| Limit | Proposal |
|-------|----------|
| Edit requests | 10 per person per artifact per 10 minutes, 120 per person per day (Q5) |
| Restores | 30 per minute per person (same as `ARTIFACT_RESTORES_PER_MINUTE`, `server/src/tools/artifact.ts:74`) |
| Exports | 20 per person per 10 minutes. Built files are cached per version, so a second download is free |
| Cost | An edit is a normal AI turn billed to the **requester** (their usage and the team's provider), not to the creator |

---

## 8. Export pipeline

All exports run on the **server** from the content JSON and the brand kit, never from the browser's HTML. This is the
same rule as the intro deck (`server/src/intro-deck/files.ts:1-7`). One build per version and format is cached under
`<data>/artifact-exports/` and dropped with the version.

| Format | Kinds | Engine | Fonts | Fidelity to expect |
|--------|-------|--------|-------|--------------------|
| **PPTX** (editable) | slides; a dashboard as one tile per slide (phase 1b) | **Our own writer** (`server/src/intro-deck/pptx.ts`), extended with native tables and native charts (chart XML, as in make_file's `xlsx-chart.ts`) | Pretendard embedded (`EMBED_FONTS`, `pptx.ts:25`). East-Asian fallback `Malgun Gothic` set on every run | Close, not pixel-identical. Text boxes and tables are editable, and charts are real PowerPoint charts with data. Gradients and decorative grounds become pictures (as in the deck now) |
| **PDF** | slides | typst (`server/src/intro-deck/typst.ts`) | Bundled Pretendard / Noto | Same as the preview |
| **PDF** | documents, dashboards | The server's headless-browser print (`server/src/tools/make-file.ts:29`) + Paged.js for page boxes, running headers and footers, and page numbers | Pretendard, Noto Serif KR | Same as the preview |
| **DOCX** | documents | `docx` (dolanmiu, MIT): real Word headings, tables, header logo and footer from the brand kit. Pandoc + reference doc as the fallback | Named fonts with Malgun Gothic fallback. Not embedded | Structure-true (styles, tables, page breaks). Layout close |
| PNG | first page / each tile | the thumbnail renderer | — | for sharing in Slack and mail |

**Why our PPTX writer and not PptxGenJS (a change from the research):** the research suggested PptxGenJS, but this
repo already chose against it for Korean. It writes the Chinese charset on Hangul runs, has no line-break control and
no font embedding (`pptx.ts:1-2`), and it has had no commit since 2025-06. Our writer already gets Hangul right
(`eaLnBrk="0"`, exact line spacing, our own line breaks). What it lacks is native tables and charts, which is a
bounded piece of OOXML work. We study PptxGenJS's and PPTist's (AGPL-3.0, our licence) chart and table XML, but we do
not depend on them.

**Charts in the preview:** Recharts (MIT), already vendored in the frame (`web/src/lib/artifacts.ts:25`), with
shadcn/ui chart patterns for the look. ECharts only if a needed chart type is missing. Static (no-script) views get
the server's SVG of the same chart.

**Two renderers, one model.** Each template has an HTML renderer and a PPTX writer kept in sync through the shared
display list. A **visual diff test** renders every layout with fixture content in both and compares them: the
PPTX's slide picture comes from a LibreOffice render in the test job only (the product has no LibreOffice), and a slot box may not move by more than
2 % of its size.

**Korean line breaks:** `word-break: keep-all` in HTML, and our own line breaks plus `eaLnBrk="0"` in PPTX. These
still need a test pass in real Korean PowerPoint on Windows and a Mac, and Hancom Office if customers use it.

**Bundle size:** exporters run on the server, so the web bundle grows only by the viewer. Fonts are subset for the
web (Pretendard dynamic subset), and only PPTX embeds the full font.

---

## 9. Security

| Area | Rule |
|------|------|
| Sandbox | Unchanged: opaque-origin iframe, `allow-scripts` only, `/sandbox/frame`, CSP `connect-src 'none'`, vendor modules only (`web/src/lib/artifacts.ts`) |
| No script injection from content | The AI writes **data**, never markup. Every string is escaped by the renderer (`esc` in `server/src/intro-deck/html.ts:18`) and placed as text. Colours pass the `#rrggbb` check (`html.ts` `css()`). Typst gets string literals in code mode (`typst.ts` `lit`). DOCX and PPTX get XML-escaped runs. A logo SVG goes through the allowlist rebuild (`accent.ts`). Links in content: `https:` and `mailto:` only, shown as text in PPTX notes |
| Prompt injection | Content read back to the AI (`read`, history) is wrapped as data (`neutralizeTags`, `server/src/tools/artifact.ts:51`). An edit request is the editor's message, with the editor's tools and scope (§6.4) |
| Links | Random ids, checked on every open. No bearer tokens in URLs. Fetch Metadata cross-site refusal like `/api/files/thumb` |
| Thumbnails | Made by the server from the artifact's own layout (never by loading the frame). Served through the same read check as `/api/files/thumb` (#1292), one per version, never to someone who cannot open the artifact |
| Quarantine | The artifact file is JSON we wrote, so it is never on the download-only list. An **export** of it goes through the same safety check as other files that leave the server. Pictures that the artifact uses and that are on the quarantine list are left out of exports and drawn as an empty frame in the preview, with a note to the editor |
| Pictures | Drive paths only, read with the viewer's or editor's rights. Never fetched from the web at render time |
| Limits | 2 MiB of content, page/tile caps (§3.3), export timeouts, and the converter isolation that make_file uses (`tools/isolate.ts`) |

---

## 10. UX flows

Korean first, English in brackets where it helps. All screens work at phone width. On a phone the full-screen view
pages through slides with a swipe, as the deck does now (`html.ts:5-10`).

### 10.1 Chat creates an artifact (auto-saved to Drive)

```
┌─ 채팅 ───────────────────────────────────────────────────────────────┐
│ 나: 이번 주 영업 현황으로 주간 보고 슬라이드 만들어 줘. 첨부한 엑셀 써서. │
│                                                                      │
│ Trina: 주간 보고(S3) 템플릿으로 만들게요.                            │
│ ┌──────────────────────────────────────────────────────────────┐    │
│ │ 📊 주간 영업 보고 · 12월 2주차          만드는 중 4 / 7 장     │    │
│ │ ✔ 표지  ✔ 요약  ✔ KPI  ● 지역별 매출 차트  ○ 이슈  ○ 다음 주  │    │
│ └──────────────────────────────────────────────────────────────┘    │
│                          … (DeckProgress, then)                      │
│ ┌──────────────────────────────────────────────────────────────┐    │
│ │ [첫 장 썸네일]  주간 영업 보고 · 12월 2주차   v1              │    │
│ │                 내 파일 › Artifacts에 저장됨 · 나만 볼 수 있음 │    │
│ │                 [열기]  [공유]  [받기 ▾]                        │    │
│ └──────────────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────────────┘
```

### 10.2 Template picker in chat ("which template?")

Shown when the request matches more than one template, or when the person typed "/템플릿". Skipped when one template
is clearly right.

```
┌─ 어떤 템플릿으로 만들까요? (Which template?) ──────────────────────────┐
│  슬라이드                                                              │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐                                │
│  │ [미리보기]│ │ [미리보기]│ │ [미리보기]│                                │
│  │ 보고·발표 │ │ KPI·데이터│ │ 주간 보고 │                                │
│  └──────────┘ └──────────┘ └──────────┘                                │
│  문서     ( 보고서 ) ( 제안서 ) ( 회의록 ) ( 업무 매뉴얼 )               │
│  대시보드 ( KPI 한눈에 ) ( 프로젝트 현황 )                              │
│                                                                        │
│  우리 브랜드 적용: ● 포텐랩 (Admin › 브랜드)          [템플릿 없이 →]    │
└────────────────────────────────────────────────────────────────────────┘
```

### 10.3 Drive shows artifacts in the grid

The grid from #1292 gets a fourth section, **아티팩트**, above 문서. Its cards are tall like picture cards, with the
16:9 first page (or the A4 top half for documents).

```
┌─ 드라이브 › 내 파일 ─────────────────────── [🔍 검색]  [☰ 목록 | ▦ 격자] ┐
│ 폴더                                                                     │
│ (📁 Artifacts) (📁 영업) (📁 인사)                                        │
│ 아티팩트                                                                  │
│ ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────┐             │
│ │ ▓▓ 16:9 ▓▓ │ │ ▓▓ 16:9 ▓▓ │ │ ░ A4 page ░│ │ ▦ ▦ tiles  │             │
│ │ 주간 영업   │ │ 4분기 보고  │ │ 회의록      │ │ 프로젝트    │             │
│ │ 보고  v3   │ │ 👥 팀 전체  │ │ 12/08 v1   │ │ 현황 ✏ 3명 │             │
│ │ 슬라이드 ·2분│ │ 슬라이드    │ │ 문서        │ │ 대시보드    │             │
│ └────────────┘ └────────────┘ └────────────┘ └────────────┘             │
│ 사진 …                                                                    │
│ 문서 …                                                                    │
└──────────────────────────────────────────────────────────────────────────┘
```

A card opens `/a/<id>` full screen. ⋯ has the usual file menu plus 공유, 받기, 템플릿으로 저장 (phase 2).

### 10.4 Share dialog: view or edit per person or group, plus a link

The existing FileShareDialog with one new control per row. A plain file does not get the 편집 option.

```
┌─ "4분기 영업 보고" 공유 ─────────────────────────────────────── ✕ ┐
│ [ 사람, 그룹 또는 "팀 전체" 검색…                         ]        │
│                                                                    │
│  김지민 (나)                                       소유자          │
│  박서준                                    [ 편집 가능 ▾ ]   ✕     │
│  영업팀 (그룹 · 8명)                       [ 보기 가능 ▾ ]   ✕     │
│  팀 전체 (Everyone on the team)            [ 보기 가능 ▾ ]   ✕     │
│                     ┌────────────────────────────┐                │
│                     │ 보기 가능 (can view)        │                │
│                     │ 편집 가능 (can ask AI to edit)│               │
│                     └────────────────────────────┘                │
│  편집 가능한 사람은 AI에게 수정을 요청하고 이전 버전으로 되돌릴 수     │
│  있어요. 원래 채팅과 내 파일은 보이지 않아요.                         │
│                                                                    │
│  🔗 링크: 접근 권한이 있는 팀원만 열 수 있어요                        │
│  [링크 복사 (Copy link)]                          [취소]  [공유]   │
└────────────────────────────────────────────────────────────────────┘
```

### 10.5 Full-screen artifact view

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ ← 드라이브   4분기 영업 보고   ‹ v3 / 5 ›  김지민 요청 · 2시간 전   [공유] [받기 ▾] │
├──────────────────────────────────────────────────────┬────────────────────────┤
│                                                      │ 수정 요청               │
│                                                      │ (Minta perubahan /     │
│           ┌──────────────────────────────┐           │  request a change)     │
│           │                              │           │ ┌────────────────────┐ │
│           │      slide 3 / 12 (16:9)     │           │ │ 3페이지 표를 막대   │ │
│           │                              │           │ │ 차트로 바꿔 줘      │ │
│           └──────────────────────────────┘           │ └───────────[보내기]─┘ │
│   ▭ ▭ ▣ ▭ ▭ ▭ ▭ ▭ ▭ ▭ ▭ ▭   (slide strip)            │  ↑ editors only        │
│                                                      │ 기록 (History)          │
│                                                      │ ● v5 박서준 "표를 차트로"│
│                                                      │   방금 · 지금 보는 중 아님│
│                                                      │ ○ v4 김지민 "숫자 고침" │
│                                                      │ ○ v3 김지민 (보는 중)   │
│                                                      │   [이 버전으로 되돌리기] │
│                                                      │ ○ v2 · v1 …            │
└──────────────────────────────────────────────────────┴────────────────────────┘
 받기 ▾ : PowerPoint (.pptx, 편집 가능) · PDF · Word (.docx, 문서만) · PNG
 A viewer sees the same page without the 수정 요청 box. History stays visible.
 On a phone the side column becomes a bottom sheet: [수정 요청] [기록].
```

While an edit runs, the request box shows "만드는 중… (v6)" and the queue line from §7.2. The new version appears
when it is saved.

### 10.6 Admin › Brand

```
┌─ 관리자 › 브랜드 (Brand) ─────────────────────────────────────────────────┐
│ 모든 슬라이드, 문서, 대시보드와 내보낸 파일에 적용돼요.                      │
│                                                                           │
│ 로고        [ 🖼 logo.png ]  [바꾸기] [지우기]     ┌── 미리보기 ──────────┐ │
│ 주 색       [■ #1F6FEB ]  대비 4.5:1 ✔            │ ▓ 표지 슬라이드      │ │
│ 보조 색     [■ #F2B705 ]  (선택)                   │ ▓ KPI 한 장          │ │
│ 글꼴        (●) Pretendard  ( ) Noto Serif KR     │ ░ 문서 첫 장         │ │
│             ( ) 맑은 고딕 (임베드 안 됨)            │                     │ │
│ 바닥글      [ 포텐랩 · 대외비          ]           └─────────────────────┘ │
│             [✔] 쪽 번호  [ ] "대외비" 표시                                 │
│ 테마        (●) 자동 ( ) paper ( ) ink ( ) brand                          │
│                                                                           │
│ 회사 프로필에서 가져왔어요. 확인하고 저장하세요.        [취소]  [저장]       │
└───────────────────────────────────────────────────────────────────────────┘
```

---

## 11. Phases

Sizes are rough: S ≈ 1–2 days, M ≈ 3–5 days, L ≈ 1–2 weeks, for one agent with review. Each PR has its own plan
file and goes through review, and UI PRs get the owner's look before the queue.

### Phase 1: artifacts as Drive files (about 6–8 weeks)

First cut of templates: **S1 보고·발표, S3 주간 보고, D1 보고서, B1 KPI 대시보드** (one per kind plus the most
common deck). Then S2, D2, D3, D4 and B2 follow inside phase 1 once the pipeline is proven (Q3).

| # | PR | Size | Notes |
|---|----|------|-------|
| 1 | Brand kit: table, `GET/PUT /api/admin/brand`, tokens function, Admin › Brand page, filled from the company profile | M | UI: owner review |
| 2 | Template engine: generalise `intro-deck` layout and display list into `server/src/artifacts/engine/`. Intro deck moves onto it with no visible change | L | Refactor first, a pure no-op for the deck. Golden tests on the deck |
| 3 | Content model + validation + `artifact_doc` tool (create/read/edit/restore) + `artifact_docs` / `artifact_doc_versions` tables + Drive file write | L | Migration numbers checked on dev |
| 4 | Templates S1 and S3 (HTML + PPTX), with tables and charts in our PPTX writer | L | Visual diff tests |
| 5 | Full-screen viewer `/a/<id>`, history, restore, chat card, DeckProgress reuse | M | UI: owner review |
| 6 | Drive grid: artifact section and server thumbnails through the thumb route's checks | M | Builds on #1292 |
| 7 | Share: `edit` column, dialog control, link page `/a/<id>`, audit | M | Security review |
| 8 | Edit through the AI: edit session, lock and queue, limits, the scope rule in §6.4 | M | Security review |
| 9 | Exports: PPTX, PDF (typst / print + Paged.js), DOCX (`docx`), cache | M | Real PowerPoint and Word check on Windows and a Mac |
| 10 | D1 보고서 and B1 KPI dashboard | L | |
| 11 | Template picker in chat | S | UI: owner review |
| 12 | The rest: S2, D2, D3, D4, B2 | L | Can run in parallel |
| 13 | Free-form artifacts as Drive artifacts: own file kind, `/a/<id>`, share, versions, AI edits, HTML/PDF download; the old chat-panel artifacts migrate on open | M | After PR 7. Security review (script sandbox in the viewer) |

**Test plan:** unit tests per validator and layout (fixtures in Korean and English, overflow cases). The visual diff
of HTML vs PPTX vs PDF per layout. Permission tests: viewer vs editor vs guest vs admin, Everyone, a move to a
narrower folder, and the §6.4 leak test (an editor's turn cannot read the creator's chat or files). Lock and queue
tests. Export golden files (stable hashes like the deck's). Web e2e: create in chat → grid → share edit → second user
edits → restore → download. Manual: PPTX in Korean PowerPoint (Windows and Mac) and Keynote; DOCX in Word and Hancom.

### Phase 2: team templates, comments, direct text editing (about 4–6 weeks)

| PR | Size |
|----|------|
| "템플릿으로 저장" (Save as template): an artifact becomes a team template (layouts locked, sample content), managed in Admin › Brand › Templates | L |
| Comments on a page or block, mentions, resolved state. A viewer can suggest and an editor can ask the AI to apply it | L |
| Direct text editing for **documents** (slot text only, the same validation, each save a version) | L |
| Per-project brand kit | M |
| Dashboard data from a Drive sheet (read with the viewer's rights, refresh on open) | M |

**Tests:** template round-trip (save as template → create → same layout), comment permissions, a direct edit and an AI
edit racing under the lock.

### Phase 3: live co-editing and more templates (size open)

Live co-editing (CRDT on the content JSON; presence), direct editing for slides, more templates (org chart, timeline,
budget, OKR, one-pager), and maybe a gallery of team templates. **Tests:** CRDT convergence fuzz, and offline then
online again.

---

## 12. Open questions for Dion

| # | Question | Proposal |
|---|----------|----------|
| Q1 | Default share scope of a new artifact | Only me (project members when made in a project), like other AI saves |
| Q2 | Can a link be opened by anyone outside the team? | No in phase 1. Later maybe an expiring, view-only, PDF-only external link, admin-switchable |
| Q3 | Which templates come first? | S1 보고·발표, S3 주간 보고, D1 보고서, B1 KPI. Then S2, D2, D3, D4, B2 |
| Q4 | Can a member give **edit** on their own artifact, or only owners and admins? | Members can, on artifacts they own, while "Members can share files they own" is on |
| Q5 | Pricing and limits: are artifacts in every plan? Edit and export limits? | Every plan; limits in §7.4. Exports free (cached) |
| Q6 | One brand kit per team, or per project too? | One per team in phase 1; per project in phase 2 |
| Q7 | How many versions to keep | At least the last 50 per artifact, plus every restore point |
| Q8 | PPTX fonts: embed Pretendard (bigger file, exact look) or rely on Malgun Gothic (smaller, looks different)? | Embed, as the intro deck does today (`EMBED_FONTS`) |
| Q9 | File extensions `.tslides` / `.tdoc` / `.tboard`, or one `.trina`? | Three, so the kind shows without reading the file |
| Q10 | Should the intro deck and the promo video become templates in the new gallery? | The deck yes, after PR 2. The promo video stays its own thing |
| Q11 | Hancom Office: do we need HWPX export for documents (public sector customers)? | Not in phase 1. Ask sales |
| Q12 | Should a viewer be able to "make my own copy and edit it"? | Yes, as "사본 만들기", in phase 1 if cheap (a new artifact in their My files) |

---

## Appendix: engines and licences

| Need | Choice | Licence | Note |
|------|--------|---------|------|
| Render | Our HTML/CSS in the existing frame, a Marp-style token theme per brand, fixed 16:9 frames | ours (AGPL-3.0) | |
| Charts (web) | Recharts + shadcn/ui chart patterns | MIT | Already vendored. ECharts (Apache-2.0) only if needed |
| PPTX | Our writer (`intro-deck/pptx.ts`) | ours | PptxGenJS (MIT) and PPTist (AGPL-3.0) as references only |
| DOCX | `docx` (dolanmiu) | MIT | docxtemplater's useful modules are paid. Not used |
| PDF | typst (slides), headless print + Paged.js (documents, dashboards) | Apache-2.0 / MIT | Already on the server |
| Fonts | Pretendard (default), Noto Serif KR (formal) | OFL-1.1 (Pretendard has a Reserved Font Name: never ship a modified font under its name) | Add to `scripts/system/packages.json` if not there already |
| Templates | Our own 9 originals | ours | Never import "free with credits" decks |

Every new dependency goes into NOTICE and the third-party notices in the PR that adds it.
