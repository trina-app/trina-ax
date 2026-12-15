// A sheet dashboard's file and its history sealed again when who reads it may have widened (decision
// docs/decisions/20261215-sheet-dashboard-reseal.md; it replaces the raw-file trade-off of
// docs/decisions/20261214-artifacts-sheet-dashboards.md).
//
// A save keeps a bound slot's values in the version only where everyone who reads the dashboard reads the sheet too
// (sheet-bind.ts hideNarrower). Afterwards the dashboard may be moved, restored from the trash, copied, shared (or a
// folder above it), someone may join the team or a group, a folder rule may change, or the sheet's own readers may
// narrow. Every page of the app shows stand-ins then; here the raw bytes follow:
//
//   What waits  artifact_reseal_dirty (migration 380): its triggers write a row in the same transaction as every change
//               of who reads what (accounts, groups, guests, folder rules, folders, shares and their grants, the team's
//               sharing switch), so nothing is missed and nothing waiting is lost when the server stops. A move, a
//               trash restore and a write of a .tboard add their paths here (onFileEvent).
//   When        the path scopes a hook named: at once and synchronously (a microtask: the step that changed it has
//               returned and no other request ran yet), also while a whole-team run is between two files. A
//               whole-team row ('': an account, a group, a setting, the start) runs a file at a time, yielding
//               between files. Within POLL_MS for a change only the triggers saw (an account made).
//   Which       a row's scope is a path: the dashboards at or under it and those bound to a sheet at or under it, and
//               the .tboard files there with no artifact row (a Files copy, a conflict copy, an upload), found in
//               artifact_reseal_files (kept by file-event triggers, by walks of a copied folder and, once, of the
//               team folder: walks yield every WALK_CHUNK entries and go to the end). '' : all.
//   What        the file and every kept file version (.system/history blobs) that hold a binding, sealed with
//               hideNarrower against where the file is NOW and who it is shared with now; a slot it hides becomes its
//               stand-in, everything else stays as it was. Written only when the bytes change (idempotent).
//   Safely      the pins a version reads are checked first (FileShares.confirmPin: a pin open() would still accept is
//               never judged on the folder rules alone); the newest file is sealed only while it is the artifact's own
//               (its pin, and the newest version's hash); its share is re-pinned only when it was that file. All bytes
//               are planned first, then journalled, written (a temp name, then a rename), and the hashes moved in one
//               transaction (file_versions, artifact_doc_versions, artifact_docs); a run that stopped in between is
//               finished from the journal first.
//   Quietly     no audit row, no notice, no file event; shares are only looked at (a pin is checked as any open()
//               would). The folder sync's history drops the replaced blobs at night (sync/purge-due.ts 'sealed').
//   Failing     a reader error (an unreadable blob, a pin that cannot be checked, hideNarrower throwing) skips that
//               file and tries it again at its next slot (RETRY_MS, per file: nothing else waits; a kick between two
//               slots uses none); after RETRIES_CLOSED slots it seals every bound slot (closed). Too large for an
//               artifact or not a regular file: final, logged once. A dashboard's own version (its bytes named by an
//               artifact_doc_versions row) that is not JSON but names a binding leaves the history; any other file's
//               history stays. A version row's hash is moved only by the run that wrote it (the journal).
//
// The values come back where they may: whoever can open the sheet sees it fresh on open (sheet-bind.ts freshAtOpen),
// and their next save keeps them in the new version if all the dashboard's readers open the sheet then.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AppContext } from '../context'
import { onFileEvent, readRegular } from '../files/store'
import { fileSharesOf, onSharesChanged } from '../files/shares'
import { onAccessChange } from '../admin/folders'
import { authorize } from '../policy/authorize'
import { SYSTEM_PRINCIPAL, type Principal } from '../policy/access'
import { unlinkAt, writeAt } from '../policy/pinned'
import { PRODUCT } from '@mycel/shared'
import { activePeople } from '../team-files/embed'
import { gitBlobOid, markPurge } from '../sync/purge-due'
import { ARTIFACT_MAX_BYTES, KIND_EXT, type ArtifactContent } from './model'
import { birthOf, samePin } from './store'
import { resolveTemplate } from './team-templates'
import { bindLinks, hasBindings, hideNarrower, standInAll, STAND_IN } from './sheet-bind'

const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
const EXT = KIND_EXT.dashboard
/** how often the table is looked at for rows only the triggers wrote (an account made, a group's people) */
export const POLL_MS = 1000
/** a skipped file is tried again after these waits; past them it is sealed closed */
const RETRY_MS = [1000, 5000, 30_000, 120_000, 600_000]
export const RETRIES_CLOSED = RETRY_MS.length
/** entries a walk of a folder (a copied folder; once, the whole team folder) looks at before it yields */
const WALK_CHUNK = 500

