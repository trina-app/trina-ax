# The extension on Windows and Linux: panel key, card choice words, honest engine and linking text, one language

- Date (UTC): 2026-12-01
- Branch: `fix/extension-winlinux-qa`
- Status: done
- Where: trina-ax `chrome-extension/` (build.ts, src/platform.ts new, popup.ts, pair.ts, panel-local.ts,
  local-messages.ts, messages.ts), `server/src/chat/open-questions.ts` + `server/src/chat/i18n.ts`, docs that name the
  key. Why: the extension and the chat's card answers (see docs/REPOSITORY-RULES.md)
- Version impact: patch, bug fixes; the extension goes 0.10.1 (dev) → 0.10.3 (#884 takes 0.10.2) (not sent to the store here)

## Goal

Windows and Linux QA of the extension (QA TC-9634, TC-9637..9640, 2026-12-01):
- TC-9634: Alt+Shift+T is Chrome's own "focus the toolbar" key on Windows and Linux, so Chrome dropped the suggested
  key and the side panel had none.
- TC-9637: "Apply to all profiles" on a site card showed the raw word `all_profiles` as the person's message.
- TC-9638: the panel's Claude Code / Codex told a Windows or Linux person to "Install the desktop app for Mac", also with
  the Windows app open.
- TC-9639: the popup promised linking from the desktop app on Windows, whose app registers no native helper.
- TC-9640: one flow in two languages (popup in the team page's language, the "connected" page in the browser's).

## Scope

In:
- The key per system: Ctrl+Shift+Y on Windows and Linux, Alt+Shift+T on a Mac (src/platform.ts PANEL_SHORTCUT). The
  linked popup shows the key Chrome really assigned (chrome.commands.getAll), or where to pick one.
- Every site-card choice has words (decisionWords gets all_profiles); a test ties the words to the API's choices, so a
  new choice cannot show raw again. The message then counts as a card choice ("Chose …"), not typed words.
- No desktop app answering on Windows or Linux: "Only on a Mac for now" (the existing text), never the Mac install steps;
  the engine line says "this computer".
- The popup's desktop-app linking hint only on a Mac and Linux.
- Language: before linking the popup speaks the team page's language only when the page in front is the team (not any
  site); the pair page's "connected" screen waits for the team's hello and speaks the person's language.

Out: Windows app-led linking (registry native host), the store upload, Chrome's own prompts (Chrome's language).

## Steps

1. Server words + test; extension platform.ts, build.ts, popup, pair page, panel-local.
2. Tests (tests/unit/chrome-ext-winlinux-qa.test.ts, the extension and open-questions tests), docs naming the key,
   chrome:bump patch, changes/ note.

## Decisions

none (fixes inside docs/decisions/20261129-chrome-side-panel.md and 20261130-browser-all-profiles.md).

## Risks

A person who set their own key keeps it (Chrome keeps a chosen key across updates). Ctrl+Shift+Y may be taken by
another extension: the popup then says where to pick one.

## Tests

`tests/unit/chrome-ext-winlinux-qa.test.ts`, chrome-ext-*, b-open-questions.

## Result

Built as planned.
