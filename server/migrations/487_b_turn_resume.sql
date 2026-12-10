-- min_compatible_reader: 1
-- An answer a server stop cut off goes on by itself after the restart (server/src/chat/restart-resume.ts,
-- docs/decisions/20261210-answers-survive-updates.md).
--   turns.cut_activity_at: the answer's last sign of life before a stop the server did not see (a crash, a power loss):
--     start-up recovery writes it from the answer's last save, so "cut off in the last 6 hours" counts from the work,
--     not from the next start (a Mac off from Friday to Monday resumes nothing). NULL: ended_at is the stop.
--   turns.resume_tried_at: when a resume pass looked at this cut-off answer (continued or left for the Continue button): a later
--     pass (the launcher back again) never looks at it again.
-- Additive only (reader 1): an older build never reads them.
ALTER TABLE turns ADD COLUMN cut_activity_at TEXT;
ALTER TABLE turns ADD COLUMN resume_tried_at TEXT;
