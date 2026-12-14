# A report, document, deck or dashboard asked for without a file type is an artifact

- Date (UTC): 2026-12-14 10:17
- Branch: `fix/artifact-doc-routing`
- Status: done
- Where: trina-ax `server/src/chat/prompt.ts`, `tests/unit/`, `tests/ai-scenarios/cases.yaml`. Why: the chat system
  prompt decides which tool the AI reaches for (see docs/REPOSITORY-RULES.md).
- Version impact: patch, a prompt fix (the AI picks the tool the design already meant; no API or data change).

## Goal

On QA (2026-12-14) "buatkan laporan mingguan singkat untuk tim marketing" made a plain Word file with `make_file`
although `artifact_doc` was offered. The prompt only steers free-form pages to `artifact_doc`; nothing says that a
report, document, slide deck or dashboard asked for without a file type is a template artifact
(docs/design/artifacts.md §1, §4.4). After this, where `artifact_doc` is offered, such an ask is made with
`artifact_doc` and the best-fitting template (team templates included), saved in Drive and opened in the viewer.

## Scope

In:
- A rule `ARTIFACT_DOC_ROUTING_RULE` next to `FREEFORM_DRIVE_RULE`, only where `artifact_doc` is offered: a new deck,
  document (report, proposal, brief, notes) or dashboard with no file type or app named → `artifact_doc` with the
  best-fitting template; a named type or app (Word, .docx, PowerPoint, .pptx, Excel, .xlsx, PDF, CSV, a file to
  download) → `make_file`; a table of data to work in stays an xlsx unless a dashboard is asked for; an existing
  .docx/.pptx is changed as today. Where `intro_deck` is offered, a company introduction deck stays with it (CHT-06).
- Unit test: present with `artifact_doc`, absent without; size bound.
- AI scenarios CHT-29..31: Indonesian report → artifact_doc; "file Word" → make_file docx; Korean slides → artifact_doc.

Out: `make_file`'s description (built without knowing the offered tools, so it is left unchanged); where
`artifact_doc` is not offered (tools on demand, demo, guests, shared chats) nothing changes.

## Steps

1. Plan (this commit).
2. Rule in prompt.ts, unit test, scenarios, decision, changes note.
3. typecheck, check:prepush, unit tests; PR into dev.

## Decisions

[20261214-artifact-doc-routing](../../decisions/20261214-artifact-doc-routing.md).

## Risks

Prompt length (one short line, only where artifact_doc is offered). A deck asked for without a type no longer becomes
a .pptx where artifact_doc is offered; it can still be downloaded as PPTX from the viewer, and naming PowerPoint keeps
make_file.

## Tests

`bun run typecheck`, `bun run check:prepush`, prompt / ai-scenarios / i18n unit tests.

## Result

`ARTIFACT_DOC_ROUTING_RULE` in `server/src/chat/prompt.ts`, after `FREEFORM_DRIVE_RULE`, only where `artifact_doc` is
offered (plus one sentence keeping a company introduction deck on `intro_deck` where that is offered). Unit test
`tests/unit/prompt-artifact-doc-routing.test.ts`; the engine prompt pins re-recorded (one added line each). AI scenarios
CHT-29..31; the scenario runner now accepts `lang: id` (with an Indonesian go-ahead reply) for the Indonesian cases.
`make_file`'s description unchanged, as planned. PR: see the branch's pull request into `dev`.
