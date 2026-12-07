# The AI reads a page as shown, and the person's site allowance covers every address of the site

- Date: 2026-12-07
- Status: accepted
- Supersedes: the "key-like text on a page is hidden in every text result" hygiene line of
  [20261130-browser-like-claude.md](20261130-browser-like-claude.md) (and the text masking that
  [20261124-browser-key-guard.md](20261124-browser-key-guard.md) and [20261129-page-keys-class.md](20261129-page-keys-class.md)
  kept), for the model's view only; and the "never covered by a site allowance or Allow all websites" rule for marked,
  user-name and echo addresses (url-gate.ts ①b and ①d,
  [20261116-always-allow-more-cards.md](20261116-always-allow-more-cards.md) for the unknown exit address)
- Branch: fix/loosen-web-gates (the owner 2026-12-07: "바꿔 전부": Trina must stop blocking what Claude Code and Claude in
  Chrome simply do; plan [20261207-0130-loosen-web-gates](../AGENTS/plan/20261207-0130-loosen-web-gates.md))

- **Ask:** "Copy the new API key from this page into .env" failed: any key-shaped text on a web page reached the AI as
  `[hidden key]`. And an address with a random-looking part, a long name before the site, a user name, or one that
  repeats what the AI sent earlier (an echo, also a redirect to one) always raised a card, even under "Allow all
  websites" or on a site the person Always allowed. Claude in Chrome sees the page as shown; Claude Code opens any
  address of a domain once it is allowed.
- **Rule, page keys:** the model reads every browser result as the page shows it (the desktop app's browser, the
  person's Chrome, the MCP browser tools, apps on the person's computer that drive a browser). Only the person's own
  stored connection keys (the values Trina holds sealed for them: redact.ts `redactorFor`, the turn's redactor) stay
  hidden from the model, in every form. `chat/browser-keys.ts` `modelBrowserText`.
  - Still found (shared/src/page-keys.ts): a page that shows a key is a key screen. The AI hears one line (keep working;
    put the key where the user asked; do not repeat it in the answer unless asked), and a screenshot it shares into the
    chat is not saved there (a chat file is a record; a picture cannot be masked).
  - Records keep their redactors: the browser error line (repeated in the step summary, tool_events and the audit) and
    a local app's error line kept on its step hide key shapes; step records never keep a browser result
    (step-record.ts); logs keep secret-scrub.ts. Nothing about the log redactor changes.
  - capture_key stays: it moves a key a page shows into a connection without the AI typing it.
  - Stored keys that cannot be read now (`redactorFor` returns the withholding redactor): the person's own key could be
    any key on the page, so the model's view falls back to hiding every key-like value (`scanBrowserText`), as before.
  - A shared chat resumes its engine session (the owner's 2026-11-23 rule: shared chats keep the session like a private
    one): a key the AI read on one
    member's page stays in that session, so another member's turn in the same chat can ask about it. Accepted under the
    owner's "warn once" rule for shared spaces ([20261123-shared-connector-warning-once.md](20261123-shared-connector-warning-once.md):
    one "others may see it" warning before the first use there, then no more cards).
- **Rule, addresses:** the person's own allowance covers every address of the site, like Claude Code once a domain is
  allowed: a site they Always allowed (①b) and "Allow all websites" (①d, in a turn it applies to) open an address with
  a marked part, a long name, a user name or password, or an echo without a card (`gateUrl`), also while this server's
  exit address is unknown (①d only, as for a plain address), and a save_url / web_fetch redirect to such an address on
  a covered site is followed without a card (`redirectGuard` with the turn's person, url-gate.ts `allowanceCovers`).
  With nothing allowed the cards stay as they were: the address highlighted, no Always or "Allow all websites" offered
  on that card (an AI's first try to send data out raises it). In one of the person's browser profiles the profile's
  own site list (`chrome_link_sites`, its Always) covers every address of its sites the same way (`GateProfile.sites`), and
  so does the MCP browser connection: a site in the profile's list, or one "Allow all sites in this profile" covers,
  opens a long or random-looking address with no address ask (connectors/remote-mcp/browser.ts). The schedule card's "opens while Allow all websites is
  on" (`opensUnderAllSites`) follows the same rule.
- **Kept:** an address with no site name (a number, a local name), the office network, a confidential chat, a long
  query in a run nobody watches, another person's switch or Always, banking/payment sites in the person's Chrome, the
  team's own addresses.
- **Left out:** the public docs' ko and zh translations of security-and-permissions (already behind).
- **Why:** Rule A ([20261116-always-allow-final-rule-a.md](20261116-always-allow-final-rule-a.md)): Always allow is
  final; and [20261130-browser-like-claude.md](20261130-browser-like-claude.md): nothing stricter than Claude.
- **Tests:** tests/unit/page-keys.test.ts (a page key reaches the model, a stored key does not; the error line hides
  shapes), b-browser-key-guard.test.ts (the page as shown to the model; tool_events, audit, steps and the server log hold
  no canary), remote-mcp-browser.test.ts B-55, site-allow.test.ts and web-allow-all.test.ts (allowed: no card;
  nothing allowed: the highlighted card), url-gate-camelcase.test.ts, web-echo.test.ts (a redirect echo under a site
  Always / Allow all / nothing allowed; an echo hop from an allowed site to one nobody allowed; the team's Always or
  Allow-all policy off), ab4-schedule-card.test.ts; page-keys.test.ts also a withholding redactor; site-allow.test.ts a
  profile's own site list; remote-mcp-browser.test.ts B-55b (listed: opens; not listed: the address ask).
- **Version impact:** patch (two asks loosened and the model's view of a page unmasked; no API shape, no migration).
