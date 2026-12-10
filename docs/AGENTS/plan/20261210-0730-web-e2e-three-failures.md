# Three web e2e tests that fail on dev
- Date (UTC): 2026-12-10 07:30
- Branch: `fix/web-e2e-three-failures`
- Status: done
- Where: web/test/e2e. Version impact: none (tests only)

## Plan
- guest-walkthrough S10: since #1227 a member invite page also starts in the browser's language, so the offer line
  (`invite-browser-language`) no longer shows for an English browser. The test's last step is stale: assert the page is
  English and has no offer line.
- thread-plus-trina-voice (:42, :47): pass on a fresh build of dev; the failure came from a stale `web/dist`. Verify 3x.

## Result
S10 test updated (member invite now English, no offer line). The two voice tests passed on a fresh `bun run build`; the failure on dev was a stale web/dist. 3x green.
