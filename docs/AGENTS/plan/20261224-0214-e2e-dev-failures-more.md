# Web e2e: the other specs that fail on a clean dev

- Date (UTC): 2026-12-24 02:14
- Branch: `fix/e2e-dev-failures-more`
- Status: done
- Where: web/test/e2e (and web/src only where the app regressed). Why: the full web e2e suite is not a required
  check, so specs drifted from changes made on purpose.
- Version impact: patch (seven small app fixes for regressions the specs found; no API or data change)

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

Full suite on clean dev 0ee66f9169: 2908 passed, 167 failed (chromium + webkit, four shards). On this branch: 3053
passed, 22 failed, and every one of those 22 is one #1571 fixes, a flaky-under-load test that passes alone, or one
fixed after that run (and rerun green).

Stale specs (the product moved on purpose; each change names its commit or decision next to it): about 60 spec files,
among them chat, share-existing-chat, preview-resize, guest-view, admin-home, settings-ia, find-work-files,
folder-access, folder-cards-always, plain-steps, google-signin-words, the phone-* specs, project-*, open-app,
drive-team-share, files-sharing-p1, auth, app, admin (tool rounds), artifact-sheet-data, media-preview-stage,
move-suggestions, room-leave-hide, system-console, team-skills, room-message-links. A11y audits measured during the
150 ms open animation (86207a2035): reduced motion, as other specs do.

Mock (web/test/mock/server.ts) brought in line with the server: GET /api/sync/folders, POST /api/files/names-taken,
Range on downloads (206), the Vercel CLI in the team CLI catalog, one requestId per skill-save card.

App regressions fixed:
- Phone message box: the text 6 px in from the round + (the 12-11 "one box" layout kept the computer's px-4.5):
  `Composer.tsx` pad and `ComposerShell.tsx` fieldPad take px-3 below md (QA TC-391).
- ModelPicker: the pill kept a stray `text-xs` under its `text-label` (type-scale).
- Team settings: the save bar stayed (and Save sent `recommendedTools` back) after a key save, because the list was
  compared by reference: `changesOf` compares lists and objects by value; `unsaved` uses it.
- Time zones: CITY.id had three cities, so "Waktu Indonesia Barat · Jakarta (UTC+7)"; every common zone in id, es, zh.
- MenuButton menus z-40, above the list panel's resize edge (z-30) a menu crosses in a narrow list.
- SectionEmpty shows on focus-within, so Tab from the section's "⋯" reaches its add button.
- The toast's "×N" count is no longer at 70 % opacity (contrast on the success toast).

Left as they are: chrome-link (needs `bun run build:native`), launcher tests in tests/unit (need the native
launcher's environment, fail the same on clean dev), mock `createGuestInvite` still lets a member make one (a spec
uses that to stand in for links made before the rule).
