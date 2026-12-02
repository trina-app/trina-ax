# Step labels show a case-blind search term as the word ("Booth", not "Bb ooth")

- Date (UTC): 2026-12-02 00:58
- Branch: `fix/step-label-search-term`
- Status: in progress
- Where: shared/src/step-labels.ts. Why: the step line is built there for every surface (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a wording fix in step lines with no API change

## Goal

A file search for "Booth" showed the step `Find files "Bb ooth"` (QA TC-9641, desktop chat, English, 12-01). The AI
searches case-blind with a character class per letter (`*[Bb]ooth*`); `globLabel` turned each `[` and `]` into a
space, so the class's letters stayed side by side and split the word. `searchPatternWords` (grep steps) drops every
class, so `[Bb]ooth` read "ooth". The step should read the word: "Booth".

## Scope

In: one shared helper that reads a class holding one letter in either case (`[Bb]`, `[bB]`, `[Ää]`) as that letter;
glob and grep step lines use it. Any other class (`[0-9]`, `[^a]`, `[abc]`) is a wildcard as before.
Out: the query tools (drive_search, find_skills, rooms …) take plain words, not patterns, so they need nothing.

## Steps

1. Unit tests that reproduce the bug for glob and grep (`*[Bb]ooth*`, `[Bb][Oo][Oo][Tt][Hh]`, `[Bb]ooth`).
2. The helper and its use in `globLabel` and `searchPatternWords`.
3. `changes/step-label-search-term.md`.

## Decisions

none

## Risks

Shared code read by the web, desktop and server step lines; no migration, no i18n strings.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/step-labels-*.test.ts`.

## Result

(filled in at the end)
