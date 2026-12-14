# The template picker is the AI's ask_user card with template cards, not a new kind of ask

- Date: 2026-12-09
- Status: accepted
- Supersedes: none
- Branch: feat/artifacts-template-picker (artifacts PR 11; docs/design/artifacts.md §4.4, §10.2, §11)

- **Ask:** when the AI is about to make an artifact and the request fits more than one template, or the person asks
  "which template?", the chat shows a compact picker: a card per template (name, kind, a small preview, its layouts)
  and a last option "템플릿 없이 (free-form)". The pick tells the AI which template to use.
- **Rule:** the picker is `ask_user` (`ai.ask_user` in docs/ASKS.md). When the AI asks one single-choice question whose
  options are two or more template ids from the catalogue (and at most the value `free`), the server adds each
  template's card (`AskUserRequest.templates`: id, kind, name in the person's language, layout names), relabels the
  options with the template names and adds "템플릿 없이" last when the AI left it out (`artifacts/catalogue.ts
  templatePicker`). The answer is the template id, or `free` for the free-form `artifact` tool. Anything else (an
  unknown id, another value, one template, several picks, several questions) stays the card the AI wrote.
- **When the AI asks** (the `artifact_doc` tool text): the person's own words win ("템플릿 없이": the artifact tool; a
  template they named: that one). Exactly one template fits, or one is named: no card, it just makes it. Only more
  than one fitting, or the person asking which templates there are, raises the picker.
- **Previews:** one small static PNG per built-in slide template, its cover in sample words, drawn once by
  `scripts/artifacts/template-previews.ts` through the template engine and typst and committed under
  `web/public/artifact-templates/`. Never per user or per artifact. A template with no file (documents and
  dashboards for now) shows its kind's icon. Run the script again when a cover changes or a template is added.
- **Why:** the ask registry asks for an existing call before a new one. `ask_user` already has the wait inside the call,
  the later answer as the next message, Slack, shared chats and the message-box answer; a separate kind would copy all
  of it. The server, not the AI, writes the template cards, so the AI cannot show a template that does not exist.
- **Left out:** the composer "+" entry "템플릿으로 만들기" (not small: the composer has no way to raise a card without a
  turn; later, as a message the AI answers with the picker); team templates (phase 2); D1 and B1 previews (when they
  land, add a sample and run the script).
- **Tests:** `tests/unit/artifacts-template-picker.test.ts` (the cards, when there are none, the tool text, the
  previews, a pick and free-form through the fake engine), `web/test/unit/ask-card-templates.test.tsx`,
  `web/test/e2e/artifact-template-picker.spec.ts` (slides → picker → S1 → the S1 artifact card; free-form; 390 px).
- **Version impact:** minor (a new card in chat).
