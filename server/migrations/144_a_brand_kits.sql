-- Component A: the team's brand kit (Admin › Brand; docs/decisions/20261209-artifacts-brand-kit.md, the artifacts design
-- §5). One row per team in phase 1 (id 'team'); a per-project kit is phase 2. No row: Admin › Brand shows a kit filled
-- from the company profile and the team logo until an admin saves it. Every save bumps `version` (the PUT names the
-- version it edits). `logo` is 'team-icon' (the team logo), 'upload' (<data>/brand-logo, never in the team folder) or
-- NULL. `font` is one of the bundled faces (server/src/admin/brand.ts), `footer_flags` a JSON object
-- {"pageNumbers":bool,"confidential":bool}, `theme` auto/paper/ink/brand. Additive only (reader 1).
-- Numbered 144: 143 (a_hosting_key_notice_quiet) is the highest A migration on dev.
CREATE TABLE brand_kits (
  id TEXT PRIMARY KEY,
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
