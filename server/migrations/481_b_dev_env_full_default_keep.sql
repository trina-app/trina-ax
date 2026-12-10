-- "AI command internet: all sites" (dev-env Full internet) is ON for a person with no saved choice from this build
-- (setting devEnv.fullDefault absent = on; docs/decisions/20261207-devenv-full-default-new-teams.md). A team that
-- already exists keeps what it had: where people exist and nothing was saved, save OFF. A fresh database runs this
-- before anyone exists and saves nothing, so a team set up after the update starts on. Nobody's switch changes.
INSERT OR IGNORE INTO settings (key, value) SELECT 'devEnv.fullDefault', 'false' WHERE EXISTS (SELECT 1 FROM users);
