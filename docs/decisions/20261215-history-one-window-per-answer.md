# History search shows at most one window per answer

- Date: 2026-12-15
- Status: accepted
- Supersedes: "Rule, at most one window per search" of
  [History search asks once for all of the person's browser profiles](20261215-history-one-ask-all-profiles.md)
  (per call, for Trina's own AI)
- Branch: fix/history-one-window-per-answer (QA on qa.trina.app after #1511; plan
  [20261215-1244-history-one-window-per-answer](../AGENTS/plan/20261215-1244-history-one-window-per-answer.md))

- **Ask:** with three profiles and none holding Chrome's permission, one question still showed three windows: the
  all-profiles window, then the AI called `search_browser_history` again naming each remaining profile, and each call
  opened the short "Chrome needs your OK in this profile too" window. The owner's whole ask was "too many windows".
- **Rule:** at most ONE window of any kind (the all-profiles ask or Chrome's short one) per answer, across all the
  answer's history calls (server side, per turn: `TurnExec.historyWindow`, set when the extension says its window
  opened). After it, later calls in that answer search only the profiles that can be searched without asking, even
  when the AI names a profile. The next answer may show one window again.
- **Rule, the tool answer:** a skipped profile is named with why (Chrome has not allowed history in that profile yet,
  or history search is not allowed there yet; "and only one question is shown per answer" once a window was shown), and
  the AI is told not to call again for it in this answer unless the user asks; the person can allow it there later. No
  more "search one of them by `profile`", which invited the per-profile calls.
- **Rule, words:** the all-profiles window says "if you allow it, your other profiles will not ask again" (no "only
  once": the button is Always allow), and says Chrome's own question once in a short note (in a profile Chrome has not
  allowed yet, Chrome asks once). Settings › AI browser's row says the yes is given once for all profiles, and that off
  stops it in that profile and asks again next time.
- **Left as is:** the person's MCP apps have no answer to count in: their rule stays per call.
- **Tests:** `tests/unit/chrome-qa-run3.test.ts` ("one window per answer").
- **Version impact:** server patch (fixes the promise of #1511; wording); Chrome extension patch 0.17.0 → 0.17.1
  (window wording only).
