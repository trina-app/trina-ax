-- min_compatible_reader: 1
-- Admin › Connected apps › CLI tools reads each tool's last run from the audit log (routes/team-cli.ts lastRun), again
-- every 2 s while a tool installs. audit_log has an index on `at` only (221 made one on (target, action) for its
-- backfill and dropped it again), so that read went through the whole log. With this index it is one lookup: rows of 
-- equal (target, action) are in rowid order, so "newest first, one row" needs no sort.
CREATE INDEX IF NOT EXISTS audit_log_target_action ON audit_log(target, action);
-- Additive only (reader 1): an index changes no reader.
