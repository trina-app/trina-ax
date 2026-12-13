# Slack card says @Trina, the bot's handle

- Date (UTC): 2026-12-13 03:16
- Branch: `fix/slack-card-handle-trina`
- Status: done
- Where: web/src/i18n (all six locales). Why: the Slack card shows the old handle "@Trina AX" (see docs/REPOSITORY-RULES.md)
- Version impact: patch. A wording fix in two existing strings; no behaviour or API change.

## Goal

The official Slack app's bot handle is **@Trina** (owner decision 2026-12-12; docs changed in #1418). The Slack card
in Admin › Connected apps and Connectors (`slack.admin.desc`) and the "how to connect" line in Settings › Connectors
(`slack.mine.how`) still say "@Trina AX" through `@{product}`. Slack reviewers see this card in their first step.

## Scope

In: `slack.admin.desc` and `slack.mine.how` in en, es, id, ja, ko, zh say "@Trina"; the unit test expectations; a
code comment in `server/src/integrations/slack/read.ts`.
Out: `slack.admin.invite` and the Slack Home tab already use the connected bot's real name (`{bot}`) and stay as
they are. The website's copy of the docs is re-synced in the website repo.

## Steps

1. Replace `@{product}` with `@Trina` in the two keys in each locale.
2. Update `web/test/unit/slack-screens.test.tsx`.
3. `changes/slack-card-handle-trina.md`.

## Decisions

None. Follows the 2026-12-12 handle decision (#1418).

## Risks

None beyond wording. Korean particle stays correct (@Trina를).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:prepush`, the Slack web unit tests.

## Result

Both strings say @Trina in all six languages.