const under = (p: string, scope: string) => scope === '' || p === scope || p.startsWith(`${scope}/`)
/** The principal that reads a file to seal it: a personal file's person (also one switched off or deleted: the rules
 * give users/<id>/ to that id alone, whatever its account), else the server. */
function keeperOf(rel: string): Principal {
  const segs = rel.split('/')
  return segs[0] === 'users' && segs[1] ? { id: segs[1], name: '', role: 'member', groups: [] } : SYSTEM_PRINCIPAL
}

// ── per server ────────────────────────────────────────────────────────────────────────────────────────────────────
interface State {
  running: Promise<void> | null
  again: boolean
  poll: ReturnType<typeof setInterval> | null
  /** a skipped file's tries (by path): how many retry slots it used, and when its next one is (others never wait) */
  tries: Map<string, { n: number; notBefore: number }>
  /** files whose permanent problem was logged once (too large, not a regular file) */
  told: Set<string>
  /** a whole-team run is between two files (a hook's scope runs at once then) */
  yielding: boolean
  /** the pins each dashboard's versions read (by artifact id, with the newest version when it was read) */
  links: Map<string, { version: number; links: Set<string> }>
}
const states = new WeakMap<AppContext, State>()
const stateOf = (ctx: AppContext): State => {
  let s = states.get(ctx)
  if (!s) { s = { running: null, again: false, poll: null, tries: new Map(), told: new Set(), yielding: false, links: new Map() }; states.set(ctx, s) }
  return s
}
/** Blobs known to hold no binding (by hash: a blob's bytes never change under the same hash). */
const unbound = new Set<string>()
const remember = (key: string) => { if (unbound.size > 100_000) unbound.clear(); unbound.add(key) }

/** Something at or under `scope` ('' everything) waits for a run (in the caller's transaction, if any). */
export function markReseal(ctx: AppContext, scope: string): void {
  ctx.db.query('INSERT INTO artifact_reseal_dirty (scope) VALUES (?)').run(scope)
}

// ── sealing bytes ─────────────────────────────────────────────────────────────────────────────────────────────────
type Sealed = { kind: 'same' } | { kind: 'sealed'; bytes: Buffer } | { kind: 'retry'; why: string } | { kind: 'drop' }

/** A stand-in for a bound slot of a template this server does not have: the tile's own words, no value. */
function genericStandIn(v: unknown, bind: Record<string, unknown>): unknown {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v
  const o = v as Record<string, unknown>
  const word = (k: string) => (typeof o[k] === 'string' && o[k] ? { [k]: o[k] } : {})
  if (Array.isArray(o.series) || Array.isArray(o.labels)) return { ...(typeof o.type === 'string' ? { type: o.type } : {}), ...word('title'), labels: [STAND_IN], series: [{ name: STAND_IN, values: [0] }], hidden: true }
  if (Array.isArray(o.columns) || Array.isArray(o.rows)) return { ...word('caption'), columns: [STAND_IN], rows: [[STAND_IN]] }
  if ('value' in o || 'label' in o) return { label: bind.labelFromSheet !== true && typeof o.label === 'string' && o.label ? o.label : STAND_IN, value: STAND_IN, ...word('unit') }
  return v
}

