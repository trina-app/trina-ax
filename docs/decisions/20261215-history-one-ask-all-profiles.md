# History search asks once for all of the person's browser profiles, and the yes is kept

- Date: 2026-12-15
- Status: accepted
- Supersedes: the per-profile ask of [The AI finds pages in the person's own browser history](20261129-browser-history-search.md)
  ("Rule, the permission"), for Trina's own AI only
- Branch: fix/history-one-ask-all-profiles (the owner, 2026-12-15, with a screenshot of a window per profile: "모든
  프로필에서 모두 허용할지를 띄워 항상 허용할지"; plan
  [20261215-1037-history-one-ask-all-profiles](../AGENTS/plan/20261215-1037-history-one-ask-all-profiles.md))

- **Ask:** the owner has many Chrome profiles. One search with no profile named opened "AI가 이 프로필의 방문 기록을
  찾아봐도 될까요?" in every profile without a yes, one after the other, each followed by Chrome's own prompt.
- **Rule, one yes for all:** for Trina's own AI (chat/browser-history.ts), the window asks once for **every** browser
  profile of the person, linked now or later, and its button is **Always allow**. The yes is kept on the server per
  person (`user_chrome_history_yes`, migration 491), not in the extension: no other profile shows its own window for it.
  The search frame says which (`all: 'ask' | 'yes'`), the extension answers `allowedAll` when that window's Allow was
  pressed, and on `needed` says whether Chrome's own permission is there (`permission`). A per-link yes kept before does
  not stand in for the person's yes (the first search after this change asks once).
- **Rule, at most one window per search:** no profile named and several open, all are searched quietly first; then at
  most one window opens. Without the yes: in a profile that already holds Chrome's permission (the click is the only
  step: `permissions.request` for a permission the profile holds resolves at once, with no Chrome prompt), else the one
  the person is at, else the first. After its yes the other profiles that hold Chrome's permission are searched at once,
  quietly. A no holds for every profile for the rest of that answer.
- **Rule, profiles without Chrome's permission:** Chrome's optional-permission prompt needs a click inside that profile;
  nothing skips it (no API grants an optional permission across profiles, and a click in another profile is not a
  gesture there). So with the yes kept: the profiles that hold Chrome's permission are searched with no window; the rest
  are named in the tool answer ("search it by `profile`; the browser asks once there"). Only when no profile could be
  searched, or the AI names such a profile, one short window opens there that only leads to Chrome's prompt ("Chrome
  needs your OK in this profile too", one button). Never the full ask again.
- **Rule, off:** turning history search off for any profile in Settings › AI browser deletes the person's yes (and drops
  Chrome's permission in that profile, as before). The next search asks once again. An Allow pressed on a window that
  was open while they turned it off is not kept (the server checks the switches again before keeping the yes).
- **Rule, the last profile:** the yes goes when the person's last linked profile is unlinked (Disconnect, revoked,
  signed out everywhere, or unused too long): a profile linked later, perhaps holding Chrome's permission from long ago,
  asks again instead of being searched without a word.
- **Rule, one yes per window:** a window answers only searches that need the same yes (the same link and the same
  words). A search for Trina's AI (all profiles) and one of an MCP app (this profile only) on the same profile never
  share a window: the second waits and gets its own. Only an Allow on the all-profiles window is kept as that yes. When the
  time runs out while it waits, the extension says so (`waited`) and the AI is told another question was open there,
  not that the person left its window unanswered.
- **Rule, which profiles count:** every linked Chrome profile counts for "the last profile", also one the desktop app
  linked (`app_profile`: a real Chrome profile with the extension, searched like any other). The desktop app's own
  browser next to the chat is never a link row and never counts.
- **Rule, who:** only Trina's own AI, only the person's own profiles. The person's MCP apps keep each profile's own yes
  (`all` absent), now also with at most one window per search; the AI apps on this computer keep theirs (local.ts). The
  yes is not gated on the team's "Always allow" switch: it is the person's consent to read their own history, not an
  action the AI takes for them.
- **Rule, when the AI uses it:** the tool description and the prompt rule say it is only for a web page or site the
  person says they visited; never to find files, documents, photos or emails on the computer, in folders or in mail
  (the owner's screenshot: the AI searched the history when asked for an email).
- **Tests:** `tests/unit/chrome-qa-run3.test.ts` (one yes for all), `tests/unit/chrome-history.test.ts`,
  `tests/unit/chrome-ext-history-consent.test.ts` (`all` modes).
- **Version impact:** server minor (a new kept yes, a migration, new window wording); Chrome extension minor
  (0.16.31 → 0.17.0: new window wording and optional protocol fields; older extensions ignore them and ask per profile).
