-- A brand kit per project (artifacts phase 2, Q6; docs/design/artifacts.md §5; decision
-- docs/decisions/20261214-artifacts-project-brand.md; server/src/artifacts/project-brand.ts). An agency's client
-- colours: an artifact whose file is in a project's folder is drawn and exported with that project's kit when it has
-- one, else with the team's (brand_kits id 'team', migration 144). The columns are brand_kits' (the same meanings);
-- `logo` 'upload' is <data>/project-brand/<project id>/logo, 'team-icon' the team logo, NULL none. Every save bumps
-- `version`. No row: the project uses the team kit. Removed with its project.
-- Additive only: an older build does not know the table and draws every artifact with the team kit.
CREATE TABLE project_brand_kits (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  logo TEXT,
  "primary" TEXT NOT NULL,
  secondary TEXT,
  font TEXT NOT NULL DEFAULT 'pretendard',
  footer TEXT NOT NULL DEFAULT '',
  footer_flags TEXT NOT NULL DEFAULT '{}',
  theme TEXT NOT NULL DEFAULT 'auto',
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