/** The bytes sealed for a file at `place`, or why not. `closed`: every bound slot a stand-in, whoever reads it. */
function sealBytes(ctx: AppContext, raw: Buffer, place: string, people: readonly Principal[], o: { closed: boolean; droppable: boolean; onLinks: (links: string[]) => void }): Sealed {
  const key = sha(raw)
  if (unbound.has(key)) return { kind: 'same' }
  let json: Record<string, unknown>
  try { json = JSON.parse(raw.toString('utf8')) as Record<string, unknown> } catch {
    // not JSON: a version of a dashboard (its bytes are an artifact version's) that names a binding leaves the history
    // (it cannot be sealed); anything else is not ours and stays as it is
    if (o.droppable && raw.includes('"bind"')) return { kind: 'drop' }
    remember(key)
    return { kind: 'same' }
  }
  const content = json && typeof json === 'object' ? json.content as ArtifactContent | undefined : undefined
  const tiles = content && typeof content === 'object' ? (content as { tiles?: unknown }).tiles : undefined
  if (json?.kind !== 'dashboard' || !Array.isArray(tiles) || !tiles.some((t) => t && typeof t === 'object' && 'bind' in t)) { remember(key); return { kind: 'same' } }
  const tpl = json.template as { id?: unknown; version?: unknown } | undefined
  const t = typeof tpl?.id === 'string' ? resolveTemplate(ctx.db, tpl.id, typeof tpl.version === 'number' ? tpl.version : undefined) : null
  let next: ArtifactContent
  if (!t || t.kind !== 'dashboard') {
    // a template not on this server: every bound tile's values become stand-ins (its words stay)
    const c = structuredClone(content) as unknown as { tiles: { bind?: Record<string, unknown>; slots?: Record<string, unknown> }[] }
    for (const tile of c.tiles) if (tile?.bind && tile.slots && typeof tile.slots === 'object') for (const [k, v] of Object.entries(tile.slots)) tile.slots[k] = genericStandIn(v, tile.bind)
    next = c as unknown as ArtifactContent
  } else {
    if (!hasBindings(t, content)) { remember(key); return { kind: 'same' } }
    const links = bindLinks(t, content)
    o.onLinks(links)
    if (o.closed) next = standInAll(t, content!)
    else {
      // never decide on a pin open() would still accept: checked as open() would (a rename leaves it unsure)
      const shares = fileSharesOf(ctx)
      for (const l of new Set(links)) if (shares.confirmPin(l) === 'unsure') return { kind: 'retry', why: 'a sheet could not be checked' }
      try { next = hideNarrower(ctx, t, content!, place, { people }).content } catch (e) { return { kind: 'retry', why: e instanceof Error ? e.message : 'readers' } }
    }
  }
  if (next === content) return { kind: 'same' }
  const out = Buffer.from(JSON.stringify({ ...json, content: next }), 'utf8')
  return out.equals(raw) ? { kind: 'same' } : { kind: 'sealed', bytes: out }
}

// ── one file ──────────────────────────────────────────────────────────────────────────────────────────────────────
interface Target { path: string; doc: { id: string; ino: number | null; dev: number | null; birth_ms: number | null } | null }
/** `keepRow`: a blob whose bytes are not its row's hash (changed outside the app): sealed, its row left as it is */
interface Write { fvId: string | null; segs: string[]; oldSha: string; newSha: string; bytes: Buffer; old: Buffer; keepRow?: boolean }
interface Drop { fvId: string; storage: string }

/** A problem that trying again does not fix, logged once a file. */
function tellOnce(ctx: AppContext, rel: string, why: string): void {
  const st = stateOf(ctx)
  if (st.told.has(`${rel}\u0000${why}`)) return
  st.told.add(`${rel}\u0000${why}`)
  ctx.log.warn('sheet dashboard reseal: a file left as it is', { path: rel, why })
}

/** Seal one dashboard (or a .tboard with no artifact row) and its kept versions. 'retry': (some of it) skipped for
 * now; 'final': nothing to do for good (gone, a folder, a link, too large for an artifact). */
