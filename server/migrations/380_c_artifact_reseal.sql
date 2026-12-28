-- min_compatible_reader: 1
-- A sheet dashboard's file and history are sealed again when who reads it may widen (server/src/artifacts/sheet-reseal.ts,
-- docs/decisions/20261215-sheet-dashboard-reseal.md).
--
-- artifact_reseal_dirty: what waits for a run, written by the triggers below in the same transaction as the change, so
-- no path that changes who reads what (an account made, switched on, made a guest or given a role, a group's people, a
-- folder rule, a project's people, a share and its grants, the team's sharing switch) can be missed, and nothing waiting
-- is lost when the server stops. `scope`: a team path (the dashboards at or under it, and those bound to a sheet at or
-- under it), or '' (every dashboard). The server deletes the rows a run handled.
-- `file_only`: a write of the .tboard itself (a save, an upload): its audience did not change, so only the file and its
-- newest kept version are sealed (the older versions were sealed for this audience already).
CREATE TABLE artifact_reseal_dirty (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  file_only INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- artifact_reseal_links: the sheet pins (file_shares ids) each dashboard's versions read, so a run for a sheet's path
-- finds the dashboards bound to it without reading every dashboard (also right after a start).
CREATE TABLE artifact_reseal_links (doc_id TEXT NOT NULL, link TEXT NOT NULL, PRIMARY KEY (doc_id, link));
CREATE INDEX artifact_reseal_links_link ON artifact_reseal_links(link);
-- artifact_reseal_tries: a file a run skipped (a reader error): the retry slots it used and its next one, kept across
-- restarts, so a server that keeps restarting still reaches the closed seal.
CREATE TABLE artifact_reseal_tries (path TEXT PRIMARY KEY, n INTEGER NOT NULL, not_before INTEGER NOT NULL);
-- artifact_reseal_marks: a dashboard whose kept versions were all sealed for its readers now through `version`
-- (file_versions.version of its path; dropped when a run for its readers starts, set again when that run ends well): a
-- write of it (`file_only`) seals the file and every version newer than that, however many writes came in between (a
-- back-off, two uploads), and records their pins. No mark: everything.
-- `fv_id`: that version's file_versions row: a mark counts only while that very row is there (a version number is used
-- again once the retention removed every version of a path).
CREATE TABLE artifact_reseal_marks (doc_id TEXT PRIMARY KEY, version INTEGER NOT NULL, fv_id TEXT);
-- artifact_reseal_journal: a run's rewrites, written before any blob is replaced and deleted in the transaction that
-- moves the hashes (file_versions, artifact_doc_versions, artifact_docs). A run that stopped between the two finishes
-- (or forgets) them first: the blob's bytes say which hash is right.
CREATE TABLE artifact_reseal_journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT,
  path TEXT NOT NULL,
  fv_id TEXT,
  old_sha TEXT NOT NULL,
  new_sha TEXT NOT NULL,
  size INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- every dashboard: the people themselves
CREATE TRIGGER artifact_reseal_users_ins AFTER INSERT ON users BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_users_upd AFTER UPDATE OF role, status, guest, deleted_at ON users BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_users_del AFTER DELETE ON users BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_gm_ins AFTER INSERT ON group_members BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_gm_upd AFTER UPDATE ON group_members BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_gm_del AFTER DELETE ON group_members BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_guests_ins AFTER INSERT ON guests BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_guests_upd AFTER UPDATE ON guests BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_guests_del AFTER DELETE ON guests BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_settings_ins AFTER INSERT ON settings WHEN NEW.key IN ('folder_access_model', 'memberFileShares') BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;
CREATE TRIGGER artifact_reseal_settings_upd AFTER UPDATE ON settings WHEN NEW.key IN ('folder_access_model', 'memberFileShares') BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (''); END;

-- a folder's rules (a project's people too): what is at or under that folder
CREATE TRIGGER artifact_reseal_rules_ins AFTER INSERT ON folder_rules BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (COALESCE((SELECT path FROM folders WHERE id = NEW.folder_id), '')); END;
CREATE TRIGGER artifact_reseal_rules_upd AFTER UPDATE ON folder_rules BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (COALESCE((SELECT path FROM folders WHERE id = NEW.folder_id), '')); END;
CREATE TRIGGER artifact_reseal_rules_del AFTER DELETE ON folder_rules BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (COALESCE((SELECT path FROM folders WHERE id = OLD.folder_id), '')); END;
CREATE TRIGGER artifact_reseal_folders_upd AFTER UPDATE OF path, limited ON folders BEGIN
  INSERT INTO artifact_reseal_dirty (scope) VALUES (OLD.path);
  INSERT INTO artifact_reseal_dirty (scope) SELECT NEW.path WHERE NEW.path IS NOT OLD.path;
