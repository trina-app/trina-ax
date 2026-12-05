# The free-roam demo answers with an Anthropic API key only

- Date (UTC): 2026-12-05 00:23
- Branch: `demo/api-key-only`
- Status: done
- Where: demo-gate/ (config, upstream, README, examples, linux hosting files, tests), the demo's decision and builder
  comments. Why: the credential handling lives in the gate (see docs/REPOSITORY-RULES.md)
- Version impact: none: demo-gate is a private operator tool outside the app, server and release bundles; nothing a
  team or a demo visitor sees changes

## Goal

The owner decided (2026-12-04) that demo.trina.app answers visitors with an Anthropic API key only. The gate's second
credential mode and the words that tie the demo to a Claude login go away, so the code and docs say one thing.

## Scope

In:
- demo-gate sends the key as `x-api-key` only. `ai.mode` keeps one value, `anthropic-api-key` (the default); any
  other value stops the gate at start with a clear config error. The oauth beta is still stripped from what an
  instance sends; no Authorization header ever goes upstream.
- The Claude-login rate-limit window headers (read for health and the usage line) are no longer read. The rest stop
  stays: a 429 pauses calls for its retry-after (at most an hour) and every model call gets the rest stop with that
  time; the daily cap still gives the next UTC midnight.
- Linux hosting: the credential user, its login copy timer and helper are removed; the key goes in through
  `tdgate-set-credential` (or written 0600 by the operator). README describes the key file and a spend limit on the key.
- Tests, examples, the rest-stop decision's wording, the snapshot builder comment.

Out: the product's own Claude login features (server, shared, web, desktop); the live host (no server is touched);
CHANGELOG.md history entries (never edited in a PR); git history.

## Steps

1. config.ts / model.ts / upstream.ts / main.ts.
2. README, gate examples, linux/ (install.sh, sudoers, credsync unit and helper).
3. Tests (unit + gate), decision wording, builder comment, changes/demo-api-key-only.md.
4. `bun run test:demo-gate`, `bun run typecheck`, `bun run check:prepush`, `bun run check:docs`.

## Decisions

None new: docs/decisions/20261204-demo-rest-stop.md keeps its rule; its wording drops the window reset.

## Risks

A live gate whose config still names the old mode will refuse to start after the update (on purpose: the error says
what to set). Its credential file must hold an API key before the update.

## Tests

demo-gate/test (x-api-key, no Bearer, oauth beta stripped, the 429 rest stop), `bun run typecheck`,
`bun run check:prepush`, `bun run check:docs`.

## Result

Built as planned in https://github.com/trina-app/trina-ax/pull/1080. The usage log line drops the window fields
(\`u5h\`, \`u7d\`) and health drops \`upstream.limits\`. Left as is: the server's free-roam "Demo AI" stand-in connection
inside each visitor's copy (server code, a dummy token that only reaches the gate, which drops it).
