-- min_compatible_reader: 1
-- Component B: where a person's notices go (docs/decisions/20261210-slack-notices-and-send-cards.md, plan
-- docs/AGENTS/plan/20261209-2336-slack-first-5bc.md; server/src/integrations/slack/notices.ts). 485: origin/dev's highest
-- in B's range was 483 and #1321 takes 484.
--   notification_preferences.delivery: 'trina' (the default: push, desktop notice, sound and the number, as before) or
--     'slack' (a DM from the team's Slack app for each notice that would ring, while the person's Slack account is
--     linked; in Trina the notice stays as a quiet record). One place only. With the link gone it counts as 'trina'.
--   chat_people_messages.via: 'slack' for a people message written as a reply in a notice's Slack DM thread (shown as
--     "from Slack"); NULL: written in Trina.
-- Additive only (reader 1): an older build ignores both and sends every notice to Trina as before.
ALTER TABLE notification_preferences ADD COLUMN delivery TEXT NOT NULL DEFAULT 'trina' CHECK (delivery IN ('trina', 'slack'));
ALTER TABLE chat_people_messages ADD COLUMN via TEXT CHECK (via IS NULL OR via IN ('slack'));
