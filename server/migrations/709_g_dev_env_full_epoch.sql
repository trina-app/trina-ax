-- Dev environment Full internet follows the team's "allow all sites" policy when it is read
-- (docs/decisions/20261207-devenv-net-one-card.md): a row counts only while its epoch is the policy's current epoch
-- (settings key web.allowAllEpoch, raised each time an admin turns the policy off; server/src/tools/web-allow-all.ts).
-- Existing rows take the current epoch, so a person who has Full on keeps it (a DEFAULT 0 alone would turn it off on a
-- team whose epoch is above 0). Additive only: an older build ignores the column.
-- A team whose policy is off NOW (browserAllowAll or webAllowAll saved false): a row on there is turned off and
-- audited, so turning the policy on later does not give Full to someone who never turned it on again.
ALTER TABLE dev_env_user_net ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0;
UPDATE dev_env_user_net SET epoch = COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'web.allowAllEpoch'), 0);
INSERT INTO audit_log (actor_id, action, target, detail, at)
  SELECT NULL, 'dev_env.full_off', user_id, '{"via":"policy","migration":709}', strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM dev_env_user_net
  WHERE full_internet = 1 AND EXISTS (SELECT 1 FROM settings WHERE key IN ('browserAllowAll', 'webAllowAll') AND value = 'false');
UPDATE dev_env_user_net SET full_internet = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE full_internet = 1 AND EXISTS (SELECT 1 FROM settings WHERE key IN ('browserAllowAll', 'webAllowAll') AND value = 'false');
