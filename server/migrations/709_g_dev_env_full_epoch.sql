-- Dev environment Full internet follows the team's "allow all sites" policy when it is read
-- (docs/decisions/20261207-devenv-net-one-card.md): a row counts only while its epoch is the policy's current epoch
-- (settings key web.allowAllEpoch, raised each time an admin turns the policy off; server/src/tools/web-allow-all.ts).
-- Existing rows take the current epoch, so a person who has Full on keeps it (a DEFAULT 0 alone would turn it off on a
-- team whose epoch is above 0). Additive only: an older build ignores the column.
ALTER TABLE dev_env_user_net ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0;
UPDATE dev_env_user_net SET epoch = COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'web.allowAllEpoch'), 0);
