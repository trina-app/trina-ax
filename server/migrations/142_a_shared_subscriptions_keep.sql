-- Subscription sharing (credentials.sharedSubscriptions) was ON when the setting was absent; from this build an absent
-- setting is OFF for new teams (docs/decisions/20261206-api-key-first-default.md). A team that already exists keeps
-- what it had: where people exist and nothing was saved, save ON. A fresh database runs this before anyone exists and
-- saves nothing, so it gets the new default. A saved choice (on, off or anything else) is never touched.
INSERT OR IGNORE INTO settings (key, value) SELECT 'credentials.sharedSubscriptions', 'true' WHERE EXISTS (SELECT 1 FROM users);