END;
CREATE TRIGGER artifact_reseal_folders_del AFTER DELETE ON folders BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (OLD.path); END;

-- shares: what is at or under the shared path (the dashboards there, and those bound to a sheet there)
CREATE TRIGGER artifact_reseal_shares_ins AFTER INSERT ON file_shares BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (NEW.path); END;
CREATE TRIGGER artifact_reseal_shares_upd AFTER UPDATE OF state, path, paused_at, owner_id, kind ON file_shares BEGIN
  INSERT INTO artifact_reseal_dirty (scope) VALUES (OLD.path);
  INSERT INTO artifact_reseal_dirty (scope) SELECT NEW.path WHERE NEW.path IS NOT OLD.path;
END;
CREATE TRIGGER artifact_reseal_shares_del AFTER DELETE ON file_shares BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (OLD.path); END;
CREATE TRIGGER artifact_reseal_grants_ins AFTER INSERT ON file_share_grants BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (COALESCE((SELECT path FROM file_shares WHERE id = NEW.share_id), '')); END;
CREATE TRIGGER artifact_reseal_grants_upd AFTER UPDATE ON file_share_grants BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (COALESCE((SELECT path FROM file_shares WHERE id = NEW.share_id), '')); END;
CREATE TRIGGER artifact_reseal_grants_del AFTER DELETE ON file_share_grants BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (COALESCE((SELECT path FROM file_shares WHERE id = OLD.share_id), '')); END;
CREATE TRIGGER artifact_reseal_stops_ins AFTER INSERT ON file_share_stops BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (COALESCE((SELECT path FROM file_shares WHERE id = NEW.share_id), '')); END;
CREATE TRIGGER artifact_reseal_stops_del AFTER DELETE ON file_share_stops BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (COALESCE((SELECT path FROM file_shares WHERE id = OLD.share_id), '')); END;
-- a project's folder or its place in the trash (a guest's one project reads through them: policy/access.ts guestProjects)
CREATE TRIGGER artifact_reseal_projects_ins AFTER INSERT ON projects BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (NEW.folder_path); END;
CREATE TRIGGER artifact_reseal_projects_upd AFTER UPDATE OF folder_path, trashed_with ON projects BEGIN
  INSERT INTO artifact_reseal_dirty (scope) VALUES (OLD.folder_path);
  INSERT INTO artifact_reseal_dirty (scope) SELECT NEW.folder_path WHERE NEW.folder_path IS NOT OLD.folder_path;
END;
CREATE TRIGGER artifact_reseal_projects_del AFTER DELETE ON projects BEGIN INSERT INTO artifact_reseal_dirty (scope) VALUES (OLD.folder_path); END;

-- artifact_reseal_files: every .tboard path the team folder may hold, whatever made it (a save, a Files copy, a conflict
-- copy, an upload, a restore), kept by the file events below and by the server's walks of a copied folder (and once,
-- of the whole team folder). A run finds the .tboard files with no artifact row here, never in file_events (which the
-- retention prunes) and without walking folders. A path no longer there is dropped when a run finds it gone.
CREATE TABLE artifact_reseal_files (path TEXT PRIMARY KEY);
INSERT OR IGNORE INTO artifact_reseal_files (path) SELECT DISTINCT path FROM file_events WHERE path LIKE '%.tboard';
INSERT OR IGNORE INTO artifact_reseal_files (path) SELECT path FROM artifact_docs WHERE path LIKE '%.tboard';
CREATE TRIGGER artifact_reseal_files_event AFTER INSERT ON file_events WHEN NEW.path LIKE '%.tboard' AND NEW.action IN ('create', 'upload', 'update', 'restore', 'conflict')
BEGIN INSERT OR IGNORE INTO artifact_reseal_files (path) VALUES (NEW.path); END;
-- a move of a folder: the paths under it follow (a file's own move is the create above)
CREATE TRIGGER artifact_reseal_files_move AFTER INSERT ON file_events WHEN json_valid(NEW.detail) AND json_extract(NEW.detail, '$.movedFrom') IS NOT NULL
BEGIN
  UPDATE OR IGNORE artifact_reseal_files SET path = NEW.path || substr(path, length(json_extract(NEW.detail, '$.movedFrom')) + 1)
    WHERE substr(path, 1, length(json_extract(NEW.detail, '$.movedFrom')) + 1) = json_extract(NEW.detail, '$.movedFrom') || '/';
END;
-- Additive only (reader 1): new tables and triggers that write only to them; an older build ignores them.
