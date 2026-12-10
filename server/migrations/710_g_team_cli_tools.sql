-- min_compatible_reader: 1
-- Team CLI tools (docs/AGENTS/plan/20261210-1714-team-cli-tools.md, server/src/devenv/team-cli/): one row per catalog
-- tool an owner or admin added for the team, installed on the team server.
--   catalog_id: one of the catalog's tools (server/src/devenv/team-cli/catalog.ts); a team has each at most once.
--   version: the exact version installed (the catalog's pin when it was installed).
--   integration_id: the team connection that holds the tool's token (sealed in integrations.secret_enc) and its access
--     rule (integration_access). NULL until the run path links it (PR 2 of the plan): an integrations row made now
--     would show in every connection list as a broken program, and nothing reads the token before the run path.
--   plain_env: JSON object of non-secret values the tool reads (a Cloudflare account id); members may see them.
--   state: installing | ready | failed | removing. error: why the last install failed, in words for the admin.
-- Additive only (reader 1): an older build never reads the table.
CREATE TABLE team_cli_tools (
  id TEXT PRIMARY KEY,
  catalog_id TEXT NOT NULL UNIQUE CHECK (catalog_id IN ('vercel','wrangler','gh','supabase')),
  version TEXT NOT NULL CHECK (version GLOB '[0-9]*.[0-9]*.[0-9]*'),
  integration_id TEXT UNIQUE REFERENCES integrations(id) ON DELETE SET NULL,
  plain_env TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'installing' CHECK (state IN ('installing','ready','failed','removing')),
  size_bytes INTEGER,
  error TEXT,
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
