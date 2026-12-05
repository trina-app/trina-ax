-- Folder sync, GitHub mode (docs/decisions/20261205-folder-sync-github.md; plan
-- docs/AGENTS/plan/20261205-1010-folder-sync-github.md; code server/src/sync/github.ts). Additive only.
--
-- A project whose folder uses a GitHub repository instead of Trina's sync: one row per project, set by the first person
-- who links its folder (an editor) and followed by every later computer. Trina's sync (sync_roots) never runs for such a
-- project, and a project that has sync_roots rows cannot get one. Kept apart from sync_roots because 704's
-- CHECK (mode IN ('trina')) changes only by rebuilding that table, and dropping it here would cascade-delete its
-- pending, journal and id-map rows. owner and repo: GitHub's names, ^[A-Za-z0-9_.-]+$ (checked on write).
CREATE TABLE sync_github (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  repo TEXT NOT NULL,
  linked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
