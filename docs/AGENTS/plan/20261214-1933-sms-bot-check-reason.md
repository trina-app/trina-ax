# Text check: say when Google's bot check stopped the text

- Date (UTC): 2026-12-14 19:33
- Branch: `fix/sms-bot-check-reason`
- Status: done
- Where: `shared/src/cloud-protocol/sms.ts` (MIT contract), `web/src/components/stepup/Sms.tsx`, `web/src/i18n/*`.
  Why: the hosting service's phone-check page now names this refusal; the team page shows its own words.
- Version impact: patch (a new close reason and its message; no API or data change)

## Goal

On 2026-12-14 Google's reCAPTCHA refused to send a text (`FAILED_IN_ENFORCE`). The phone-check page closed with the
generic `failed` and the person read "The text check didn't go through", with no hint why. Now the page closes with
`bot_check` and the team page says that Google's automatic safety check stopped the text, try again in a few minutes
or use another way.

## Scope

In: close reason `bot_check` in the contract; the step-up text check shows `sms.botCheck` (six languages); the frame
acts on the first `closed` only.
Out: the page side (trina-cloud, its own PR: the Firebase codes it maps, and the vendored copy of these bytes).

## Steps

1. `PHONE_CHECK_CLOSE_REASONS` gets `bot_check`.
2. Compatibility: a released team server's parser drops an unknown reason, and its frame would stay open. The page
   therefore follows `bot_check` with `closed` `failed`; a team page acts on the first `closed` it can read (this
   change), so an old one still closes with its generic words and a new one shows the new ones.
3. `sms.botCheck` in en, ko, id, ja, es, zh.

## Decisions

none

## Risks

None for data. The contract file is MIT and vendored by trina-cloud (same bytes there).

## Tests

`bun run typecheck`, `bun run check:i18n`, `tests/unit/cloud-protocol-phone-check.test.ts`.

## Result

Built as planned.
