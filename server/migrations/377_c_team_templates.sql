-- Team templates (artifacts phase 2, "템플릿으로 저장"; docs/design/artifacts.md §3.3; decision
-- docs/decisions/20261214-artifacts-team-templates.md; server/src/artifacts/team-templates.ts). An artifact someone may
-- edit becomes a template of the team: the layouts it used, drawn by its built-in base template (S1 … B2), and its
-- content as the sample the AI replaces.
--   team_templates: one row per template; its id in the catalogue and in an artifact's file is 'team:' || id. A member's
--     save is a 'draft' only the owner and admins see until one of them publishes it; theirs is 'published' at once.
--     name, description and hidden are labels the admins change without a new version. deleted_at: deleted in Admin ›
--     Brand › Templates; it leaves every list, while artifacts made from it still open, draw and change (the row and
--     its versions stay). version: the newest.
--   team_template_versions: what a version is, never changed once written: the base template's version, the layouts
--     (slides, dashboards) or block types (documents) allowed, in the order the sample first used them (JSON array),
--     and the sample content (JSON; no request words or speaker notes, pictures only those the whole team reads).
--     An artifact keeps the version it was made from (artifact_docs.template_version). source_doc_id: the artifact it
--     was saved from (artifact_docs.id), offered to an admin before Publish only when they can open that artifact.
-- Additive only: an older build does not know the tables, and lists no team template.
CREATE TABLE team_templates (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('slides','document','dashboard')),
  base_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  hidden INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  published_by TEXT,
  published_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX team_templates_live ON team_templates(status, hidden) WHERE deleted_at IS NULL;
CREATE INDEX team_templates_creator ON team_templates(created_by);

CREATE TABLE team_template_versions (
  template_id TEXT NOT NULL REFERENCES team_templates(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  base_version INTEGER NOT NULL,
  layouts TEXT NOT NULL,
  sample TEXT NOT NULL,
  source_doc_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (template_id, version)
);
