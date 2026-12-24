# Web e2e: the other specs that fail on a clean dev

- Date (UTC): 2026-12-24 02:14
- Branch: `fix/e2e-dev-failures-more`
- Status: in progress
- Where: web/test/e2e (and web/src only where the app regressed). Why: the full web e2e suite is not a required
  check, so specs drifted from changes made on purpose.
- Version impact: none unless an app regression is fixed (then patch), stated in the PR

## Goal

After #1571 (the first set), the rest of the web e2e suite passes on a clean `origin/dev`, each spec for the right
reason: a spec the product moved away from on purpose follows the product (the commit or decision named next to it);
a real regression is fixed in the app.

## Scope

In:
- The four seen while making #1571: chat.spec (edit the question: the file's place in words, QA TC-8922; the confirm
  became a notice line, bd612601c5), preview-resize, share-existing-chat ×4 (채팅/대화 wording, 391637631f), guest-view
  (a removed guest's sign-in page).
- Every other spec the full suite (chromium and webkit, `bun run build` + `prepare:hwp`) fails on a clean dev at
  0ee66f9169.

Out: specs #1571 already fixes (guest-invite, credentials, connectors, welcome-tools, admin-app-connectors a11y,
thread-resize, thread-plus-trina). No spec is skipped or deleted to go green; a failure not understood is listed in
the PR, not hidden.

## Steps

1. Full suite on a clean dev, in four shards; list every failure.
2. For each: the change behind it (git log -S, the decision file); stale → the spec follows, regression → the app.
3. typecheck, check:prepush, the changed specs again.

## Decisions

None new.

## Result

(filled in at the end)
