# Artifacts are template-filled slides, documents and dashboards saved as Drive files, shared with view or edit, and changed through the AI

- Date: 2026-12-09
- Status: accepted (phase 1 shipped 2026-12-09/10: #1305, #1307, #1310, #1312, #1314, #1315, #1317, #1318, #1323, #1324, #1325, #1327, #1328)
- Supersedes: none
- Branch: docs/artifacts-design (the owner, 2026-12-09; design: [docs/design/artifacts.md](../design/artifacts.md))

- **Ask:** after Local Claude Code was dropped, the owner wants the product to focus on artifacts like Claude's:
  slides, documents and dashboards for Korean office work, with the team's brand, saved in Drive, shared, edited by
  asking the AI, and exported to PPTX, PDF and DOCX.
- **Direction (proposed, not built):**
  1. The AI fills **templates** with structured data (titles, bullets, numbers, tables, chart data), never free-form
     HTML. The server validates and lays out the content. The intro deck's engine (`server/src/intro-deck/`) is
     generalised for this. The free-form `artifact` tool stays for everything else.
  2. One **brand kit** per team (logo, colours, font, footer) in Admin › Brand. It is filled from the company profile,
     and every artifact and export uses it.
  3. An artifact is a **Drive file** (its content as JSON) with its own link `/a/<id>`. It is saved where AI output is
     saved today (My files, or the project). Each version is a file version, and the history records who asked for
     what and allows restore.
  4. Sharing reuses file shares. A new **edit** level (an added column on `file_share_grants`) is allowed only on
     artifact files. No public links.
  5. An editor's change request runs as the **editor's** turn with the editor's permissions. It never reads the
     creator's chat or files. One edit runs at a time per artifact, and the others queue.
  6. Exports are built on the server from the content: PPTX by our own writer (extended with native tables and charts;
     not PptxGenJS, see the design doc §8), PDF by typst or the headless print, DOCX by `docx` (MIT).
  7. Phases: 1 brand kit, templates, Drive files, share, AI edit, export. 2 team templates, comments, direct text
     editing for documents. 3 live co-editing.
- **Why:** this reuses what we have (the sandbox, the intro deck pipeline, file shares, the Drive grid and file
  versions) instead of starting a second system. Templates are what make the output office-grade and on-brand.
- **Open:** the owner's answers to the questions in the design doc §12 (default share scope, outside links, first
  templates, who may give edit, limits and pricing).
- **Version impact:** none (docs only).
