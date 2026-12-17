# The all-profiles switch in Settings is the one question's Always allow, on and off

- Date: 2026-12-18
- Status: accepted
- Supersedes: in [20261217-chrome-ext-one-prompt](20261217-chrome-ext-one-prompt.md) "Rule, Trina's one question", the
  part where only the card's Always allow sets `user_chrome_everything` and Settings › AI browser only turns it off; the
  Settings switch of [20261130-browser-all-profiles](20261130-browser-all-profiles.md) ("Don't ask for sites in any
  profile", sites only)
- Branch: fix/chrome-ext-consent-wording (the owner, 2026-12-18, on PR #1531: the switch should be "카드와 똑같이")

- **Ask:** after #1530 the card's Always allow covered every site, the history and the AI apps connected to Trina AX,
  but the Settings switch "모든 프로필에서 사이트 묻지 않기" turned on sites alone (the history yes and the record for the
  AI apps stayed off), while turning it off cleared the AI apps' record. The QA walk found the switch did not say what
  the card says, and could not, because it did something else.
- **Rule:** Settings › AI browser's switch above the profiles, now "Allow all sites and history in every profile" /
  "모든 프로필에서 모든 사이트·방문 기록 허용", does exactly what the card's Always allow does. On: the person's
  all-profiles row (`user_chrome_all_profiles`), the history yes for all profiles (`user_chrome_history_yes`) and the
  record that covers the AI apps connected to Trina AX (`user_chrome_everything`, via `settings`): Trina's AI, MCP apps
  and the helper program's apps on the computer use every site in all the person's profiles, now and later, and search
  the history. Off: all three go. Each is audited (`ai.always_allow`, `via: settings`). Unchanged: a profile limited to
  its own list stays limited (`linkAllowsAll`; the helper is not told `everything` there); a profile whose history
  switch is off is never searched (`history_off`), and turning it off still forgets the history yes and the record for
  all profiles (20261215-history-one-ask-all-profiles), so the next search elsewhere asks once again; banking, payment
  and crypto sites still get their own card; on only while the team allows all sites (403 otherwise; off always works).
- **What the switch reads (review of #1531):** on only while all three hold; `GET /api/chrome/links` also says `sites`
  (the all-sites row alone, which the profiles follow). Turning one profile's history off takes the history yes and the
  AI apps' record away, so the switch then reads off while every site still holds, with one line under it ("Only all
  sites are allowed now. Turn the switch on to add the history and your connected AI apps."); pressing it sets all three
  again, and that profile's history stays off. The three writes go in one transaction here and on the card paths, and
  the person's open profiles hear the change (`consent`) at once.
- **Why:** one yes in two places has to mean one thing; otherwise the switch shows "on" while the AI apps are not
  covered, and the person cannot tell from Settings what they gave.
- **Words:** the switch's lines say "the chat's Always allow", all sites and history, Trina's AI and the connected Claude
  Code and Codex, banks still ask (all six locales).
- **Tests:** `tests/unit/chrome-all-profiles.test.ts` (on sets all three and the helper hears `everything`; off clears all
  three; a list-limited profile is not widened; a history-off profile stays off), `tests/unit/remote-mcp-browser.test.ts`
  (after the switch, an MCP app's history search goes with `all: 'yes'` and skips a history-off profile),
  `web/test/unit/chrome-link.test.tsx`.
- **Version impact:** server minor (a visible change of what a Settings switch does; no schema change, `via` gains
  `settings`); extension 0.18.1 for its words.