function resealTarget(ctx: AppContext, tgt: Target, people: readonly Principal[], closed: boolean): 'done' | 'retry' | 'final' {
  const root = ctx.files.fx.root
  let r
  try { r = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(tgt.path), tgt.path, 'read') } catch { return 'final' }
  if (!r.exists) { ctx.db.query('DELETE FROM artifact_reseal_files WHERE path = ?').run(tgt.path); return 'final' }
  if (!r.st!.isFile()) { tellOnce(ctx, tgt.path, 'not a regular file'); return 'final' }
  const seenLinks = tgt.doc ? linksOf(ctx, { id: tgt.doc.id, path: tgt.path }) : new Set<string>()
  const onLinks = (links: string[]) => { for (const l of links) seenLinks.add(l) }
  const writes: Write[] = []
  const drops: Drop[] = []
  let retry = false
  // the kept versions (.system/history blobs of this path)
  const fvs = ctx.db.query('SELECT id, sha256, storage_path FROM file_versions WHERE path = ? AND storage_path IS NOT NULL').all(tgt.path) as { id: string; sha256: string; storage_path: string }[]
  for (const v of fvs) {
    if (!v.storage_path.startsWith(`${PRODUCT.systemDir}/history/`)) continue
    const blob = path.join(root, ...v.storage_path.split('/'))
    let size: number
    try { size = fs.lstatSync(blob).size } catch (e) { if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') retry = true; continue }
    // larger than any artifact: not a version artifact_doc wrote (an upload over the path); never read again
    if (size > ARTIFACT_MAX_BYTES) { tellOnce(ctx, v.storage_path, 'larger than an artifact'); continue }
    let raw: Buffer
    try { raw = readRegular(blob, ARTIFACT_MAX_BYTES + 1).bytes } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') continue
      retry = true
      continue
    }
    const h = sha(raw)
    // a blob whose bytes are not its row's hash (changed outside the app): sealed if it must be, its row never moved
    // (only the journal finishes a run's own hashes)
    const keepRow = h !== v.sha256
    // a dashboard's own version (an artifact_doc_versions row names the bytes this row recorded) may leave the history
    // when it is broken; any other file's history (a text renamed to .tboard) never does
    const droppable = !!tgt.doc && !!ctx.db.query('SELECT 1 FROM artifact_doc_versions WHERE doc_id = ? AND sha256 = ?').get(tgt.doc.id, v.sha256)
    const s = sealBytes(ctx, raw, tgt.path, people, { closed, droppable, onLinks })
    if (s.kind === 'retry') { retry = true; continue }
    if (s.kind === 'drop') { drops.push({ fvId: v.id, storage: v.storage_path }); continue }
    if (s.kind === 'sealed') writes.push({ fvId: v.id, segs: v.storage_path.split('/'), oldSha: h, newSha: sha(s.bytes), bytes: s.bytes, old: raw, keepRow })
  }
  // the file itself: only while it is the artifact's own (pinned to it, and the newest version's bytes); a file changed
  // or replaced outside the app is never adopted (store.ts openDoc refuses it too)
  let cur: Buffer | null = null
  if (r.st!.size > ARTIFACT_MAX_BYTES) tellOnce(ctx, tgt.path, 'larger than an artifact')
  else try { cur = readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes } catch { retry = true }
  let shareId: string | null = null
  if (cur) {
    const curSha = sha(cur)
    let mine = true
    if (tgt.doc) {
      const latest = ctx.db.query('SELECT sha256 FROM artifact_doc_versions WHERE doc_id = ? ORDER BY version DESC LIMIT 1').get(tgt.doc.id) as { sha256: string } | null
      mine = !!latest && latest.sha256 === curSha && samePin(tgt.doc, r.st!)
    }
    if (mine) {
      const s = sealBytes(ctx, cur, tgt.path, people, { closed, droppable: false, onLinks })
      if (s.kind === 'retry') retry = true
      else if (s.kind === 'sealed') {
        // the file's own share is re-pinned after only when it is this file now
        shareId = fileSharesOf(ctx).stillPinned(tgt.path, curSha)
        writes.push({ fvId: null, segs: r.segs, oldSha: curSha, newSha: sha(s.bytes), bytes: s.bytes, old: cur })
      }
    }
  }
  if (writes.length || drops.length) commit(ctx, tgt, writes, drops, shareId)
  return retry ? 'retry' : 'done'
}

/** Tests only: what fails between a run's writes and its hashes (a server stopped there). */
let failAfterWritesForTests: (() => void) | null = null
export const setResealFailAfterWritesForTests = (f: (() => void) | null) => { failAfterWritesForTests = f }

/** Journal, write, then move the hashes in one transaction (see the header). Synchronous from the plan to the end. */
function commit(ctx: AppContext, tgt: Target, writes: Write[], drops: Drop[], shareId: string | null): void {
  const db = ctx.db
  const root = ctx.files.fx.root
  const ids = db.transaction(() => writes.filter((w) => !w.keepRow).map((w) => Number(db.query('INSERT INTO artifact_reseal_journal (doc_id, path, fv_id, old_sha, new_sha, size) VALUES (?,?,?,?,?,?)')
    .run(tgt.doc?.id ?? null, tgt.path, w.fvId, w.oldSha, w.newSha, w.bytes.length).lastInsertRowid)))()
  for (const w of writes) writeAt(root, w.segs, w.bytes)
  failAfterWritesForTests?.()
  const fileWrite = writes.find((w) => w.fvId === null)
  db.transaction(() => {
    for (const w of writes) if (!w.keepRow) applyHash(ctx, tgt.doc?.id ?? null, w.fvId, w.oldSha, w.newSha, w.bytes.length)
    if (fileWrite && tgt.doc) pinDoc(ctx, tgt.doc.id, tgt.path)
    for (const d of drops) db.query('DELETE FROM file_versions WHERE id = ?').run(d.fvId)
    for (const id of ids) db.query('DELETE FROM artifact_reseal_journal WHERE id = ?').run(id)
    // the folder sync's history drops the replaced bytes at night (only the blobs: the path stays)
    if (writes.length) markPurge(db, tgt.path, 'sealed', { oids: writes.map((w) => gitBlobOid(w.old)) })
  })()
  for (const d of drops) { try { unlinkAt(root, d.storage.split('/'), { missingOk: true }) } catch (err) { ctx.log.warn('sheet dashboard reseal: a history blob was not removed', { err }) } }
  if (fileWrite && shareId) fileSharesOf(ctx).rewritten(shareId, tgt.path, fileWrite.newSha)
}

