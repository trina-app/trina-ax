# A deck, document or dashboard asked for without a file type is a template artifact; a named file type stays make_file

- Date: 2026-12-14
- Status: accepted
- Supersedes: none
- Branch: fix/artifact-doc-routing (design `docs/design/artifacts.md` §1, §4.4)
- Plan: [20261214-1017-artifact-doc-routing](../AGENTS/plan/20261214-1017-artifact-doc-routing.md)

- **Ask:** QA 2026-12-14: "buatkan laporan mingguan singkat untuk tim marketing" became a plain Word file
  (`Laporan mingguan marketing 2026-12-14.docx`) from `make_file` although `artifact_doc` was offered. The prompt only
  steered free-form pages to `artifact_doc` (`FREEFORM_DRIVE_RULE`); nothing said that a report asked for without a
  file type is a template artifact.
- **Rule:**
  - Where `artifact_doc` is offered, the chat prompt has `ARTIFACT_DOC_ROUTING_RULE` (`server/src/chat/prompt.ts`): a
    new slide deck, document (report, proposal, brief, notes) or dashboard asked for **without naming a file type or
    an app** is made with `artifact_doc` and the template that fits best (team templates count like the built-in
    ones). It is saved in Drive and opens in the artifact viewer, which downloads it where its kind has a download.
  - A named file type or app (Word, .docx, PowerPoint, .pptx, Excel, .xlsx, PDF, CSV, Hangul, a file to download)
    keeps `make_file`. A table of data to work in is an .xlsx file unless a dashboard is asked for. An existing
    .docx, .pptx or .xlsx file is changed as a file; an existing artifact is changed with `artifact_doc` as before.
  - Where `intro_deck` is offered too, a company introduction deck keeps `intro_deck` (one added sentence).
  - Where `artifact_doc` is not offered (tools on demand, demo, guests, shared chats, servers without templates)
    nothing changes: the rule is not in the prompt.
  - The rule is English and language-neutral: the person may write in any language; "a file type or an app" is what
    they name, not a word list in one language.
- **Not changed:** `make_file`'s tool description. It is built without knowing which other tools the turn has
  (`server/src/tools/index.ts makeFileDescription`), so a line about `artifact_doc` there would also show where it is
  not offered.
- **Tests:** `tests/unit/prompt-artifact-doc-routing.test.ts`; AI scenarios CHT-29 (Indonesian report → artifact_doc),
  CHT-30 (named Word file → make_file .docx), CHT-31 (Korean slides → artifact_doc). The scenario runner now takes
  `lang: id`.
