// An artifact row's life with its file (artifacts/store.ts; review of #1310), the way file_shares follows its file
// (files/shares.ts): called by team-files/service.ts inside the step that moves, trashes, restores or purges the file.
// DB only, no I/O. A row is 'live' while its file is where `path` says, 'trashed' while the file waits in the trash
// (trash_id), and 'dead' once another file took its path or the file is gone for good. A dead or trashed row never opens
// (store.ts openDoc) and never holds a name against a new artifact; a live or trashed one does (store.ts freeName), so a
// new artifact never lands on a path whose old row could come back.
import type { Database } from 'bun:sqlite'

const UNDER = (col: string) => `(${col} = ? OR substr(${col}, 1, length(?) + 1) = ? || '/')`

/** Inside a move's step: the rows at or under `from` follow to `to`; a live row already there is another file's. */
export function artifactDocsMoved(db: Database, from: string, to: string): void {
  db.query(`UPDATE artifact_docs SET state = 'dead' WHERE state = 'live' AND ${UNDER('path')} AND NOT ${UNDER('path')}`).run(to, to, to, from, from, from)
  db.query(`UPDATE artifact_docs SET path = ? || substr(path, length(?) + 1) WHERE state = 'live' AND ${UNDER('path')}`).run(to, from, from, from, from)
}
/** Inside the trash's step: the rows at or under `rel` wait with the trash item. */
export function artifactDocsTrashed(db: Database, rel: string, trashId: string): void {
  db.query(`UPDATE artifact_docs SET state = 'trashed', trash_id = ? WHERE state = 'live' AND ${UNDER('path')}`).run(trashId, rel, rel, rel)
}
/** A trash item restored from `from` to `to`: its rows come back there (a live row at that path is another file's and
 * dies). The file is pinned again by its inode on the next open, or by its content (store.ts openDoc). */
export function artifactDocsRestored(db: Database, trashId: string, from: string, to: string): void {
  const rows = db.query("SELECT id, path FROM artifact_docs WHERE state = 'trashed' AND trash_id = ?").all(trashId) as { id: string; path: string }[]
  for (const r of rows) {
    const at = to + r.path.slice(from.length)
    db.query("UPDATE artifact_docs SET state = 'dead' WHERE state = 'live' AND path = ?").run(at)
    db.query("UPDATE artifact_docs SET state = 'live', trash_id = NULL, path = ? WHERE id = ?").run(at, r.id)
  }
}
const drop = (db: Database, ids: string[]) => {
  for (const id of ids) {
    // its comments and their mention notices (artifacts/comments.ts, migration 376): never shown once the artifact is gone
    db.query('DELETE FROM artifact_comment_notices WHERE doc_id = ?').run(id)
    db.query('DELETE FROM artifact_comments WHERE doc_id = ?').run(id)
    db.query('DELETE FROM artifact_doc_versions WHERE doc_id = ?').run(id)
    // the sheets its versions read, as the re-seal recorded them (artifacts/sheet-reseal.ts, migration 380)
    db.query('DELETE FROM artifact_reseal_links WHERE doc_id = ?').run(id)
    db.query('DELETE FROM artifact_reseal_marks WHERE doc_id = ?').run(id)
    db.query('DELETE FROM artifact_docs WHERE id = ?').run(id)
  }
}
/** The trash item is purged: its rows go, with their versions (who asked for what) and comments. */
export function artifactDocsPurged(db: Database, trashId: string): void {
  drop(db, (db.query('SELECT id FROM artifact_docs WHERE trash_id = ?').all(trashId) as { id: string }[]).map((r) => r.id))
}
/** A personal folder's records forgotten (an account removed): its rows go. */
export function artifactDocsForgotten(db: Database, prefix: string): void {
  drop(db, (db.query(`SELECT id FROM artifact_docs WHERE ${UNDER('path')}`).all(prefix, prefix, prefix) as { id: string }[]).map((r) => r.id))
}
