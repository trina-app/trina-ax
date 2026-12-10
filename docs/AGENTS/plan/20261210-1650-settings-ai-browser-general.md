# Settings: AI 브라우저 moves from 고급 to the main list (일반)

- Date (UTC): 2026-12-10 16:50
- Branch: `fix/settings-ai-browser-general`
- Status: done
- Where: web/src/pages/settingsTabs.ts, tests, docs. Why: the owner wants the AI browser setting out of 고급 (see
  docs/REPOSITORY-RULES.md)
- Version impact: patch (one Settings row moves; nothing else changes)

## Goal

Settings › AI 브라우저 (`settings.browser`, tab `browser`) moves from the folded 고급 group to Settings' main list, the
one without a heading (the owner calls it 일반), right after 커넥터. Same section, same address (`/settings/browser`),
same rule for when it shows (`browserTabShown`), still not a guest's or a free-roam demo's. On a phone it stays a part of
트리나에게 허용한 것 (PHONE_FOLDED): its old address opens there as before. ⌘K and the dialog's search find it by the same
words. `/settings/browser` opens the main list's row, so 고급 no longer opens for it.

## Scope

In: the tab's group; unit and e2e tests that list the groups; docs/ASKS.md (it named "Settings › 고급 › AI browser");
`changes/settings-ai-browser-general.md`; screenshots of the main list at 1440 and 390, light and dark.

Also (coordinator, same PR): the who-sees dialog (ChatShareDialog) loses its 닫기 button beside ✕ and Esc, and its title
wraps to two lines instead of "…" at 390; `changes/share-dialog-one-close.md`; unit chat-share-dialog and e2e
share-chat-people follow.

Out: the AI app map (it does not name where the browser setting is: no pin change); the section's content.

## Tests

`bun run check:prepush`, `bun run test:web`, the settings e2e (Bun 1.3.12).

## Result

- `browser` is in Settings' main list after 커넥터; `/settings/browser` opens it with 고급 folded; a phone keeps it a
  part of 트리나에게 허용한 것. Unit browser-settings, e2e browser-settings and settings-ia follow; docs/ASKS.md.
- The who-sees dialog: no 닫기 beside ✕/Esc, its title on up to two lines; unit chat-share-dialog, e2e share-chat-people.
- phone-settings-rows' two copy-link checks expect `/settings/about` (the team address link since #1338).
