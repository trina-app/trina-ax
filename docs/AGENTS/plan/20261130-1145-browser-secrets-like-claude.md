# The browser types the passwords, keys and codes the person gives, like Claude

- Date (UTC): 2026-11-30 11:45
- Branch: `fix/browser-secrets-like-claude`
- Status: done
- Where: chrome-extension/, desktop/src/main/pane/, server/src/chat/ (prompt, browser key guard, tools),
  server/src/connectors/remote-mcp/browser.ts, shared/src/browser-tools.ts. Why: the rules for the AI's browser live in
  these places (docs/REPOSITORY-RULES.md).
- Version impact: patch: refusals of our own are removed and the browser behaves as documented for Claude; no API
  shape, no migration. The extension gets a patch bump (not submitted to the store here).

## Goal

The owner: "다른 데는 비번도 치고 키도 넣어 주고 다 하는데 넌 안 해 주냐? 클로드도 다 해 주던데" and "클로드 룰 따라가면 안 돼?".
Trina in Chrome, the desktop app's browser and the MCP browser tools refuse to type into password and card fields,
block whole page classes (sign-in, account settings, OAuth consent, password managers, GitHub settings), stop and
hand over on a page that shows a key, and the AI is told never to type passwords or sign in. One rule replaces all
of that: behave like Claude (Claude in Chrome / Claude Code). Do what the person asks, sign-in included, with the
passwords, keys and codes they give; pause only where Claude pauses (buying or paying, sending money, deleting for
good, sending a message as the person), with the ask we already have.

## Scope

In:
- Extension: no refusal on password or payment-card fields (type, click, keys, form_input); sign-in, account,
  settings and OAuth consent pages are ordinary sites under the site rules (first visit asks, Always / Allow all is
  final). Kept: the team's own addresses (the AI must not press its own cards), this computer, extension store pages,
  non-web addresses. History search still leaves account pages out (privacy of the list, not a refusal).
- Desktop browser pane: the same field refusals removed.
- Server key guard (chat/browser-keys.ts): no refusal and no hand-over on a key screen; pictures and scripts run.
  Key-like text stays hidden in every text result and record; a screenshot the AI shares into the chat is not saved
  when the page shows a key.
- Secrets hygiene: a value the AI types that the person gave as a secret (a secret-shaped value, or one next to a word
  such as password / key / code in their message) is added to the turn's redactor: hidden in the answer, steps, audit
  and later browser results of the turn. Step records keep typed text only as its length (as before).
- Prompt and tool texts: one short rule ("work like Claude ...") in the desktop and Chrome browser rules, the MCP
  browser tools, connect_service's browser look-up and apps on the person's computer (Aside, ego lite: saved
  passwords and the open session first; heavy sites in short steps; a failed run says the app's own error and tries
  smaller steps).
- Tests: unit tests for the above, a real-extension e2e (sign in with a password from the chat, an API key into a
  settings form, a 2FA code field, masked records) and the MCP path.

Out: reading a key that a page generates and pasting it elsewhere unmasked (keys on pages stay hidden in text); the
person's own chat message keeps what they typed (as in Claude); the engine's own session file keeps the AI's tool
input as the engine writes it.

## Steps

1. Plan (this commit).
2. Extension sites.ts / tools.ts, history filter; desktop pane.ts / page-script.js.
3. browser-keys.ts: no refusal, no hand-over; shared screenshot check.
4. Turn secrets: typed values the person gave as secrets join the turn's redactor.
5. Prompt, tool descriptions, MCP SAFETY, connect-service, local-app rule.
6. Tests (unit + e2e real extension + MCP), docs (decision, extension README/DEVELOPING/store texts), changes note,
   extension patch bump.

## Decisions

`docs/decisions/20261130-browser-like-claude.md`. Supersedes the field refusals of 20261128-trina-in-chrome.md (and
the desktop pane's), the account-page hard blocks there, and the "AI stops / key screen refuses" parts of
20261124-browser-key-guard.md and 20261129-page-keys-class.md (their text masking stands).

## Risks

Security: the AI can now type a secret into any allowed site; the person chose the site and gave the value. The
review looks at leaks (records, logs, other sites), not at refusing. No migration. Five app languages: one i18n
sentence removed from the server (browserKeyHandOver).

## Tests

`bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, unit tests of the touched areas,
tests/e2e/chrome-secrets.test.ts (real extension), the MCP browser tests.

## Result

Built as planned, plus two classes the owner added during the work: one principle "work like Claude"
(`LIKE_CLAUDE_WEB_RULE`) replaces every special case, and "the browser the person named is the one used"
(`NAMED_BROWSER_RULE`) in the Chrome, desktop, MCP and local-app texts. Differences from the plan: the secrets the
person gave are found in their own messages each turn (`givenSecrets`, strong words only: password, PIN, OTP, 인증번호 …;
bare code/key/token left out so error codes and paths stay), so a later answer of the chat hides them too; a file the
person asks for may hold what they gave (stored connection keys stay hidden there). Real-extension e2e
(tests/e2e/chrome-secrets.test.ts) and the MCP path (live L5 direct, L5b real Claude Code) pass. Extension 0.9.3, not
submitted.
