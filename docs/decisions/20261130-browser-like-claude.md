# The AI works on the web like Claude: it signs in and types the passwords, codes and keys the person gives

- Date: 2026-11-30
- Status: accepted
- Supersedes: the password and payment-card field refusals and the account-page hard blocks of
  [20261128-trina-in-chrome.md](20261128-trina-in-chrome.md) (and the same refusals of the desktop app's browser); the
  "AI stops at a key screen and hands over" and "screenshots and scripts on a key screen are refused" parts of
  [20261124-browser-key-guard.md](20261124-browser-key-guard.md) and [20261129-page-keys-class.md](20261129-page-keys-class.md)
  (their text masking stands)
- Branch: fix/browser-secrets-like-claude (the owner 2026-11-30: "다른 데는 비번도 치고 키도 넣어 주고 다 하는데 넌 안
  해 주냐? 클로드도 다 해 주던데", then "클로드 룰 따라가면 안 돼?"; plan
  [20261130-1145-browser-secrets-like-claude](../AGENTS/plan/20261130-1145-browser-secrets-like-claude.md))

- **Ask:** Trina in Chrome, the desktop app's browser, the MCP browser tools and apps on the person's computer that
  drive a browser refused what Claude does: typing a password, a key or a 2FA code the person gave, opening sign-in,
  account, settings and OAuth consent pages, and working on a page that shows a key. The person also asked for one
  browser profile and the AI used another connected browser.
- **Rule, one principle:** behave like Claude (Claude in Chrome, Claude Code). Do what the person asks on the web,
  signing in included, with the passwords, codes, API keys and tokens they give (in the chat, or "the one I gave you"),
  on the site they named for it; otherwise sign in with what the browser already has or ask. No kind of site is an
  exception. The AI pauses only where Claude pauses: before buying or paying, sending money, deleting something for
  good, or sending a message or a post as the person, with the ask we already have. Nothing stricter than Claude.
  The sentence is one constant (`server/src/chat/web-action-rule.ts` `LIKE_CLAUDE_WEB_RULE`) in every place that offers
  browser tools: the desktop and Chrome browser rules, the MCP browser tools, apps on the person's computer.
- **Rule, which browser:** when the person names a browser (an app on their computer and its profile, a Chrome profile,
  the app's own browser), or one is already used for the task in this chat, that one is used for every step, never
  another connected one on the AI's own; when the request does not say, the one the chat or a memory names comes
  before any default; one that cannot be reached is said and asked about, never swapped (`NAMED_BROWSER_RULE`, the
  same places). General words only: no site, app or profile name is keyed to a rule.
- **Removed:** the extension's and the desktop browser's refusal of password and payment-card fields (type, click,
  keys, form_input, file drop); the extension's hard block of account-security, sign-in, OAuth consent, password
  manager and GitHub settings pages (now ordinary sites: the first visit asks as for any site, Always / Allow all is
  final, Rule A); the server's refusal of screenshots and scripts on a key screen, its "stop and hand over" note and
  its leaving pictures out; the prompt lines "never type passwords / never sign in / stop at the key screen"; the
  desktop browser's "the AI cannot type into password fields" notice.
- **Kept:** the team's own addresses (the AI must not press its own cards in the person's signed-in team page), this
  computer, extension store pages, non-web addresses; banking, payment and crypto sites still need the person's own
  Allow (not covered by Allow all, as before); office-network addresses ask. History search still leaves account pages
  out of its list (the list's privacy, not a refusal).
- **Rule, hygiene (never a refusal):**
  - A password or card field's value never shows in a page outline (as before); a result about such a field says
    "N characters into a password field (not shown)", never the value.
  - Key-like text on a page is hidden in every text result and record (`[hidden key]`, page-keys.ts, as before). A
    screenshot the AI shares into the chat is saved there only when the page shows no key.
  - The secrets the person gave in this chat (a value after a word that names only a secret, "password", "비밀번호",
    "PIN", "인증번호", "OTP", …; a key-shaped span) and every value the AI typed into a page that the person gave as a
    secret join the turn's redactor (`server/src/chat/typed-secrets.ts`): the answer, the steps, tool_events, the audit
    and later browser results show `[hidden key]`. Worked out again each turn from the person's own messages; never
    stored. Bare "code", "key", "token" do not count (error codes, paths, token counts stay). Step records keep typed
    text only as its length (as before). A file the person asks for may hold what they gave (stored connection keys
    are still hidden there).
  - A typing call's secret joins the redactor at the call's start, before the text written ahead of it streams out
    (also to other people watching a shared chat live). A chat's placeholder title made from the message hides a
    given password or code, and a push never previews a message that gives one (security review of this change).
- **Left out:** a secret drawn only as a picture (a QR code on a 2FA set-up page, a canvas) is not in the page text, so
  a screenshot of it shared into the chat is saved. The person's own message keeps what they wrote (their chat, as in Claude). The engine's own session
  file keeps the AI's tool input as the engine writes it. A key that a page generates stays hidden in text; since
  [20261201-ai-moves-web-key](20261201-ai-moves-web-key.md) the AI moves it into a connection with capture_key without
  seeing it.
- **Tests:** tests/unit/browser-like-claude.test.ts (one rule everywhere, no refusal wording, held-out phrasings in the
  app languages for what counts as a secret and what does not), b-browser-key-guard.test.ts (a typed password and code
  hidden in the answer and every record; a key page read every way with nothing refused), page-keys*.test.ts,
  chrome-ext-sites.test.ts, remote-mcp-browser.test.ts, tests/e2e/chrome-secrets.test.ts (the real extension: a sign-in
  with a password from the chat and Enter, a 2FA code field, an API key into a settings form; the site got exactly
  those; nothing in the answers, steps, tool_events, audit or log), tests/e2e/mcp-browser-live.test.ts L5 (the MCP
  path).
- **Version impact:** patch (refusals removed and hygiene added; no API shape, no migration). The extension gets a
  patch version; it is not submitted to the store with this change.