/** A blob's hash moved from `oldSha` to `newSha`: its file_versions row, and the artifact's versions of those bytes. */
function applyHash(ctx: AppContext, docId: string | null, fvId: string | null, oldSha: string, newSha: string, size: number): void {
  if (fvId) ctx.db.query('UPDATE file_versions SET sha256 = ?, size = ? WHERE id = ?').run(newSha, size, fvId)
  if (docId) ctx.db.query('UPDATE artifact_doc_versions SET sha256 = ?, size = ? WHERE doc_id = ? AND sha256 = ?').run(newSha, size, docId, oldSha)
}
/** The artifact's pin follows its file rewritten in place (a new inode). */
function pinDoc(ctx: AppContext, docId: string, rel: string): void {
  const st = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(rel), rel, 'read').st
  if (st) ctx.db.query('UPDATE artifact_docs SET ino = ?, dev = ?, birth_ms = ? WHERE id = ?').run(st.ino, st.dev, birthOf(st), docId)
}

/** A run that stopped between its writes and its hashes: finished (the blob holds the new bytes) or forgotten. */
function repairJournal(ctx: AppContext): void {
  const rows = ctx.db.query('SELECT id, doc_id, path, fv_id, old_sha, new_sha, size FROM artifact_reseal_journal ORDER BY id').all() as { id: number; doc_id: string | null; path: string; fv_id: string | null; old_sha: string; new_sha: string; size: number }[]
  const root = ctx.files.fx.root
  for (const j of rows) {
    let bytes: Buffer | null = null
    try {
      if (j.fv_id) {
        const fv = ctx.db.query('SELECT storage_path FROM file_versions WHERE id = ?').get(j.fv_id) as { storage_path: string | null } | null
        if (fv?.storage_path) bytes = readRegular(path.join(root, ...fv.storage_path.split('/')), ARTIFACT_MAX_BYTES + 1).bytes
      } else {
        const r = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(j.path), j.path, 'read')
        if (r.exists && r.st!.isFile()) bytes = readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes
      }
    } catch { bytes = null }
    ctx.db.transaction(() => {
      if (bytes && sha(bytes) === j.new_sha) {
        applyHash(ctx, j.doc_id, j.fv_id, j.old_sha, j.new_sha, j.size)
        if (!j.fv_id && j.doc_id) pinDoc(ctx, j.doc_id, j.path)
      }
      ctx.db.query('DELETE FROM artifact_reseal_journal WHERE id = ?').run(j.id)
    })()
    if (bytes && sha(bytes) === j.new_sha && !j.fv_id) {
      const row = ctx.db.query("SELECT id FROM file_shares WHERE state = 'live' AND kind = 'file' AND path = ? AND sha256 = ?").get(j.path, j.old_sha) as { id: string } | null
      if (row) fileSharesOf(ctx).rewritten(row.id, j.path, j.new_sha)
    }
  }
}

// ── which files ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Every trigger of migration 380: a table rebuilt later without them would stop the re-seal silently (checked at start
 * and by tests/unit/artifacts-sheet-reseal.test.ts). */
export const RESEAL_TRIGGERS = [
  'artifact_reseal_users_ins', 'artifact_reseal_users_upd', 'artifact_reseal_users_del',
  'artifact_reseal_gm_ins', 'artifact_reseal_gm_upd', 'artifact_reseal_gm_del',
  'artifact_reseal_guests_ins', 'artifact_reseal_guests_upd', 'artifact_reseal_guests_del',
  'artifact_reseal_settings_ins', 'artifact_reseal_settings_upd',
  'artifact_reseal_rules_ins', 'artifact_reseal_rules_upd', 'artifact_reseal_rules_del',
  'artifact_reseal_folders_upd', 'artifact_reseal_folders_del',
  'artifact_reseal_shares_ins', 'artifact_reseal_shares_upd', 'artifact_reseal_shares_del',
  'artifact_reseal_grants_ins', 'artifact_reseal_grants_upd', 'artifact_reseal_grants_del',
  'artifact_reseal_stops_ins', 'artifact_reseal_stops_del',
  'artifact_reseal_projects_ins', 'artifact_reseal_projects_upd', 'artifact_reseal_projects_del',
  'artifact_reseal_files_event', 'artifact_reseal_files_move',
] as const
/** The triggers of RESEAL_TRIGGERS missing from the database. */
export function missingResealTriggers(db: AppContext['db']): string[] {
  const have = new Set((db.query("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'artifact_reseal_%'").all() as { name: string }[]).map((r) => r.name))
  return RESEAL_TRIGGERS.filter((n) => !have.has(n))
}

