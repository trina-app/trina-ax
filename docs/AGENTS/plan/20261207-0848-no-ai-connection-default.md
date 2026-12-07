# No default way to connect AI: the API key listed first, nothing recommended

## Why
The owner, 2026-12-07: "그냥 default를 없애자. 기본값을 없애자. api key를 1번으로 두되". The 12-06 change
(docs/decisions/20261206-api-key-first-default.md) marked "Connect with an API key" as Recommended and made it the
main button. There should be no recommended or pre-picked way: the API key comes first in the list, and the person
chooses.

## Change
- Welcome AI step and the "AI 연결" dialog (ConnectAiPanel): no "Recommended" badge; every way is the same kind of
  button (no main button). Order unchanged: API key, then Claude, then ChatGPT.
- Home's no-AI line and the My setup card's AI row (TeamWaysButtons): one "Connect AI" button that opens the same
  list of equal ways, instead of the API key as the one button with the others folded under "Other ways".
- Settings › AI providers (one's own accounts): the API key is listed first in "Add account", like Admin's list; the
  hint no longer says to connect a subscription first.
- The unused `welcome.ai.recommended` string is removed in all 6 languages.
- README and docs: no "recommended" or "new teams start with an API key"; neutral wording, API key named first.
- Kept: subscription sharing stays off for new teams (`sharedSubscriptionsDefault: false`), and choosing a subscription
  while it is off still asks the terms warning. That is a terms safeguard, not a default pick.
- New decision file superseding the "recommends API key" part of the 12-06 decision.
- Server/web only: no desktop app code.

## Tests
- `web/test/unit/connect-ai.test.tsx`, `home-no-ai.test.tsx`, `member-welcome.test.tsx`, `welcome.test.tsx` updated.
- Web unit suite, i18n tests, `bun run check:prepush`.
- Screenshots of the Welcome AI step and Settings › AI providers at 390 and 1440.

Version impact: patch (wording and button emphasis on existing screens; no new feature or setting).
