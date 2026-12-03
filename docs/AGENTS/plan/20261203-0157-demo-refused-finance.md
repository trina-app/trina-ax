# Demo: Mina asks for the Finance budget in Leo's chat and the permission check turns it down

- Date (UTC): 2026-12-03 01:57
- Branch: `feat/demo-refused-finance` (off `dev`)
- Status: done
- Where: web/demo (the step format and the demo server), scripts/demo/mina (story and English words),
  web/test/demo/walk.spec.ts. Why: a blind panel of HN reader types who saw the demo asked, almost all of them, to see
  the core claim in it: a teammate's session continued by someone else runs with that person's access.
- Version impact: patch, a demo story step, no product, API or data change

## Goal

In the English hands-on demo, right after Mina opens Leo's shared chat, the guide offers one question about the
launch budget in the Finance folder. The answer shows a file step that the permission check refused, as the app shows
a refused call (status error, the tool's own "not found or no access" text), and says in plain words that the chat now
runs as Mina, who can't open Finance. Then the story goes on to the banner as before.

## Scope

In:
1. `web/demo/script.ts`: `DemoStep.refused?: string`, the tool's error text; the step ends as an error step.
2. `web/demo/server.ts` `playStep`: a refused step ends with status `error` and `detail` = that text.
3. `scripts/demo/mina/story.ts`: `buildScript(s, locale, refusal?)`; with `refusal`, one answer `budget` in the
   project and one guide step `budget` between `project` and `banner`.
4. `scripts/demo/mina/strings/en.ts`: `enRefusal` (prompt, answer, guide line), kept out of `Strings` so the other
   languages build unchanged; `index.ts` passes it. Other languages after the owner's review (scripts/demo/mina/README.md).
5. `web/test/demo/walk.spec.ts`: the walk asks the budget question when the story has it, and checks the refused step.
6. `changes/demo-refused-finance.md`.

Out: other languages; the free-roam (live) demo; any product change.

## Steps

1. Plan (this file). 2. Step format + server. 3. Story + English words. 4. Walk test, unit tests, demo build, walk.

## Decisions

- The refused text is the permission check's own words (`server/src/policy/authorize.ts`: "not found or no access:
  '<path>'"), so the demo shows what the product shows; the folder is named by the visitor, not found by the AI.
- The question comes before the banner, so the banner stays the answer that is shared to #Marketing.

## Risks

- The walk test and the guide order: covered by the walk on both runs.

## Tests

- `bun run typecheck`, demo unit tests, `bun run --cwd web build:demo`, `web/test/demo` walk.

## Result

Typecheck, demo build and the demo walk at 1440 and 390 px, light and dark: 35 passed, 9 skipped (the skips are the same as on dev).