const yieldNow = () => new Promise<void>((r) => setImmediate(r))

/** Tests only: entries a walk looks at before it yields (null: WALK_CHUNK). */
let walkChunkForTests: number | null = null
export const setResealWalkChunkForTests = (n: number | null) => { walkChunkForTests = n }

/** Every .tboard at or under `scope` ('' the team folder, .system/ left out) into artifact_reseal_files: a walk that
 * yields every WALK_CHUNK entries and goes to the end (never stops at a cap); no link is followed. */
export async function indexTboards(ctx: AppContext, scope: string): Promise<{ entries: number; found: number }> {
  const root = ctx.files.fx.root
  const chunk = walkChunkForTests ?? WALK_CHUNK
  const add = ctx.db.query('INSERT OR IGNORE INTO artifact_reseal_files (path) VALUES (?)')
  let entries = 0, found = 0
  const stack: string[] = [scope]
  while (stack.length) {
    const rel = stack.pop()!
    let names: fs.Dirent[]
    try { names = fs.readdirSync(rel ? path.join(root, ...rel.split('/')) : root, { withFileTypes: true }) } catch { continue }
    for (const n of names) {
      const p = rel ? `${rel}/${n.name}` : n.name
      if (!rel && n.name === PRODUCT.systemDir) continue
      if (n.isDirectory()) stack.push(p)
      else if (n.isFile() && n.name.endsWith(EXT)) { add.run(p); found++ }
      if (++entries % chunk === 0) await yieldNow()
    }
  }
  return { entries, found }
}

/** The pins a dashboard's versions read: remembered from its runs, and its newest version's added when it changed. */
function linksOf(ctx: AppContext, d: { id: string; path: string }): Set<string> {
  const st = stateOf(ctx)
  const v = (ctx.db.query('SELECT MAX(version) AS v FROM artifact_doc_versions WHERE doc_id = ?').get(d.id) as { v: number | null }).v ?? 0
  const have = st.links.get(d.id)
  if (have && have.version === v) return have.links
  const links = new Set(have?.links ?? [])
  try {
    const r = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(d.path), d.path, 'read')
    if (r.st && r.st.size <= ARTIFACT_MAX_BYTES) {
      const j = JSON.parse(readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes.toString('utf8')) as { template?: { id?: string; version?: number }; content?: unknown }
      const t = j.template?.id ? resolveTemplate(ctx.db, j.template.id, j.template.version) : null
      if (t) for (const l of bindLinks(t, j.content)) links.add(l)
    }
  } catch { /* unreadable now: what was seen before */ }
  st.links.set(d.id, { version: v, links })
  return links
}

/** Scopes without those inside another of them. */
function outermost(scopes: string[]): string[] {
  const sorted = [...new Set(scopes)].sort((a, b) => a.length - b.length)
  const out: string[] = []
  for (const sc of sorted) if (!out.some((o) => under(sc, o))) out.push(sc)
  return out
}

/** The files a run of these scopes looks at: the live dashboards at or under a scope or bound to a sheet there, and
 * the .tboard files there with no live artifact row (from artifact_reseal_files: no folder is walked here). */
function targetsOf(ctx: AppContext, scopes: string[]): Target[] {
  const all = scopes.includes('')
  const docs = ctx.db.query("SELECT id, path, ino, dev, birth_ms FROM artifact_docs WHERE state = 'live' AND kind = 'dashboard'").all() as { id: string; path: string; ino: number | null; dev: number | null; birth_ms: number | null }[]
  const live = new Set(docs.map((d) => d.path))
  // the sheets at or under a scope (their pins' rows, wherever each row is now)
  const sheetLinks = all ? null : new Set((ctx.db.query("SELECT id, path FROM file_shares WHERE kind = 'file'").all() as { id: string; path: string }[]).filter((s) => scopes.some((sc) => under(s.path, sc))).map((s) => s.id))
  const out: Target[] = []
  for (const d of docs) {
    const hit = all || scopes.some((sc) => under(d.path, sc)) || [...linksOf(ctx, d)].some((l) => sheetLinks!.has(l))
    if (hit) out.push({ path: d.path, doc: { id: d.id, ino: d.ino, dev: d.dev, birth_ms: d.birth_ms } })
  }
  const loose: string[] = all
    ? (ctx.db.query('SELECT path FROM artifact_reseal_files').all() as { path: string }[]).map((r) => r.path)
    : scopes.flatMap((sc) => (ctx.db.query("SELECT path FROM artifact_reseal_files WHERE path = ? OR substr(path, 1, length(?) + 1) = ? || '/'").all(sc, sc, sc) as { path: string }[]).map((r) => r.path))
  for (const p of new Set(loose)) if (!live.has(p) && !ctx.db.query("SELECT 1 FROM artifact_docs WHERE state = 'live' AND path = ?").get(p)) out.push({ path: p, doc: null })
  return out
}

