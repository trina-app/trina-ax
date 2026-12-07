# No default way to connect AI: the API key is listed first, nothing is recommended

- Date: 2026-12-07
- Status: accepted
- Supersedes: the "recommends the API key" part of [New teams start with an API key](20261206-api-key-first-default.md)
  (the "Connect with an API key … marked Recommended" rule and the API key as the one button on Home)
- Branch: fix/no-ai-connection-default (the owner, 2026-12-07)

- **Ask:** "그냥 default를 없애자. 기본값을 없애자. api key를 1번으로 두되" — no default and no recommended way to
  connect a team's AI; the API key stays first in the list.
- **Rule:**
  - The welcome step's AI connection and the "AI 연결" dialog show the ways as equal buttons, the same kind each, in
    this order: API key, Claude subscription, ChatGPT subscription. No "Recommended" mark, no main button, nothing
    pre-picked.
  - Home's no-AI line and the My setup card's AI row show one "Connect AI" button that opens that dialog, instead of
    the API key as the button with the other ways folded under "Other ways".
  - The add-account form lists the API key first in the team's list and in one's own (Settings › AI providers); no
    kind is pre-selected in either. Its hint for one's own no longer says to connect a subscription first.
  - README and docs do not call any way recommended or say new teams "start with" an API key; they say the person
    chooses and the API key is listed first.
  - Unchanged from 2026-12-06: `PRODUCT.sharedSubscriptionsDefault` is `false` for new teams, existing teams keep what
    they had, and choosing a subscription while sharing is off asks the terms warning first. That is a terms
    safeguard, not a default pick.
- **Why:** the owner wants no pick made for the team; the safe order (API key first) is enough.
- **Left out:** the desktop app's own screens (no AI-connection recommendation found there; desktop code unchanged
  while Windows signing is used up).
- **Tests:** `web/test/unit/connect-ai.test.tsx` (equal ways, no Recommended, order), `home-no-ai.test.tsx`,
  `member-welcome.test.tsx`, `welcome.test.tsx`, `web/test/e2e/no-ai.spec.ts`.
- **Version impact:** patch (wording and button emphasis on existing screens; no new setting or feature).
