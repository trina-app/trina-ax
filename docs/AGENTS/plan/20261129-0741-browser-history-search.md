# The AI finds pages in the person's own Chrome history ("지난주에 본 그 페이지")

- Date (UTC): 2026-11-29 07:41
- Branch: `feat/browser-history-search`
- Status: in progress
- Where: chrome-extension/, server/src/chrome/, server/src/chat/, server/src/connectors/remote-mcp/, web/src/components/settings/. Why: the owner wants what Aside has: the AI finds a page from the person's browsing history and can keep it as a memory.
- Version impact: minor (a new AI tool, a new optional extension permission, a new setting and a migration; nothing removed)

## Goal

"지난주에 본 그 페이지 찾아줘": the AI searches the browsing history of the person's linked Chrome profile (title, address,
last visit, visit count; also tabs closed recently) and answers with the page. "이 페이지 기억해줘" keeps it in Trina's
memory. Works for Trina's own AI and the person's MCP apps (Claude Code, Codex) under the per-profile rules.

## Scope

In:
- Extension: `history` and `sessions` as **optional** permissions (no new install warning: measured with
  `chrome.management.getPermissionWarningsByManifest` in Chrome 158). The first search opens a small extension window
  that says what it is for; its button asks Chrome (Chrome's own prompt). A frame pair `history.search` /
  `history.result` (old extensions skip the new frame; the server sends it only to an extension that says it can).
  Filters in the extension: only http(s), never the team's addresses, account-security pages or banking/payment/crypto
  sites (`shared/src/sensitive-sites.ts`), secret-looking query values hidden. Incognito is never in Chrome's history.
- Server: tool `search_browser_history` (query, when: today … last_month or from/to, profile, max_results,
  recently_closed). Only in the person's own private chat and their MCP apps with `mcp:browser` (scheduled runs dropped
  after the security review). Never in a shared or project chat, for a guest, Slack, a confidential, template or
  restricted run, or a sub-agent. Results go only into that turn; the step keeps the query, not the result.
- Settings › Browser: one switch per profile "Let the AI search this profile's history" (default on). Off: the server
  refuses, and the extension drops Chrome's permission.
- Memory: "the page I saw last week" uses the history first, memory second (prompt rule). "Remember this page" for a
  page the history search found: kept after the person's yes on the memory card (auto memory would refuse an address
  that came from tool output).
- Store: justification text for `history` / `sessions` in `chrome-extension/store/`; not uploaded while the current
  version is in review.

Out: other devices' tabs (`sessions.getDevices`), deleting history, Firefox/Safari, the desktop app's own browser
(it has no history of the person's).

## Steps

1. Measure the permission warnings in real Chrome 158 (done before code: optional history + sessions = no new install
   warning; the prompt reads "Read and change your browsing history on all your signed-in devices" /
   "로그인한 모든 기기의 인터넷 사용 기록 조회 및 변경"; sessions adds no line of its own).
2. Contract (`shared/src/api/chrome.ts`): frames, `ChromeLink.history`, PATCH `history`; protocol snapshot test.
3. Migration `467_b_chrome_link_history.sql` (`history_off`).
4. Extension: `src/history.ts` (filters, pure), `history.html/ts` (the ask window), worker wiring, `chrome:bump minor`.
5. Server: `chrome/history.ts` (range, formatting, server-side filter), `ChromeLinks.searchHistory`, the chat tool,
   the MCP tool, prompt rule, step label, demo/rooms lists.
6. Memory card path for a page the history found.
7. Settings › Browser switch, six languages.
8. Tests: unit (filters, range, tool gates, frames, MCP), e2e with a real extension and seeded history.
9. UX review (ui-polish, plain Korean) and an independent security/privacy review; fix what they find.

## Decisions

- `docs/decisions/20261129-browser-history-search.md` (new).
- Builds on [Trina in Chrome](../../decisions/20261128-trina-in-chrome.md) and
  [Auto memory](../../decisions/20261122-auto-memory.md).

## Risks

- Migration number: 466 is the highest component-B number on dev; renumber if another PR takes 467.
- The store: the version with `history` must not be uploaded while the current one is in review (owner submits).
- Privacy: history is personal; never in a shared chat; nothing kept on the server beyond the turn's engine session.
- Prompt injection: a page could ask the AI to search history and send it out; the site rules of the profile still
  limit where the AI can go, and the address check stops long query strings.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, `tests/unit/chrome-*.test.ts`,
the new unit tests, `tests/e2e/chrome-history.test.ts` (Playwright Chromium, the unpacked extension).

## Result

(filled in at the end)
