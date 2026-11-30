-- min_compatible_reader: 1
-- Component B: skill versions and edit suggestions (docs/decisions/20261130-team-skill-edit-suggestions.md;
-- server/src/skills/versions.ts, server/src/skills/edit-suggestions.ts). Additive only.
--   skill_versions: v1, v2, … of one skill (`skill_path`: its SKILL.md, or the .md of a one-file skill, where it is now),
--     one row per saved change: who (`actor_id`, a person; never removed with them, like the audit log), the AI turn,
--     the one "what changed" line (`note`) and where it came from (`note_source`: ai, person, files, suggestion,
--     restore, earlier), the edit suggestion it applied, the version it restored, and the skill's files then (JSON:
--     path inside the skill, sha256, size).
--   skill_version_blobs: the text of those files by sha256 (skills are small text; the same text is kept once).
--   skill_suggestions.edit_of / base_version: an edit suggestion names the skill it changes and the version it was
--     written on; its proposed files are in skill_suggestion_files (source_detail 'edit').
CREATE TABLE skill_versions (
  id TEXT PRIMARY KEY,
  skill_path TEXT NOT NULL,
  number INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  actor_id TEXT,
  turn_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  note_source TEXT NOT NULL DEFAULT 'files',
  note_by TEXT,
  suggestion_id TEXT,
  restored_from INTEGER,
  files TEXT NOT NULL DEFAULT '[]',
  UNIQUE (skill_path, number)
);
CREATE INDEX skill_versions_turn ON skill_versions (turn_id) WHERE turn_id IS NOT NULL;

CREATE TABLE skill_version_blobs (
  sha256 TEXT PRIMARY KEY,
  data BLOB NOT NULL
);

ALTER TABLE skill_suggestions ADD COLUMN edit_of TEXT;
ALTER TABLE skill_suggestions ADD COLUMN base_version INTEGER;
