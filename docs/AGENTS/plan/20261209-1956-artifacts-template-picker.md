# Artifacts: the template picker in chat

- Date (UTC): 2026-12-09 19:56
- Branch: `feat/artifacts-template-picker`
- Status: done
- Where: server (ask_user, artifact_doc text), shared (AskUserRequest), web (AskCard). Why: artifacts PR 11 (docs/design/artifacts.md §10.2, §11)
- Version impact: minor, a new card in chat (a feature, no breaking change)

## Goal

When a request for slides, a document or a dashboard fits more than one template, or the person asks "which
template?", the chat shows a compact picker: a card per template (name, kind, a small preview, its layouts) and a last
option "템플릿 없이 (free-form)". The pick tells the AI which template to use.

## Scope

In:
- The picker is the AI's own `ask_user` card (`ai.ask_user`, no new ask kind): when every option's value is a template
  id from the catalogue (two or more) or `free`, the server adds the template cards (`AskUserRequest.templates`) and
  the free-form option if missing. The answer, the wait in the call, a later answer and Slack all stay ask_user's.
- `artifact_doc` tool text: when to ask (more than one template fits, or the person asks), when not (exactly one fits,
  or the person named one or said "템플릿 없이"). Prompt pins re-recorded.
- Static previews: `web/public/artifact-templates/<id>.png`, drawn once by `scripts/artifacts/template-previews.ts`
  from a sample cover through the template engine and typst. A template without one shows its kind's placeholder.
- i18n in six locales.

Out: the composer "+" entry (skipped unless trivial), team templates, D1/B1 previews (when #1318 lands, run the script).

## Steps

1. shared: `AskUserRequest.templates` (id, kind, name, layouts) and `freeForm` value.
2. server: `templateCards()` in artifacts/catalogue.ts; ask_user attaches it; artifact_doc description rule.
3. web: AskCard renders a template grid for such a card (one press answers), free-form as the last row.
4. Preview script and PNGs.
5. Tests: unit (cards attached or not, values), web unit (render, pick, free-form), e2e on the mock, prompt pins.
6. ASKS.md note on `ai.ask_user`, decision file, changes file.

## Decisions

`docs/decisions/20261209-artifacts-template-picker.md`: the picker is ask_user with template cards, not a new kind.

## Risks

No routes, no migration. The AI could ask with template ids when one template fits: the tool text says not to.

## Tests

`bun run typecheck`, `check:prepush`, `check:docs`, `check:i18n`, the unit tests above, web unit and e2e.

## Result

Built as planned: ask_user with template cards (`AskUserRequest.templates`, `artifacts/catalogue.ts templatePicker`),
the `artifact_doc` rule, `TemplatePicker.tsx` in AskCard, static S1/S3 previews from
`scripts/artifacts/template-previews.ts`, six locales, unit, web unit and e2e tests, prompt pins re-recorded (only the
new rule). The composer "+" entry was skipped (not small: the composer cannot raise a card without a turn). The Korean
words quoted in the tool text are listed in `tests/unit/i18n-languages.test.ts`.
