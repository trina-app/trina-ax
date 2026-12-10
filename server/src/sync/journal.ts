// Journal first (plan "Applying a send" step 3). Before a send writes any team file, a sync_journal row holds main
// before (from_commit), the commit main moves to (intended_commit) and every write (path, and the sha256 the file must
// end with; null: a delete). main moves only when every write is done. After a crash, start-up looks at each open row:
//   - every write done (the file has that sha256, or a deleted file is gone): main moves to the intended commit (if it
//     is still at from_commit) and the row is 'done';
//   - else the row is 'rolled_back': main stays. The files written before the crash are team files with their versions;
//     the next team-side commit records them (nothing is lost, nothing is written twice).
import fs from 'node:fs'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import type { AppContext } from '../context'
import { newId } from '../db'
import { audit } from '../admin/audit'
import { hashFile } from '../team-files/place'
import { allTables, tablesOf, type SyncTables } from './tables'

export interface JournalWrite { path: string; sha256: string | null }

export function openJournal(db: Database, o: { rootId: string; kind: string; from: string | null; intended: string; writes: JournalWrite[] }): string {
  const id = newId()
  db.query(`INSERT INTO ${tablesOf(db, o.rootId).journal} (id, root_id, kind, from_commit, intended_commit, writes_json, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, o.rootId, o.kind, o.from, o.intended, JSON.stringify(o.writes), 'open', new Date().toISOString())
  return id
}

export function closeJournal(db: Database, id: string, state: 'done' | 'rolled_back', t?: SyncTables): void {
  for (const x of t ? [t] : allTables(db)) db.query(`UPDATE ${x.journal} SET state = ? WHERE id = ?`).run(state, id)
}

interface Row { id: string; root_id: string; from_commit: string | null; intended_commit: string; writes_json: string; t: SyncTables }

/** Finish or roll back every open row (see the header), or only those of one synced folder (before its next call,
 * under its lock). Returns what happened to each. */
export async function recoverJournals(ctx: AppContext, rootId?: string): Promise<{ id: string; state: 'done' | 'rolled_back' }[]> {
  const out: { id: string; state: 'done' | 'rolled_back' }[] = []
  const rows: Row[] = []
  for (const t of rootId ? [tablesOf(ctx.db, rootId)] : allTables(ctx.db)) {
    const found = (rootId
      ? ctx.db.query(`SELECT id, root_id, from_commit, intended_commit, writes_json FROM ${t.journal} WHERE state = 'open' AND root_id = ? ORDER BY created_at`).all(rootId)
      : ctx.db.query(`SELECT id, root_id, from_commit, intended_commit, writes_json FROM ${t.journal} WHERE state = 'open' ORDER BY created_at`).all()) as Omit<Row, 't'>[]
    for (const r of found) rows.push({ ...r, t })
  }
  if (!rows.length) return []
  // loaded here: the service loads this file
  const { syncOf } = await import('./service')
  const sync = syncOf(ctx)
  for (const r of rows) {
    let state: 'done' | 'rolled_back' = 'rolled_back'
    try {
      const root = sync.rootById(r.root_id)
      if (root && sync.git().state === 'ok') {
        const writes = JSON.parse(r.writes_json) as JournalWrite[]
        let all = true
        for (const w of writes) {
          const abs = path.join(sync.teamRoot, root.folder, w.path)
          if (w.sha256 === null) { if (fs.existsSync(abs)) { all = false; break } continue }
          const h = await hashFile(abs).catch(() => null)
          if (h !== w.sha256) { all = false; break }
        }
        if (all) {
          const repo = sync.repo(r.root_id)
          const main = await repo.ref('refs/heads/main')
          if (main === r.intended_commit || (main === r.from_commit && await repo.casRef('refs/heads/main', r.intended_commit, r.from_commit))) state = 'done'
          if (state === 'done') ctx.db.query(`UPDATE ${r.t.roots} SET head = ? WHERE id = ?`).run(r.intended_commit, r.root_id)
        }
      }
    } catch (e) { ctx.log.warn('folder sync: a journal row could not be checked', { err: e, id: r.id }) }
    closeJournal(ctx.db, r.id, state, r.t)
    audit(ctx.db, { actor: null, action: 'sync.recover', target: r.root_id, detail: { state } })
    out.push({ id: r.id, state })
  }
  return out
}