// ── the run ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** Is this path backing off now (a skipped file waits for its next slot; nothing else waits for it)? */
const waiting = (st: State, p: string, now: number) => { const t = st.tries.get(p); return !!t && now < t.notBefore }

/** One file, counted: a skip uses a retry slot only when its slot was due (a kick between slots never counts). */
function attempt(ctx: AppContext, t: Target, people: readonly Principal[], force: boolean, failed: Set<string>): void {
  const st = stateOf(ctx)
  if (!force && waiting(st, t.path, Date.now())) { failed.add(t.path); return }
  const entry = st.tries.get(t.path)
  let r: 'done' | 'retry' | 'final'
  try { r = resealTarget(ctx, t, people, (entry?.n ?? 0) >= RETRIES_CLOSED) } catch (err) { ctx.log.warn('sheet dashboard reseal failed', { path: t.path, err }); r = 'retry' }
  if (r === 'retry') {
    const n = (entry?.n ?? 0) + 1
    st.tries.set(t.path, { n, notBefore: Date.now() + RETRY_MS[Math.min(n, RETRY_MS.length) - 1]! })
    failed.add(t.path)
  } else st.tries.delete(t.path)
}

/** The rows that wait: taken (deleted) and the skipped paths put back, once each, in one transaction. */
function settle(ctx: AppContext, ids: number[], failed: Set<string>): void {
  ctx.db.transaction(() => {
    const del = ctx.db.query('DELETE FROM artifact_reseal_dirty WHERE id = ?')
    for (const id of ids) del.run(id)
    const put = ctx.db.query('INSERT INTO artifact_reseal_dirty (scope) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM artifact_reseal_dirty WHERE scope = ?)')
    for (const p of failed) put.run(p, p)
  })()
}

/** The path scopes waiting (not a whole-team row), at once and in one go: synchronous, so a change a hook saw is
 * sealed before any other request runs, also while a whole-team run is between two files. */
function runScoped(ctx: AppContext, force: boolean): void {
  const st = stateOf(ctx)
  const now = Date.now()
  const rows = (ctx.db.query("SELECT id, scope FROM artifact_reseal_dirty WHERE scope != '' ORDER BY id").all() as { id: number; scope: string }[]).filter((r) => force || !waiting(st, r.scope, now))
  if (!rows.length) return
  const failed = new Set<string>()
  const people = activePeople(ctx.db)
  const done = new Set<string>()
  for (const t of targetsOf(ctx, outermost(rows.map((r) => r.scope)))) { if (done.has(t.path)) continue; done.add(t.path); attempt(ctx, t, people, force, failed) }
  settle(ctx, rows.map((r) => r.id), failed)
}

async function runOnce(ctx: AppContext, force: boolean): Promise<void> {
  const st = stateOf(ctx)
  repairJournal(ctx)
  // 1. what a hook named: at once
  runScoped(ctx, force)
  // 2. a whole-team run (an account, a group, a setting, the start): a file at a time, yielding between files
  const all = ctx.db.query("SELECT id FROM artifact_reseal_dirty WHERE scope = '' ORDER BY id").all() as { id: number }[]
  if (!all.length) return
  const failed = new Set<string>()
  const people = activePeople(ctx.db)
  st.yielding = true
  try {
    for (const t of targetsOf(ctx, [''])) {
      await yieldNow()
      attempt(ctx, t, people, force, failed)
    }
  } finally { st.yielding = false }
  settle(ctx, all.map((r) => r.id), failed)
}

/** Run now (or once more after the run going on: a hook's own scope at once even then). Resolves when done. */
export function kickReseal(ctx: AppContext, o: { force?: boolean } = {}): Promise<void> {
  const st = stateOf(ctx)
  if (st.running) {
    st.again = true
    // a whole-team run between two files: the scopes a hook named do not wait for it
    if (st.yielding) { try { runScoped(ctx, !!o.force) } catch (err) { ctx.log.warn('sheet dashboard reseal failed', { err }) } }
    return st.running
  }
  st.running = (async () => {
    try {
      do { st.again = false; await runOnce(ctx, !!o.force) } while (st.again)
    } catch (err) { ctx.log.warn('sheet dashboard reseal failed', { err }) } finally { st.running = null }
  })()
  return st.running
}

/** Does a row wait that may run now (a backing-off path's row waits for its slot)? */
function due(ctx: AppContext): boolean {
  const st = stateOf(ctx)
  const now = Date.now()
  return (ctx.db.query('SELECT scope FROM artifact_reseal_dirty').all() as { scope: string }[]).some((r) => r.scope === '' || !waiting(st, r.scope, now))
}

