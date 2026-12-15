# History search: one ask for all of the person's browser profiles, kept

- Date (UTC): 2026-12-15 10:37
- Branch: `fix/history-one-ask-all-profiles`
- Status: done
- Where: server/src/chrome/history.ts, server/src/chat/browser-history.ts, chrome-extension/src/history*.ts, shared/src/api/chrome.ts.
  Why: the owner's screenshot (2026-12-15): one search opened a window in every linked profile, then Chrome's prompt in each.
- Version impact: server minor (a person-level yes, a migration, a new window wording); Chrome extension minor
  (0.16.31 → 0.17.0: the window's new wording and a new protocol field).

## Goal

The owner has many Chrome profiles. When Trina's AI searched the history without naming a profile, every open profile
without a yes opened its own "AI가 이 프로필의 방문 기록을 찾아봐도 될까요?" window, one after the other, each followed by
Chrome's own prompt. Owner decision: "모든 프로필에서 모두 허용할지를 띄워 항상 허용할지" — one ask that covers every
linked profile of this person, and it is always (never asked again).

Also: the AI searched the history when the person only asked to find an email on their computer.

## Design

1. **One yes per person, on the server.** A new table `user_chrome_history_yes` (like `user_chrome_all_profiles`): a
   row = the person allowed Trina's AI to search the history of every browser profile of theirs, linked now or later.
   Only Trina's own AI (chat/browser-history.ts) uses it; the person's MCP apps (remote-mcp/browser.ts) and the AI apps on
   this computer (extension local.ts) keep their own per-profile yes (no widening to other apps or people).
2. **The frame says which.** `history.search` gets `all`: `'ask'` (no yes yet: the window, if it opens, asks for all
   profiles, always) or `'yes'` (the person said yes: no Trina window for the yes). Absent: as before (MCP). The
   extension answers with `allowedAll: true` when its window's Allow was the all-profiles one, and, on `needed`, with
   `permission` (Chrome's own `history` permission is there in this profile or not). An older extension ignores both;
   the server then keeps nothing.
3. **At most one window per search.** No profile named and several open: all are searched quietly first (as today).
   Then at most one window opens:
   - no yes yet and some profile is not searched: the window opens once, in the best profile: one that already holds
     Chrome's permission (then the click is the only step: Chrome shows no prompt when the permission is already
     there), else the one the person is at (`here`), else the first. Its wording covers every profile and says it is
     always. Its yes is stored for the person; the other open profiles that hold Chrome's permission are then searched
     again, quietly, at once.
   - the yes is stored and no profile could be searched (none holds Chrome's permission): one window, in the profile
     the person is at, that only says "Chrome asks once in this profile too" and opens Chrome's prompt.
   - the yes is stored and some profile was searched: no window; the ones without Chrome's permission are named in the
     tool answer ("search it by `profile`; Chrome asks once there").
   - MCP apps (no `all`): as before, but also at most one window per search.
   A no (or a closed window) holds for every profile in that answer: no second window.
4. **Profiles without Chrome's `history` permission.** `chrome.permissions.request` needs a click inside that profile;
   nothing can skip it (no API grants an optional permission across profiles, and a click in another profile's window
   is not a gesture in this one). The leanest path: search the profiles that have it, name the rest in the tool
   answer, and open a window only when nothing could be searched, or when the AI names that profile. That window is
   the short Chrome-only one (one button), never the full ask again. When the yes arrives in a profile that already
   holds Chrome's permission, `permissions.request` resolves at once with no prompt: so the one window is placed there
   when there is one.
5. **Off forgets the yes.** Turning history off for any profile in Settings › AI browser deletes the person's yes (and
   drops Chrome's permission there, as today). The next search asks once again.
6. **When the AI uses it.** The tool description and the prompt rule say: only for a web page or site the person says
   they visited; never to find files, documents or emails on their computer or in their mail.

## Steps

1. Migration `491_b_chrome_history_yes.sql`; `chrome/history-yes.ts` (read, set, forget); account cleanup.
2. shared/src/api/chrome.ts: `all`, `allowedAll`, `permission`.
3. server/src/chrome/history.ts: `everyProfile` run option; one-window scheduling; store the yes; notes.
4. chat/browser-history.ts passes `everyProfile: true`; routes/chrome.ts forgets the yes when history goes off.
5. Extension: history.ts (`all` modes, no per-link yes in all mode), history-page.ts (two wordings), messages.ts (6 languages).
6. Tool description and HISTORY_RULE.
7. Tests: chrome-qa-run3, chrome-history, chrome-ext-history-consent; `chrome:bump minor`.

## Decisions

`docs/decisions/20261215-history-one-ask-all-profiles.md`, amending
[20261129-browser-history-search](../../decisions/20261129-browser-history-search.md).

## Risks

Migration number (491: highest B on dev 490). Protocol compatibility with shipped extensions (optional fields only).
A person-level yes is broader than one profile's: limited to Trina's own AI, the person's own profiles, and forgotten by
any profile's off switch.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-*.test.ts`, `tests/unit/remote-mcp-browser.test.ts`.

## Result

Built as planned. Migration 491 (component B's range; 713 was outside it). The extension's window has three wordings
(`profile`, `all`, `chrome`) and leaves out the "Chrome asks once more" line when the profile already holds Chrome's
permission. Decision: [20261215-history-one-ask-all-profiles](../../decisions/20261215-history-one-ask-all-profiles.md).
Chrome extension 0.17.0 (`chrome:bump minor`).
