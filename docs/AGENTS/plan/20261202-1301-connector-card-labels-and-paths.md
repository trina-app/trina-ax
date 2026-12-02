# Plain names on connector cards, and folder names instead of team paths in answers

- Date (UTC): 2026-12-02 13:01
- Branch: `fix/connector-card-labels-and-paths`
- Status: done
- Where: server (integrations/connections card lines, chat answer stream, prompt). Why: demo rehearsal showed raw
  parameter paths on an approval card and a raw team path in an answer (see docs/REPOSITORY-RULES.md)
- Version impact: patch: wording on cards and in answers, no new feature or setting

## Goal

People are not developers and the app is localized. Two things leaked developer words in a demo rehearsal:

1. The Higgsfield approval card (any connector tool with nested arguments) showed lines named
   "Requests 1 › Params › Model": the argument path in English, with wrapper keys and a "1" for a list of one.
2. An answer said `groups/마케팅팀/브랜드/`, the disk path, though the prompt already asks for a link labelled with
   the name the Files screen shows (SOURCE_LINK_RULE). The model slips; nothing caught it.

## Scope

In:
- card-lines.ts `label()`: drop plumbing wrapper keys (params, arguments, input, payload, body, data, request(s),
  item(s) …) when a name is left after them; number a list item only when the list has more than one item; a wrapper
  list of several items is "Item N" in the person's language; if two lines would then read the same, they keep the
  full words (and the existing raw-name fallback). Common generation/connector argument names (model, prompt, aspect
  ratio, resolution, size, duration, style, quality, count, format, language, query …) get words in all six languages.
  Every value still shows; the exact JSON stays one click away.
- Answer stream (chat/file-link-repair.ts): a team path the person may open and that this turn's tools named or saved
  to (or a folder above one), written as inline code or a bare word outside a code block (`groups/x/y/`, shared/a.pdf), becomes a link labelled with the name Files shows
  (place-words.ts: the folder's own name, a top folder's word, a person's folder by their name). A path in a fenced
  code block stays (the user asked for the path). Not for guests (no file view page).
- SOURCE_LINK_RULE: a path the user asks for goes in a code block; prompt pins updated.
- save_connector_file's result gives a link for the user, like the other save tools.

Out: per-tool word lists for other services beyond the common names; English plural/singular rewriting.

## Steps

1. Card labels + words + tests (tests/unit/c-integrations-card-lines.test.ts).
2. Path-to-link pass in the answer stream + tests (file-link-repair).
3. Prompt rule text, pins, save_connector_file link.
4. typecheck, unit tests of the areas, check:prepush.

## Decisions

None new; applies docs/DECISIONS.md "Plain words in errors, cards and steps" and SOURCE_LINK_RULE.

## Risks

- Hiding a wrapper must never hide a value: only names are shortened; collisions fall back to full words.
- The stream holds the last word until whitespace arrives (a path may still be coming): a few characters of delay.
- A path the person cannot read is left as written (no existence leak).

## Tests

`bun run typecheck`, card-lines and file-link-repair unit tests, prompt file-link tests and pins, `bun run check:prepush`.

## Result

- card-lines.ts: wrapper names left out, a list of one not numbered, "Item N" for a wrapper list, full words when two
  short names collide; 25 common argument names in six languages (text.ts FIELD_WORDS).
- file-link-repair.ts `linkTeamPaths` + the stream hold; turn.ts gives it the label (place-words.ts, last part) only for
  places this turn's tool calls named or its file events touched, and only when the person may open them. Differs from
  the plan: limited to places the turn named, so an echo of the instructions, history or an earlier answer is never
  rewritten and plain answers stream as before.
  Also narrowed: inline code always, a bare word only when it is a folder below a top folder written with its slash
  (with an optional Korean/Japanese particle after it). A file's bare path or a folder without its slash is how tools'
  own lines say a place; an answer that quotes such a line keeps it, so tool wording is not changed under it.
- SOURCE_LINK_RULE: a path the user asks for goes in a code block (the stale "App line" exception dropped); pins updated.
- save_connector_file gives a link for the user.
