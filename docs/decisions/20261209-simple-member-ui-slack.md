# Slack-first: Trina meets teams in Slack (notices, cards, buttons, a project's channel, Slack files); Teams later

- Date: 2026-12-09
- Status: proposed (accepted when Phase 1a of the plan merges; that PR changes this line)
- Supersedes: none (adds to the Slack connector of docs/SLACK.md; the "answer it in the app" line for cards in its
  "Limits" changes when (d) ships)
- Branch: plan/simple-member-ui (plan: [docs/AGENTS/plan/20261209-0655-simple-member-ui.md](../AGENTS/plan/20261209-0655-simple-member-ui.md), Phase 5 and Phase 2 item 7; the owner Dion, 2026-12-09)

- **Ask:** "슬랙이 훨씬 많아". The teams we sell to work in Slack; Trina should meet them there. Microsoft Teams later,
  out of scope now.
- **Rule, notices:** each person chooses where alerts go, **Trina에서** (default) or **슬랙 DM으로** (shown only with a
  linked Slack account), one place only, so nothing arrives twice; the 알림 list keeps the rows as a record. A reply in
  a notice's DM thread to a shared-chat mention posts there **as a people message** (never to Trina), to a 프로젝트 대화
  mention as a room message, **as the linked person**, through the same gate as in the app
  ([20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md)). A confidential chat's notice says only "알림이 있어요" and a link. The link ending falls back to
  Trina at once.
- **Rule, `teamChat`:** a team with Slack connected defaults to `hidden`.
- **Rule, sharing:** 슬랙에 보내기 posts an answer or a file to a channel the bot and the person share, as a rich card
  (`files:write` for files), after the existing pre-post check (every active member must be able to read what it used,
  else the notice with Post anyway); Slack Connect channels are refused; **sharing in Slack never changes who can open
  the file in Trina**.
- **Rule, cards:** a card a turn asked from Slack waits for is sent to the asker only (ephemeral or their DM) with its
  buttons; a press is bound to that request and that linked person and answers the card through the same route as the
  app, so Always allow and every card rule are unchanged.
- **Rule, a project's channel:** a project editor in the channel links it; **members are never synced**, the drift is
  shown as counts; Slack Connect channels are refused; Trina reads it only when asked (bot and asker both in it) and
  never posts on her own. The project page shows "연결된 슬랙 채널 · 열기" in place of 프로젝트 대화's preview.
- **Rule, Slack files:** `files:read`, only files in a conversation Trina may read for the asker, read in real time and
  not stored outside the turn's session; the read counts as other people's words and a `slack` read source.
- **Rule, listing:** every new scope goes into the official app's manifest and docs/SLACK.md "Scopes" before the
  Marketplace submission; once listed, the operator sets `MYCEL_SLACK_OFFICIAL_LISTED=1`, which lifts the 15-message
  reads the server keeps while Slack limits unlisted apps.
- **Cut:** mirroring a shared chat to a Slack thread (two copies of one talk, two audiences).
- **Why:** the asking, linking, reading and posting already run as the asker with checks (docs/SLACK.md); what is
  missing is what makes Slack the place people live in: notices, sharing, approvals and a project's channel.
- **Data:** `485_b_notice_delivery.sql` (`notification_preferences.delivery`), `370_c_slack_first.sql`
  (`slack_notice_threads`, `slack_project_channels`), numbers re-checked when each PR opens; both Slack tables go with
  the workspace's data when the app is removed.
- **Tests:** in the plan, per item, with `tests/security/slack-notice-reply.test.ts`,
  `tests/security/slack-share-card.test.ts`, `tests/security/slack-card-buttons.test.ts`,
  `tests/security/slack-project-channel.test.ts`, `tests/security/slack-file-read.test.ts` on the fake Slack.
- **Version impact:** minor per item (new features; additive migrations).
