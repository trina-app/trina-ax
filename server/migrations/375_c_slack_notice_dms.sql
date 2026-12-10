-- min_compatible_reader: 1
-- Component C: notices sent as a Slack DM (docs/decisions/20261210-slack-notices-and-send-cards.md, docs/SLACK.md
-- "Notices in Slack"; server/src/integrations/slack/notices.ts). 375: origin/dev's highest in C's range is 371 and open
-- PRs take 372 to 374.
--   slack_notice_dms: one row per notice that goes to a person's Slack DM instead of ringing in Trina. Ids only, never a
--     notice's words: `source` and `notice_id` name the notice row (chat_message_notices / chat_people_notices: 'chat';
--     room_notices: 'room'); `user_id` its person; `team_id`, `channel_id` and `ts` the DM message once sent (a reply in
--     its thread is looked up by them); `state` pending (to send), sent, failed (Slack refused: the notice rings in
--     Trina again), skipped (the link ended or the notice no longer holds before it went) or merged (a later notice of
--     the same chat or room in the same unread run: no DM of its own, it goes with the run's one DM and comes back to
--     Trina with it). `place` is that chat's or room's id. Rows done with are swept after the Slack requests' 7 days.
--     Deleted with the workspace's other Slack data when the app is removed (SlackConnector.SLACK_DATA_TABLES), and with
--     the person.
CREATE TABLE slack_notice_dms (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('chat', 'room')),
  notice_id TEXT NOT NULL,
  place TEXT NOT NULL,
  team_id TEXT,
  channel_id TEXT,
  ts TEXT,
  state TEXT NOT NULL CHECK (state IN ('pending', 'sent', 'failed', 'skipped', 'merged')),
  attempts INTEGER NOT NULL DEFAULT 0,
  not_before TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  UNIQUE (source, notice_id)
);
CREATE INDEX slack_notice_dms_pending ON slack_notice_dms(state, created_at);
CREATE INDEX slack_notice_dms_thread ON slack_notice_dms(team_id, channel_id, ts);
CREATE INDEX slack_notice_dms_place ON slack_notice_dms(user_id, place, state);
