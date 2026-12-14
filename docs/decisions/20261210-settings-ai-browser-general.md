# Settings: AI 브라우저 in the main list, not 고급

- Date: 2026-12-10
- Status: accepted
- Supersedes: where [20261209-simple-member-ui](20261209-simple-member-ui.md) (Phase 1b) put the browser section: in the
  folded 고급 group
- Branch: fix/settings-ai-browser-general (plan: [docs/AGENTS/plan/20261210-1650-settings-ai-browser-general.md](../AGENTS/plan/20261210-1650-settings-ai-browser-general.md); the owner Dion, 2026-12-10)

- **Owner's call:** the AI browser setting (Settings › AI 브라우저: the desktop app's own browser, the person's Chrome,
  "Allow all websites") belongs with the everyday settings, not under 고급.
- **Rule:** the `browser` section is in Settings' main list (the one with no heading, 일반), right after 커넥터. Its
  address (`/settings/browser`), its content, when it shows (`browserTabShown`), and who sees it (not a guest, not a
  free-roam demo) are unchanged. On a phone it stays a part of 트리나에게 허용한 것, where its address opens. ⌘K and the
  dialog's search find it by the same words.
- **Tests:** web unit (Settings tabs), e2e Settings IA and the main list's screenshots.
- **Version impact:** patch.
