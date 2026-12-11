# Web e2e: eight stale tests of the browser connection screens and My setup follow the current product

- Date (UTC): 2026-12-11 05:26
- Branch: `fix/e2e-connection-screen-values`
- Status: done
- Where: `web/test/e2e/`. Why: the web e2e specs of the screens they test (docs/REPOSITORY-RULES.md)
- Version impact: none (test-only; no product code, no user-visible change)

## Goal

Eight web e2e tests fail on `dev` whatever PR is merged (Feature map run 48709089205, and locally on b461d48347). Each
asserts what a screen did before a later, intended change; the specs were not updated with it. Bring them to the
current intended behaviour without weakening what they check.

## Scope

In (each reproduced locally on fresh `origin/dev`):

1. `chrome-link.spec.ts:177` /connect-chrome Connect: the pair request also carries this browser profile's `profileTag`
   (docs/decisions/20261130-browser-relink-and-phone.md). The test checks the challenge and that the tag is a valid one,
   the one this profile keeps in its storage.
2. `chrome-link.spec.ts:194` /connect-chrome Cancel: goes to `/connect-chrome/done#cancelled` (the extension closes the
   tab; QA run 2, ConnectChrome.tsx), not Home.
3. `chrome-connect-all.spec.ts:51` (ko, en) Connect all, then the extension is added: since
   docs/decisions/20261205-chrome-install-connects-itself.md the extension links itself and the page does not open
   the profile a second time; the page connects only an older extension, 20 s after it arrived without a link. The
   test covers both: a self-linked profile (no second Connect, the row leaves "This computer") and an older extension
   (the second Connect after the fallback time, with the page clock moved on).
4. `my-setup-card.spec.ts:61, :114, :155` at 390: the "files from this computer" row is not shown at phone width
   (launch walk P11, 56b36fd79b).
5. `my-setup-card.spec.ts:114` (both widths): Settings › Profile's button reads "Show the welcome tour again", is
   there any time and opens Home with the card (QA #75, 1a7c916a51). The mock server did not know `PATCH
   /api/me/welcome { again }` (the button failed with a network toast): it now brings back the card it has.

Out: the other failing specs of issue #1252 (these eight are among its 156) (different causes, owned by the developer); issue #49.

## Steps

1. Update the three specs as above, and the mock's `again`.
2. Run them twice locally, plus `bun run typecheck` and `bun run check:prepush`.

## Decisions

None (the tests follow existing decisions linked above).

## Risks

Test-only. The fallback case moves the page clock: each check that nothing happened first waits for the read the last tick started (else it could pass before the page acted).

## Tests

`cd web && bunx playwright test --project=chromium test/e2e/chrome-link.spec.ts test/e2e/chrome-connect-all.spec.ts test/e2e/my-setup-card.spec.ts`

## Result

The eight tests and the new "older extension" case pass on fresh `origin/dev` (two runs each of the three specs:
23 passed, 23 passed). No product code changed.