/** Tests: everything waiting now, a retry's wait too (each skipped file uses its next slot), and wait for it. */
export async function flushReseal(ctx: AppContext): Promise<void> {
  const st = stateOf(ctx)
  while (st.running) await st.running
  await kickReseal(ctx, { force: true })
}
/** Does something wait? */
export const resealPending = (ctx: AppContext) => !!ctx.db.query('SELECT 1 FROM artifact_reseal_dirty LIMIT 1').get()
/** Every dashboard now (tests; a start does the same). */
export async function resealAll(ctx: AppContext): Promise<void> { markReseal(ctx, ''); await flushReseal(ctx) }
/** Tests only: forget the blobs known to hold no binding, the tries and the pins seen. */
export const resetResealMemo = (ctx?: AppContext) => { unbound.clear(); if (ctx) { stateOf(ctx).tries.clear(); stateOf(ctx).links.clear(); stateOf(ctx).told.clear() } }
/** Tests: how many retry slots a file used. */
export const resealTries = (ctx: AppContext, rel: string) => stateOf(ctx).tries.get(rel)?.n ?? 0

/** The settings key set once the whole team folder was walked for .tboard files (indexTboards). */
const INDEX_WALKED = 'artifact_reseal_index_walked'

const registered = new WeakSet<AppContext>()
/** The triggers (see the header). Once per server: everything at start, the hooks, and the poll. */
export function registerSheetReseal(ctx: AppContext): void {
  if (registered.has(ctx)) return
  registered.add(ctx)
  let missing: string[] = []
  try { missing = missingResealTriggers(ctx.db) } catch { missing = [...RESEAL_TRIGGERS] }
  if (missing.length) ctx.log.error('sheet dashboard reseal: database triggers are missing; changes only they see are not sealed', { missing })
  const soon = () => queueMicrotask(() => { void kickReseal(ctx) })
  /** a folder's .tboard files into the index, then a run of it (a copied folder: the walk may take a while) */
  const walk = (scope: string) => {
    void indexTboards(ctx, scope).then((r) => {
      try { if (r.found) { markReseal(ctx, scope); soon() } } catch { /* closing */ }
    }, (err) => ctx.log.warn('sheet dashboard reseal: a folder walk failed', { scope, err }))
  }
  onSharesChanged(ctx.db, soon)
  onAccessChange((c) => { if (c === ctx) soon() })
  onFileEvent(ctx.db, (e) => {
    const d = (e.detail ?? {}) as Record<string, unknown>
    const moved = typeof d.movedFrom === 'string'
    const restored = e.action === 'restore'
    const tboard = e.path.endsWith(EXT) && (e.action === 'create' || e.action === 'upload' || e.action === 'update' || e.action === 'conflict')
    const folderMade = d.folder === true && (e.action === 'create' || e.action === 'restore')
    if (!moved && !restored && !tboard && !folderMade) return
    try {
      markReseal(ctx, e.path)
      if (moved) markReseal(ctx, d.movedFrom as string)
    } catch (err) { ctx.log.warn('sheet dashboard reseal: could not mark', { err }); return }
    // a copied or restored folder: its .tboard files are not in the index yet
    if (folderMade && !moved) queueMicrotask(() => walk(e.path))
    soon()
  })
  const st = stateOf(ctx)
  st.poll = setInterval(() => {
    if (st.running) return
    try { if (due(ctx)) void kickReseal(ctx) } catch { /* the database is closing */ }
  }, POLL_MS)
  ;(st.poll as { unref?: () => void }).unref?.()
  ctx.onClose(() => { if (st.poll) clearInterval(st.poll); st.poll = null })
  // at start: everything once (a run that stopped, rows from before, a server that ran without this); the first start
  // also walks the whole team folder once for .tboard files the events never named (or the retention pruned)
  try {
    markReseal(ctx, '')
    if (!ctx.db.query('SELECT 1 FROM settings WHERE key = ?').get(INDEX_WALKED)) {
      void indexTboards(ctx, '').then((r) => {
        try {
          ctx.db.query('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(INDEX_WALKED, new Date().toISOString())
          ctx.log.info('sheet dashboard reseal: the team folder was walked for .tboard files', r)
          if (r.found) { markReseal(ctx, ''); soon() }
        } catch { /* closing */ }
      }, (err) => ctx.log.warn('sheet dashboard reseal: the team folder walk failed (tried again at the next start)', { err }))
    }
  } catch { /* no table: an old database copy */ }
  soon()
}
