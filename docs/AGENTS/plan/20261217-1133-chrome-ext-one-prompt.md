# The Chrome extension asks Chrome's permissions once, at install, in every profile

- Date (UTC): 2026-12-17 11:33
- Branch: `fix/chrome-ext-one-prompt`
- Status: in progress
- Where: `chrome-extension/` (manifest, popup, pairing, history window), its store text and docs. Why: the owner,
  2026-12-17: "프로필이 여러개라 그런가? 너무 허용해줘야할게 많아. aside에서는 한번 해주면 끝이었는데. 그리고 히스토리
  보는것도 프로필마다 해줘야하고."
- Version impact: extension minor (0.17.1 → 0.18.0): new required permissions (Chrome turns the extension off on
  update until the person accepts, docs/RELEASE-CI.md section 16 "어느 자리"). Server and app: none.

## Goal

Aside asks once, at install, and is done. Trina AX asks Chrome again after install: at Connect (the team address and
the profile's email) and at the first history search (history, in every profile). After this change Chrome asks once
per profile, in its install dialog, and never again.

## Scope

In:
- Measure every prompt, Chrome dialog, window and click from install to the AI reading a page and searching history,
  first profile and each further profile, before and after (Chrome for Testing, throwaway profiles).
- Manifest: `history`, `sessions`, `identity.email` move to `permissions`; `https://*/*`, `http://localhost/*`,
  `http://127.0.0.1/*` move to `host_permissions`. No optional permissions left.
- Remove the runtime `chrome.permissions.request` paths: Connect (popup, the worker's "want"/denied handling,
  `permissions.onAdded`), the history window's Chrome step and its "Chrome needs your OK in this profile too" mode,
  `permissions.remove` calls that a required permission refuses. Turning history off keeps working by the stored switch.
- The per-link history yes no longer infers an old yes from Chrome's permission (it is always held now).
- Keep Trina's own one history ask for all profiles (consent to Trina's AI, kept on the server), unless the measure
  shows it redundant.
- Store justification text, new decision file superseding the optional-permission rules, changes/ note, extension
  version bump and protocol fixture, unit and e2e tests that assumed optional permissions.

Out: the Connect step itself where no desktop app is on the computer (see Decisions), server changes, Trina's own
per-site cards.

## Steps

1. Plan (this commit).
2. Measure 0.17.1 (counts, screenshots in the scratchpad).
3. Manifest + code + tests.
4. Decision file, store text, changes note, `bun run chrome:bump minor`.
5. typecheck, extension unit tests, check:prepush on Bun 1.3.12; walk the build in Chrome for Testing (two fresh
   profiles, one update from 0.17.1).

## Decisions

`docs/decisions/20261217-chrome-ext-one-prompt.md`, superseding "Rule, the permission" of
[20261129-browser-history-search](../../decisions/20261129-browser-history-search.md), "Rule, profiles without Chrome's
permission" of [20261215-history-one-ask-all-profiles](../../decisions/20261215-history-one-ask-all-profiles.md) and
the optional host permission of the in-profile Connect.

## Risks

- Update: Chrome turns the extension off for every installed profile whose granted permissions do not already cover the
  new warnings, until the person accepts. Measured and reported.
- Store review of `history` and `identity.email` as required permissions: justification text updated.
- Security: no new reach for the AI (debugger already gives "Read and change all your data on all websites"); history
  stays behind Trina's own yes and the per-profile switch.

## Tests

`bun run typecheck`, `tests/unit/chrome-ext-*.test.ts`, `bun run check:prepush` (Bun 1.3.12), the extension e2e that
cover Connect and history.

## Result

(filled in at the end)
