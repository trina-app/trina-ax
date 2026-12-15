# History search: at most one window per answer

- Date (UTC): 2026-12-15 12:44
- Branch: `fix/history-one-window-per-answer`
- Status: done
- Where: server/src/chrome/history.ts, server/src/chat/browser-history.ts, server/src/chat/turn.ts, chrome-extension/src/messages.ts, web/src/i18n.
  Why: QA on qa.trina.app after #1511 (3 profiles, none with Chrome's permission): one all-profiles window, then the AI
  named each remaining profile in a new call and each opened the short Chrome window: 3 windows for one question.
- Version impact: server patch (fixes #1511's one-window promise, wording); Chrome extension patch (window wording only).

## Goal

The owner's ask was "too many windows". #1511 limited windows per search call, not per answer: the AI can call again
per profile. Fix the root: at most one window of any kind per answer (turn), across all its history calls.

## Steps

1. Per turn: `TurnExec.historyWindowShown` (like `historyDenied`). `runHistorySearch` gets `window?: { shown: boolean }`;
   once a window opened (the extension's `history.asking`) no later call in that turn asks: it searches only what can
   be searched quietly.
2. Skipped profiles: one note that says why (Chrome has not allowed history in that profile yet, or one question per
   answer) and tells the AI not to call again per profile unless the user asks; the person can allow it later there.
3. Window wording (6 languages): drop "only once" (the button is Always allow); say Chrome may ask in a profile only
   once per window; shorter.
4. Settings › AI browser row text: one yes for all profiles, not "the browser asks the first time" per profile.
5. Tests: chrome-qa-run3 (several calls in one turn: one window), chrome-history.

## Decisions

Amend `docs/decisions/20261215-history-one-ask-all-profiles.md` with a new file
`docs/decisions/20261215-history-one-window-per-answer.md`.

## Risks

MCP apps have no turn: their per-call rule stays. No migration.

## Tests

- `bun run typecheck`, `bun run check:prepush` (incl. `check:docs`, `check:i18n`, `chrome:check`).
- `tests/unit/chrome-qa-run3.test.ts`: "one window per answer" (three calls in one answer, the later ones naming a
  profile: one window; the next answer may ask again) and "two calls of one answer at the same time: one window"
  (the cap is taken when a profile is picked to ask in, and given back when no window opened).
- `tests/unit/chrome-*.test.ts` (extension wording, protocol snapshot 0.17.1), `tests/unit/remote-mcp-browser.test.ts`
  (MCP apps keep the per-call rule), `tests/unit/i18n-*.test.ts` (Settings › AI browser row in 6 languages).

## Result

Built as planned. The window is counted when the extension says it opened (`history.asking`), so a call that asks but
finds the profile ready opens none and counts none. Extension 0.17.0 was never released: 0.17.1 replaces it.
Decision: [20261215-history-one-window-per-answer](../../decisions/20261215-history-one-window-per-answer.md).
