# The Chrome extension asks Chrome's permissions once, at install, in every profile

- Date (UTC): 2026-12-17 11:33
- Branch: `fix/chrome-ext-one-prompt`
- Status: done
- Where: `chrome-extension/` (manifest, popup, pairing, history window), its store text and docs. Why: the owner,
  2026-12-17: "프로필이 여러개라 그런가? 너무 허용해줘야할게 많아. aside에서는 한번 해주면 끝이었는데. 그리고 히스토리
  보는것도 프로필마다 해줘야하고."
- Version impact: extension minor (0.17.1 → 0.18.0): a new required host permission with no new install line, the
  one question, new protocol fields. Server minor: a new card answer
  (`everything`) and search field (`sites`), both ignored by older clients.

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

- Added after the owner's second message (12-17, "모든 프로필에서 모든 사이트 허용 / 모든 프로필에서 모든 히스토리 허용 …
  버튼도 너무 많아질거"): Trina's own asks become one question for sites and history in every profile. The chat's site
  card offers Allow once / Always allow / Don't allow where it offered all sites before; the history window says sites
  too; either Always allow keeps both person rows.

Out: the Connect step itself where no desktop app is on the computer (see Decisions), the person's MCP apps' and the
standalone AI apps' per-profile asks.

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

Changed twice after review and the owner's decisions (12-17): the update must turn nobody's extension off, so the
required permissions show exactly 0.17.1's install lines (host access added, no line of its own; identity removed),
and history and sessions stay optional (Chrome asks once per profile, right after the person's Always allow). Trina's
one question covers every site and the history (where it is on) in all profiles, for Trina's AI and the AI apps
connected to Trina AX (MCP, and the helper program through a new `consent` frame). Decision
docs/decisions/20261217-chrome-ext-one-prompt.md; PR #1530.
