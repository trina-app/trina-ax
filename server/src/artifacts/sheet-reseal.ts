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
//   When        the path scopes a hook named first, in a microtask (the step that changed it has returned): the files
//               it named itself (its write, its move, its share) at once, before any other request; the others of a
//               folder scope while SYNC_BUDGET_MS lasts, then a file at a time with a yield between; a file's kept
//               versions in slices of SLICE_MS. Also while a whole-team run is between two files. A whole-team row
//               ('': an account, a group, a setting, the start) runs a file at a time. Within POLL_MS for a change
//               only the triggers saw (an account made). A write of a .tboard (`file_only`: its readers did not
//               change) seals the file and its newest kept version only.
//   Which       a row's scope is a path: the dashboards at or under it and those bound to a sheet at or under it, and
//               the .tboard files there with no artifact row (a Files copy, a conflict copy, an upload), found in
//               artifact_reseal_files (kept by file-event triggers, by walks of a copied folder and, once, of the
//               team folder at every start: walks yield every WALK_CHUNK entries and go to the end; a copied folder
//               is walked WALK_SYNC entries at once, in its own step). '' : all. A .tboard in any letter case.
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
import { onBeforeRawRead, onBeforeRawReadUnder, onBeforeStream, onCopyOut, onFileEvent, onSealedView, readRegular } from '../files/store'
import { HttpError } from '../http/errors'
import { fileSharesOf, onSharesChanged } from '../files/shares'
import { onAccessChange } from '../admin/folders'
import { authorize } from '../policy/authorize'
import { SYSTEM_PRINCIPAL, type Principal } from '../policy/access'
import { teamPathOf, unlinkAt, writeAt } from '../policy/pinned'
import { PRODUCT } from '@mycel/shared'
import { activePeople } from '../team-files/embed'
import { gitBlobOid, markPurge } from '../sync/purge-due'
import { ARTIFACT_MAX_BYTES, KIND_EXT, type ArtifactContent } from './model'
import { birthOf } from './store'
import { resolveTemplate } from './team-templates'
import { bindLinks, hasBindings, hideNarrower, standInAll, STAND_IN } from './sheet-bind'

const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
const EXT = KIND_EXT.dashboard
/** how often the table is looked at for rows only the triggers wrote (an account made, a group's people) */
export const POLL_MS = 1000
/** a skipped file is tried again after these waits; past them it is sealed closed */
const RETRY_MS = [1000, 5000, 30_000, 120_000, 600_000]
export const RETRIES_CLOSED = RETRY_MS.length
/** entries a walk of a folder (a copied folder; the team folder at every start) looks at before it yields */
const WALK_CHUNK = 500
/** entries a copied or restored folder is walked at once, in the step's microtask (the rest yields) */
const WALK_SYNC = 2000
/** a run of path scopes seals the files a hook named itself at once, others while this budget lasts, then yields */
const SYNC_BUDGET_MS = 50
/** a .tboard by its name, in any letter case (.TBOARD opens as one too) */
export const isTboard = (p: string) => p.toLowerCase().endsWith(EXT)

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
  /** path-scope rows a run took and has not settled yet (a second run leaves them) */
  taken: Set<number>
  /** tests: blobs (and files) read by sealing */
  reads: number
  /** blobs and files written by sealing (a read before a stream tells by it whether bytes changed) */
  writes: number
  /** a seal before a read done for a path: the newest waiting row it covered (not again until a newer one) */
  readSealed: Map<string, number>
  /** sealedViewOf's answers by path: the file's identity, and its sealed copy (null: none needed) */
  views: Map<string, { id: string; view: string | null }>
}
const states = new WeakMap<AppContext, State>()
const stateOf = (ctx: AppContext): State => {
  let s = states.get(ctx)
  if (!s) {
    s = { running: null, again: false, poll: null, tries: new Map(), told: new Set(), yielding: false, taken: new Set(), reads: 0, writes: 0, readSealed: new Map(), views: new Map() }
    // a skipped file's tries outlive a restart (a server that keeps restarting still reaches the closed seal)
    try { for (const r of ctx.db.query('SELECT path, n, not_before FROM artifact_reseal_tries').all() as { path: string; n: number; not_before: number }[]) s.tries.set(r.path, { n: r.n, notBefore: r.not_before }) } catch { /* no table */ }
    states.set(ctx, s)
  }
  return s
}
/** Blobs known to hold no binding (by hash: a blob's bytes never change under the same hash). */
const unbound = new Set<string>()
const remember = (key: string) => { if (unbound.size > 100_000) unbound.clear(); unbound.add(key) }

/** Something at or under `scope` ('' everything) waits for a run (in the caller's transaction, if any). */
export function markReseal(ctx: AppContext, scope: string, o: { fileOnly?: boolean } = {}): void {
  ctx.db.query('INSERT INTO artifact_reseal_dirty (scope, file_only) VALUES (?, ?)').run(scope, o.fileOnly ? 1 : 0)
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
/** The key a file's recorded sheets are kept under (artifact_reseal_links.doc_id): its artifact's id, or for a .tboard
 * with no artifact row (a Files copy) `file:<path>` */
const linkKey = (t: { path: string; doc: { id: string } | null }) => t.doc?.id ?? `file:${t.path}`
/** `since`: the dashboard was written (its readers did not change) and its versions through `since` are sealed for
 * them already (artifact_reseal_marks): the file and the versions newer than that */
/** `only`: a read seals just what it serves: the file itself ('file'), or one kept version (its file_versions id) */
interface Target { path: string; doc: { id: string; ino: number | null; dev: number | null; birth_ms: number | null } | null; since?: number; only?: 'file' | { fvId: string } }
/** `keepRow`: a blob whose bytes are not its row's hash (changed outside the app): sealed, its row left as it is */
interface Write { fvId: string | null; segs: string[]; oldSha: string; newSha: string; bytes: Buffer; old: Buffer; keepRow?: boolean; /** the file as it was read: checked again right before it is written over */ seen?: { abs: string; ino: number; size: number; mtimeMs: number } }
interface Drop { fvId: string; storage: string }

/** A problem that trying again does not fix, logged once a file. */
function tellOnce(ctx: AppContext, rel: string, why: string): void {
  const st = stateOf(ctx)
  if (st.told.has(`${rel}\u0000${why}`)) return
  if (st.told.size > 10_000) st.told.clear()
  st.told.add(`${rel}\u0000${why}`)
  ctx.log.warn('sheet dashboard reseal: a file left as it is', { path: rel, why })
}

/** Where a file's sealing goes on: the versions older than `after` are left (null: the file itself first), and
 * whether a part of it was skipped. */
interface Cursor { after: number | null; retry: boolean }
/** a file's kept versions are sealed in slices of about this long, with a yield between (a dashboard with hundreds of
 * versions never holds the server up); the file itself is always in the first slice */
const SLICE_MS = 25

/** Seal one dashboard (or a .tboard with no artifact row) and its kept versions, a slice at a time: 'more' when
 * versions are left (`cur.after`). 'retry': (some of it) skipped for now; 'final': nothing to do for good (gone, a
 * folder, a link, too large for an artifact). */
function resealTarget(ctx: AppContext, tgt: Target, people: readonly Principal[], closed: boolean, cursor: Cursor = { after: null, retry: false }): 'done' | 'retry' | 'final' | 'more' {
  const root = ctx.files.fx.root
  const t0 = Date.now()
  // a file gone (deleted, in the trash) still has its kept versions, which its path's new readers may open: they are
  // sealed whatever the file is now; only the file's own step needs it there
  let r
  try { r = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(tgt.path), tgt.path, 'read', { mustExist: false }) } catch { return 'final' }
  const fileHere = !!r.exists && !!r.st?.isFile()
  if (r.exists && !r.st!.isFile()) tellOnce(ctx, tgt.path, 'not a regular file')
  // the sheets this dashboard's versions read (a run for a sheet's path finds the dashboard by them)
  const addLink = ctx.db.query('INSERT OR IGNORE INTO artifact_reseal_links (doc_id, link) VALUES (?, ?)')
  const onLinks = (links: string[]) => { for (const l of links) addLink.run(linkKey(tgt), l) }
  const st = stateOf(ctx)
  const writes: Write[] = []
  const drops: Drop[] = []
  let shareId: string | null = null
  // the file itself first: only while it is the artifact's own (pinned to it, and the newest version's bytes); a file
  // changed or replaced outside the app is never adopted (store.ts openDoc refuses it too)
  if (fileHere && cursor.after === null && (tgt.only === undefined || tgt.only === 'file')) {
    let cur: Buffer | null = null
    if (r.st!.size > ARTIFACT_MAX_BYTES) tellOnce(ctx, tgt.path, 'larger than an artifact')
    else try { st.reads++; cur = readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes } catch { cursor.retry = true }
    if (cur) {
      const curSha = sha(cur)
      let mine = true
      if (tgt.doc) {
        const latest = ctx.db.query('SELECT sha256 FROM artifact_doc_versions WHERE doc_id = ? ORDER BY version DESC LIMIT 1').get(tgt.doc.id) as { sha256: string } | null
        // its own by its content, as store.ts openDoc decides (the newest version's bytes at a new inode, after a restore
        // or a copy to a new disk, are still the artifact: the commit moves its pin to the file it writes)
        mine = !!latest && latest.sha256 === curSha
      }
      if (mine) {
        const s = sealBytes(ctx, cur, tgt.path, people, { closed, droppable: false, onLinks })
        if (s.kind === 'retry') cursor.retry = true
        else if (s.kind === 'sealed') {
          // the file's own share is re-pinned after only when it is this file now
          shareId = fileSharesOf(ctx).stillPinned(tgt.path, curSha)
          writes.push({ fvId: null, segs: r.segs, oldSha: curSha, newSha: sha(s.bytes), bytes: s.bytes, old: cur, seen: { abs: r.abs, ino: r.st!.ino, size: r.st!.size, mtimeMs: r.st!.mtimeMs } })
        }
      } else tellOnce(ctx, tgt.path, 'changed outside the app: left as it is (the decision, "Left out")')
    }
  }
  // the kept versions (.system/history blobs of this path), newest first; a write of the file: its newest one only
  const args: (string | number)[] = [tgt.path]
  if (cursor.after !== null) args.push(cursor.after)
  if (tgt.since !== undefined) args.push(tgt.since)
  const only = typeof tgt.only === 'object' ? tgt.only.fvId : null
  if (only) args.push(only)
  const fvs = tgt.only === 'file' ? [] : ctx.db.query(`SELECT id, version, sha256, storage_path FROM file_versions WHERE path = ? AND storage_path IS NOT NULL${cursor.after !== null ? ' AND version < ?' : ''}${tgt.since !== undefined ? ' AND version > ?' : ''}${only ? ' AND id = ?' : ''} ORDER BY version DESC`)
    .all(...args) as { id: string; version: number; sha256: string; storage_path: string }[]
  let more = false
  for (const [k, v] of fvs.entries()) {
    if (Date.now() - t0 >= (sliceForTests ?? SLICE_MS) && k > 0) { cursor.after = fvs[k - 1]!.version; more = true; break }
    if (!v.storage_path.startsWith(`${PRODUCT.systemDir}/history/`)) continue
    const blob = path.join(root, ...v.storage_path.split('/'))
    let size: number
    // (closed: a blob that cannot be read is skipped, never a reason to keep the file waiting)
    try { size = fs.lstatSync(blob).size } catch (e) { if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT' && !closed) cursor.retry = true; continue }
    // larger than any artifact: not a version artifact_doc wrote (an upload over the path); never read again
    if (size > ARTIFACT_MAX_BYTES) { tellOnce(ctx, v.storage_path, 'larger than an artifact'); continue }
    let raw: Buffer
    st.reads++
    try { raw = readRegular(blob, ARTIFACT_MAX_BYTES + 1).bytes } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') continue
      if (closed) { tellOnce(ctx, v.storage_path, 'unreadable, left as it is (closed)'); continue }
      cursor.retry = true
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
    if (s.kind === 'retry') { cursor.retry = true; continue }
    if (s.kind === 'drop') { drops.push({ fvId: v.id, storage: v.storage_path }); continue }
    if (s.kind === 'sealed') writes.push({ fvId: v.id, segs: v.storage_path.split('/'), oldSha: h, newSha: sha(s.bytes), bytes: s.bytes, old: raw, keepRow })
  }
  if (writes.length || drops.length) { if (!commit(ctx, tgt, writes, drops, shareId)) cursor.retry = true }
  if (more) return 'more'
  if (cursor.retry) return 'retry'
  // a file gone: its versions sealed, it leaves the index (a version read of it later finds them sealed)
  if (!r.exists && typeof tgt.only !== 'object') {
    ctx.db.query('DELETE FROM artifact_reseal_files WHERE path = ?').run(tgt.path)
    ctx.db.query('DELETE FROM artifact_reseal_links WHERE doc_id = ?').run(`file:${tgt.path}`)
    return 'final'
  }
  return r.exists && !fileHere ? 'final' : 'done'
}

/** Tests only: entries a copied folder is walked at once (null: WALK_SYNC). */
let walkSyncForTests: number | null = null
export const setResealWalkSyncForTests = (n: number | null) => { walkSyncForTests = n }
/** Tests only: a slice's length (null: SLICE_MS). */
let sliceForTests: number | null = null
export const setResealSliceForTests = (ms: number | null) => { sliceForTests = ms }

/** Tests only: what fails between a run's writes and its hashes (a server stopped there). */
let failAfterWritesForTests: (() => void) | null = null
export const setResealFailAfterWritesForTests = (f: (() => void) | null) => { failAfterWritesForTests = f }

/** Journal, write, then move the hashes in one transaction (see the header). Synchronous from the plan to the end.
 * false: the file itself changed meanwhile and was left for a retry (its kept versions are written all the same). */
function commit(ctx: AppContext, tgt: Target, writes0: Write[], drops: Drop[], shareId0: string | null): boolean {
  const db = ctx.db
  const root = ctx.files.fx.root
  // the file as it was read, still (another program may have written it meanwhile): else not now (tried again), the
  // planned versions still written
  let fileOk = true
  for (const w of writes0) {
    if (!w.seen) continue
    let now: fs.Stats | null = null
    try { now = fs.lstatSync(w.seen.abs) } catch { now = null }
    if (!now || now.ino !== w.seen.ino || now.size !== w.seen.size || now.mtimeMs !== w.seen.mtimeMs) fileOk = false
  }
  const writes = fileOk ? writes0 : writes0.filter((w) => !w.seen)
  const shareId = fileOk ? shareId0 : null
  if (!writes.length && !drops.length) return fileOk
  const ids = db.transaction(() => writes.filter((w) => !w.keepRow).map((w) => Number(db.query('INSERT INTO artifact_reseal_journal (doc_id, path, fv_id, old_sha, new_sha, size) VALUES (?,?,?,?,?,?)')
    .run(tgt.doc?.id ?? null, tgt.path, w.fvId, w.oldSha, w.newSha, w.bytes.length).lastInsertRowid)))()
  for (const w of writes) writeAt(root, w.segs, w.bytes)
  stateOf(ctx).writes += writes.length + drops.length
  failAfterWritesForTests?.()
  const fileWrite = writes.find((w) => w.fvId === null)
  db.transaction(() => {
    for (const w of writes) if (!w.keepRow) applyHash(ctx, tgt.doc?.id ?? null, w.fvId, w.oldSha, w.newSha, w.bytes.length, tgt.path)
    if (fileWrite && tgt.doc) pinDoc(ctx, tgt.doc.id, tgt.path)
    for (const d of drops) db.query('DELETE FROM file_versions WHERE id = ?').run(d.fvId)
    for (const id of ids) db.query('DELETE FROM artifact_reseal_journal WHERE id = ?').run(id)
    // the folder sync's history drops the replaced bytes at night (only the blobs: the path stays)
    if (writes.length) markPurge(db, tgt.path, 'sealed', { oids: writes.map((w) => gitBlobOid(w.old)) })
  })()
  for (const d of drops) { try { unlinkAt(root, d.storage.split('/'), { missingOk: true }) } catch (err) { ctx.log.warn('sheet dashboard reseal: a history blob was not removed', { err }) } }
  if (fileWrite && shareId) fileSharesOf(ctx).rewritten(shareId, tgt.path, fileWrite.newSha)
  return fileOk
}

/** A blob's hash moved from `oldSha` to `newSha`: its file_versions row, and the artifact's versions of those bytes,
 * version by version: the file itself (`fvId` null) is the newest version's bytes, so only the newest version moves
 * with it; a kept blob is an older version's, so only older versions move with it, never the newest (after a restore
 * the newest has the same bytes as an older one: sealing that older one's blob must leave the newest pointing at the
 * file, which keeps it the artifact's own and editable). */
function applyHash(ctx: AppContext, docId: string | null, fvId: string | null, oldSha: string, newSha: string, size: number, rel?: string): void {
  if (fvId) ctx.db.query('UPDATE file_versions SET sha256 = ?, size = ? WHERE id = ?').run(newSha, size, fvId)
  if (!docId) return
  const newest = `(SELECT MAX(version) FROM artifact_doc_versions WHERE doc_id = ?)`
  // a kept blob with the newest version's bytes while the file is not them (a Files save put other bytes there: the
  // newest version's bytes are kept only as this blob): the newest follows the blob too, so it names bytes that are
  // somewhere (a restore of that blob gives the artifact back its own). The file still those bytes, or not there (in
  // the trash): the newest names the file and stays.
  const newestSha = fvId ? (ctx.db.query('SELECT sha256 FROM artifact_doc_versions WHERE doc_id = ? ORDER BY version DESC LIMIT 1').get(docId) as { sha256: string } | null)?.sha256 : null
  // (only while the artifact is live at that path: a dashboard in the trash whose path another, new file took keeps its
  // newest hash, so it is its own again when it comes back; a live artifact's file at its path is its file, a Files
  // save over it included, whatever inode that save made)
  const live = fvId && rel && newestSha === oldSha ? !!ctx.db.query("SELECT 1 FROM artifact_docs WHERE id = ? AND state = 'live' AND path = ?").get(docId, rel) : false
  // (a live artifact's path holding no readable file of artifact size, a folder or one over the limit, is not those
  // bytes either: the newest follows the blob, so it never names bytes that are nowhere)
  const fileNow = live ? fileShaOf(ctx, rel!) : null
  if (fileNow !== null && fileNow !== oldSha) {
    ctx.db.query('UPDATE artifact_doc_versions SET sha256 = ?, size = ? WHERE doc_id = ? AND sha256 = ?').run(newSha, size, docId, oldSha)
    return
  }
  if (fvId) ctx.db.query(`UPDATE artifact_doc_versions SET sha256 = ?, size = ? WHERE doc_id = ? AND sha256 = ? AND version < ${newest}`).run(newSha, size, docId, oldSha, docId)
  else ctx.db.query(`UPDATE artifact_doc_versions SET sha256 = ?, size = ? WHERE doc_id = ? AND sha256 = ? AND version = ${newest}`).run(newSha, size, docId, oldSha, docId)
}
/** The hash of the file at `rel` now: '' when no file of artifact size is there (none, a folder, one over the limit);
 * null when it could not be read (then nothing is decided from it). */
function fileShaOf(ctx: AppContext, rel: string): string | null {
  try {
    const r = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(rel), rel, 'read', { mustExist: false })
    if (!r.exists || !r.st?.isFile() || r.st.size > ARTIFACT_MAX_BYTES) return ''
    return sha(readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes)
  } catch { return null }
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
        applyHash(ctx, j.doc_id, j.fv_id, j.old_sha, j.new_sha, j.size, j.path)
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
      else if (n.isFile() && isTboard(n.name)) { add.run(p); found++ }
      if (++entries % chunk === 0) await yieldNow()
    }
  }
  return { entries, found }
}
/** indexTboards at once, at most `max` entries: complete, or the folders left for an async walk. */
export function indexTboardsNow(ctx: AppContext, scope: string, max: number): { found: number; left: string[] } {
  const root = ctx.files.fx.root
  const add = ctx.db.query('INSERT OR IGNORE INTO artifact_reseal_files (path) VALUES (?)')
  let entries = 0, found = 0
  const stack: string[] = [scope]
  const left: string[] = []
  ctx.db.transaction(() => {
    while (stack.length) {
      const rel = stack.pop()!
      if (entries >= max) { left.push(rel); continue }
      let names: fs.Dirent[]
      try { names = fs.readdirSync(rel ? path.join(root, ...rel.split('/')) : root, { withFileTypes: true }) } catch { continue }
      for (const n of names) {
        // the limit inside a folder too: a flat folder of 50,000 entries is not looped over here; what is left of it
        // (and its subfolders) is walked after (an async walk of the whole folder: the index ignores repeats)
        if (entries >= max) { left.push(rel); break }
        const p = rel ? `${rel}/${n.name}` : n.name
        if (!rel && n.name === PRODUCT.systemDir) continue
        if (n.isDirectory()) stack.push(p)
        else if (n.isFile() && isTboard(n.name)) { add.run(p); found++ }
        entries++
      }
    }
  })()
  // a folder left whole is walked whole after: none of its subfolders on their own too
  return { found, left: outermost(left) }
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
  // the dashboards bound to a sheet at or under a scope (its pin's row, wherever it is now), by the links runs recorded
  // (artifact_reseal_links: no dashboard is read to find them; a dashboard no run saw yet is in the start's run)
  const bound = new Set<string>()
  if (!all) for (const sc of scopes) for (const k of boundUnder(ctx, sc)) bound.add(k)
  const out: Target[] = []
  for (const d of docs) {
    const hit = all || bound.has(d.id) || scopes.some((sc) => under(d.path, sc))
    if (hit) out.push({ path: d.path, doc: { id: d.id, ino: d.ino, dev: d.dev, birth_ms: d.birth_ms } })
  }
  const loose: string[] = all
    ? (ctx.db.query('SELECT path FROM artifact_reseal_files').all() as { path: string }[]).map((r) => r.path)
    : scopes.flatMap((sc) => (ctx.db.query("SELECT path FROM artifact_reseal_files WHERE path = ? OR substr(path, 1, length(?) + 1) = ? || '/'").all(sc, sc, sc) as { path: string }[]).map((r) => r.path))
  // and the .tboard files with no artifact row bound to a sheet there (their recorded sheets: `file:<path>`)
  for (const k of bound) if (k.startsWith('file:')) loose.push(k.slice(5))
  for (const p of new Set(loose)) {
    if (live.has(p) || ctx.db.query("SELECT 1 FROM artifact_docs WHERE state = 'live' AND path = ?").get(p)) continue
    // a dashboard in the trash: its kept versions are still its versions (their hashes move with them, so it opens
    // again when it comes back)
    const trashed = ctx.db.query("SELECT id, ino, dev, birth_ms FROM artifact_docs WHERE state = 'trashed' AND path = ?").get(p) as NonNullable<Target['doc']> | null
    out.push({ path: p, doc: trashed })
  }
  return out
}
/** The keys (linkKey) of the files bound to a sheet at or under `scope`, by the sheets runs recorded. */
function boundUnder(ctx: AppContext, scope: string): string[] {
  return (ctx.db.query("SELECT DISTINCT l.doc_id AS id FROM artifact_reseal_links l JOIN file_shares s ON s.id = l.link WHERE s.kind = 'file' AND (? = '' OR s.path = ? OR substr(s.path, 1, length(?) + 1) = ? || '/')").all(scope, scope, scope, scope) as { id: string }[]).map((r) => r.id)
}

// ── the run ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** Is this path backing off now (a skipped file waits for its next slot; nothing else waits for it)? */
const waiting = (st: State, p: string, now: number) => { const t = st.tries.get(p); return !!t && now < t.notBefore }

/** One file, counted: a skip uses a retry slot only when its slot was due (a kick between slots never counts). Its
 * first slice (the file itself) runs at once; its older versions slice by slice, with a yield between. */
async function attempt(ctx: AppContext, t: Target, people: readonly Principal[], force: boolean, failed: Set<string>): Promise<void> {
  const st = stateOf(ctx)
  if (!force && waiting(st, t.path, Date.now())) { failed.add(t.path); return }
  const entry = st.tries.get(t.path)
  let r: 'done' | 'retry' | 'final' | 'more'
  const cursor: Cursor = { after: null, retry: false }
  // the newest version now: a run that ends well has sealed everything through it (a version written meanwhile is the
  // next run's); a run for its readers (no `since`) drops the mark first: what was sealed was for other readers
  const top = t.doc ? (ctx.db.query('SELECT id, version FROM file_versions WHERE path = ? ORDER BY version DESC LIMIT 1').get(t.path) as { id: string; version: number } | null) : null
  if (t.doc && t.since === undefined) ctx.db.query('DELETE FROM artifact_reseal_marks WHERE doc_id = ?').run(t.doc.id)
  try {
    for (;;) {
      r = resealTarget(ctx, t, people, (entry?.n ?? 0) >= RETRIES_CLOSED, cursor)
      if (r !== 'more') break
      await yieldNow()
    }
    if (r === 'done' && cursor.retry) r = 'retry'
  } catch (err) { ctx.log.warn('sheet dashboard reseal failed', { path: t.path, err }); r = 'retry' }
  if (r === 'retry') {
    const n = (entry?.n ?? 0) + 1
    const notBefore = Date.now() + RETRY_MS[Math.min(n, RETRY_MS.length) - 1]!
    st.tries.set(t.path, { n, notBefore })
    ctx.db.query('INSERT OR REPLACE INTO artifact_reseal_tries (path, n, not_before) VALUES (?, ?, ?)').run(t.path, n, notBefore)
    failed.add(t.path)
  } else {
    if (entry) {
      st.tries.delete(t.path)
      ctx.db.query('DELETE FROM artifact_reseal_tries WHERE path = ?').run(t.path)
    }
    if (r === 'done' && t.doc) {
      // (a mark of a newer version that is still there stays)
      const was = markOf(ctx, t.doc.id, t.path)
      if (!was || was.version <= (top?.version ?? 0)) ctx.db.query('INSERT OR REPLACE INTO artifact_reseal_marks (doc_id, version, fv_id) VALUES (?, ?, ?)').run(t.doc.id, top?.version ?? 0, top?.id ?? null)
    }
  }
}

/** A dashboard's mark while it still counts: the very version row it names is there (a version number is used again
 * once the retention removed every version of a path; then the mark is dropped and everything is sealed). */
function markOf(ctx: AppContext, docId: string, rel: string): { version: number } | null {
  const m = ctx.db.query('SELECT version, fv_id FROM artifact_reseal_marks WHERE doc_id = ?').get(docId) as { version: number; fv_id: string | null } | null
  if (!m) return null
  const ok = m.fv_id === null
    ? m.version === 0 && !ctx.db.query('SELECT 1 FROM file_versions WHERE path = ? AND version <= 0').get(rel)
    : !!ctx.db.query('SELECT 1 FROM file_versions WHERE id = ? AND path = ? AND version = ?').get(m.fv_id, rel, m.version)
  if (!ok) { ctx.db.query('DELETE FROM artifact_reseal_marks WHERE doc_id = ?').run(docId); return null }
  return { version: m.version }
}

/** A skipped file's tries for paths no run finds any more (gone, its row gone): a new file at the path starts at 0. */
function forgetTries(ctx: AppContext, scopes: Iterable<string>, found: ReadonlySet<string>): void {
  const st = stateOf(ctx)
  for (const p of scopes) {
    if (!st.tries.has(p) || found.has(p)) continue
    st.tries.delete(p)
    ctx.db.query('DELETE FROM artifact_reseal_tries WHERE path = ?').run(p)
  }
}

/** The rows that wait: taken (deleted) and the skipped paths put back, once each, in one transaction. */
function settle(ctx: AppContext, ids: number[], failed: Set<string>): void {
  ctx.db.transaction(() => {
    const del = ctx.db.query('DELETE FROM artifact_reseal_dirty WHERE id = ?')
    for (const id of ids) del.run(id)
    // a skipped path waits for a run of everything again: a write's row (file_only) for it becomes one, and a row is put
    // back unless one of those is there already
    const full = ctx.db.query('UPDATE artifact_reseal_dirty SET file_only = 0 WHERE scope = ? AND file_only = 1')
    const put = ctx.db.query('INSERT INTO artifact_reseal_dirty (scope) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM artifact_reseal_dirty WHERE scope = ? AND file_only = 0)')
    for (const p of failed) { full.run(p); put.run(p, p) }
  })()
}

/** The path scopes waiting (not a whole-team row). The files a hook named itself (its write, its move: a scope that is
 * the file's own path) are sealed at once, in the step's microtask, before any other request runs; the others while
 * SYNC_BUDGET_MS lasts, then a file at a time with a yield between (a folder of hundreds of dashboards never holds the
 * server up). Also while a whole-team run is between two files. */
async function runScoped(ctx: AppContext, force: boolean): Promise<void> {
  const st = stateOf(ctx)
  const now = Date.now()
  const rows = (ctx.db.query("SELECT id, scope, file_only FROM artifact_reseal_dirty WHERE scope != '' ORDER BY id").all() as { id: number; scope: string; file_only: number }[])
    .filter((r) => !st.taken.has(r.id) && (force || !waiting(st, r.scope, now)))
  if (!rows.length) return
  for (const r of rows) st.taken.add(r.id)
  const failed = new Set<string>()
  try {
    const people = activePeople(ctx.db)
    const full = outermost(rows.filter((r) => !r.file_only).map((r) => r.scope))
    // a write of a .tboard (its readers unchanged): that file and its newest kept version, unless a full scope covers it
    const writes = [...new Set(rows.filter((r) => r.file_only && !full.some((sc) => under(r.scope, sc))).map((r) => r.scope))]
    const targets: Target[] = [...targetsOf(ctx, full)]
    // a dashboard with a mark and no tries pending: the versions newer than its mark; else everything
    if (writes.length) {
      for (const t of targetsOf(ctx, writes)) {
        if (!writes.includes(t.path)) continue
        const mark = t.doc && !st.tries.has(t.path) ? markOf(ctx, t.doc.id, t.path) : null
        targets.push(mark ? { ...t, since: mark.version } : t)
      }
    }
    const own = new Set(rows.map((r) => r.scope))
    // the files a hook named first
    targets.sort((a, b) => Number(own.has(b.path)) - Number(own.has(a.path)))
    const done = new Set<string>()
    forgetTries(ctx, own, new Set(targets.map((t) => t.path)))
    const t0 = Date.now()
    for (const t of targets) {
      if (done.has(t.path)) continue
      done.add(t.path)
      if (!own.has(t.path) && Date.now() - t0 >= (budgetForTests ?? SYNC_BUDGET_MS)) { await yieldNow(); yieldHookForTests?.() }
      await attempt(ctx, t, people, force, failed)
    }
    settle(ctx, rows.map((r) => r.id), failed)
  } finally { for (const r of rows) st.taken.delete(r.id) }
}

/** Tests only: what runs at a path-scope run's yield (another request's change meanwhile). */
let yieldHookForTests: (() => void) | null = null
export const setResealYieldHookForTests = (f: (() => void) | null) => { yieldHookForTests = f }
/** Tests only: the synchronous budget of a path-scope run (null: SYNC_BUDGET_MS). */
let budgetForTests: number | null = null
export const setResealBudgetForTests = (ms: number | null) => { budgetForTests = ms }

async function runOnce(ctx: AppContext, force: boolean): Promise<void> {
  const st = stateOf(ctx)
  repairJournal(ctx)
  // 1. what a hook named: its own files at once
  await runScoped(ctx, force)
  // 2. a whole-team run (an account, a group, a setting, the start): a file at a time, yielding between files
  const all = ctx.db.query("SELECT id FROM artifact_reseal_dirty WHERE scope = '' ORDER BY id").all() as { id: number }[]
  if (!all.length) return
  const failed = new Set<string>()
  const people = activePeople(ctx.db)
  st.yielding = true
  try {
    const everything = targetsOf(ctx, [''])
    forgetTries(ctx, [...st.tries.keys()], new Set(everything.map((t) => t.path)))
    for (const t of everything) {
      await yieldNow()
      await attempt(ctx, t, people, force, failed)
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
    if (st.yielding) void runScoped(ctx, !!o.force).catch((err) => ctx.log.warn('sheet dashboard reseal failed', { err }))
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
export const resetResealMemo = (ctx?: AppContext) => { unbound.clear(); if (ctx) { stateOf(ctx).tries.clear(); stateOf(ctx).told.clear(); ctx.db.query('DELETE FROM artifact_reseal_tries').run() } }
/** Tests: blobs and files read by sealing so far. */
export const resealReads = (ctx: AppContext) => stateOf(ctx).reads
/** Tests: how many retry slots a file used. */
export const resealTries = (ctx: AppContext, rel: string) => stateOf(ctx).tries.get(rel)?.n ?? 0


/** A .tboard that cannot be served now: sealing it failed, or it waits for its next try (503, try again shortly). */
export const resealRefusal = () => new HttpError('unavailable', undefined, { params: { reason: 'sealing' }, retryAfter: 5 })

/** The newest waiting row that covers `rel` (its path, a folder above it, a sheet it is bound to), with its artifact
 * row; null when none does. */
function coverOf(ctx: AppContext, rel: string): { newest: number; doc: { id: string; ino: number | null; dev: number | null; birth_ms: number | null } | null } | null {
  const rows = ctx.db.query('SELECT id, scope FROM artifact_reseal_dirty').all() as { id: number; scope: string }[]
  if (!rows.length) return null
  const doc = ctx.db.query("SELECT id, ino, dev, birth_ms FROM artifact_docs WHERE state IN ('live', 'trashed') AND path = ? ORDER BY state = 'live' DESC").get(rel) as { id: string; ino: number | null; dev: number | null; birth_ms: number | null } | null
  // the sheets it reads, where they are now
  const sheets = (ctx.db.query("SELECT s.path FROM artifact_reseal_links l JOIN file_shares s ON s.id = l.link WHERE l.doc_id = ? AND s.kind = 'file'").all(doc ? doc.id : `file:${rel}`) as { path: string }[]).map((r) => r.path)
  let newest = 0
  for (const r of rows) if (under(rel, r.scope) || sheets.some((p) => under(p, r.scope))) newest = Math.max(newest, r.id)
  return newest ? { newest, doc } : null
}
/** Is `rel` known (by its identity now) to need no sealed copy (sealedViewOf answered null for these very bytes)? */
function viewKnownNone(ctx: AppContext, rel: string): boolean {
  if (!ctx.db.query("SELECT 1 FROM artifact_docs WHERE state = 'live' AND path = ?").get(rel)) return true
  const known = stateOf(ctx).views.get(rel)
  if (!known || known.view !== null) return false
  try { const st = fs.lstatSync(path.join(ctx.files.fx.root, ...rel.split('/'))); return known.id === `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}` } catch { return false }
}
/** Does `rel` still wait for a seal a read would do (a waiting row covers it, newer than what a read sealed)? */
function pendingFor(ctx: AppContext, rel: string): boolean {
  try { const c = coverOf(ctx, rel); return !!c && (stateOf(ctx).readSealed.get(rel) ?? 0) < c.newest } catch { return true }
}

/**
 * Before a .tboard's raw bytes (or one kept version's) are served to anyone: when a waiting row covers it (its path, a
 * folder above it, or a sheet it is bound to, as targetsOf decides), what is served is sealed now: the file itself, or
 * that one version (`fvId`), nothing else (the run seals the rest, kicked now). Fails closed: what cannot be sealed now,
 * or a path waiting for its next try (backing off), is refused (resealRefusal). A seal already done for the newest row
 * that covers it is not done again. 'sealed': the served bytes were rewritten (a stream that checked them before must
 * answer "try again").
 */
export function sealBeforeRead(ctx: AppContext, rel: string, o: { fvId?: string; people?: readonly Principal[] } = {}): 'none' | 'sealed' {
  if (!isTboard(rel)) return 'none'
  const st = stateOf(ctx)
  let t: Target | undefined
  let newest = 0
  const key = o.fvId ? `fv:${o.fvId}` : rel
  try {
    const c = coverOf(ctx, rel)
    if (!c) return 'none'
    newest = c.newest
    if ((st.readSealed.get(key) ?? 0) >= newest) return 'none'
    t = { path: rel, doc: c.doc ? { id: c.doc.id, ino: c.doc.ino, dev: c.doc.dev, birth_ms: c.doc.birth_ms } : null, only: o.fvId ? { fvId: o.fvId } : 'file' }
  } catch (err) { tellOnce(ctx, rel, 'could not check before a read'); ctx.log.warn('sheet dashboard reseal: a read refused', { path: rel, err }); throw resealRefusal() }
  // waiting for its next try: never served as it is
  if (waiting(st, rel, Date.now())) throw resealRefusal()
  const before = st.writes
  try {
    const cursor: Cursor = { after: null, retry: false }
    const r = resealTarget(ctx, t, o.people ?? activePeople(ctx.db), (st.tries.get(rel)?.n ?? 0) >= RETRIES_CLOSED, cursor)
    if (r === 'retry' || cursor.retry) { tellOnce(ctx, rel, 'refused before a read: it could not be sealed now'); throw resealRefusal() }
  } catch (err) {
    if (err instanceof HttpError) throw err
    tellOnce(ctx, rel, 'refused before a read: sealing failed')
    throw resealRefusal()
  }
  if (st.readSealed.size > 10_000) st.readSealed.clear()
  st.readSealed.set(key, newest)
  // the rest (its other versions, other files) is the run's: now
  queueMicrotask(() => { void kickReseal(ctx) })
  return st.writes !== before ? 'sealed' : 'none'
}

/** Before the files at or under `scope` are read in bulk (the AI's grep, a zip): the .tboard files there that a waiting
 * row covers are sealed now (each its file itself), the active people loaded once, within BULK_BUDGET_MS; those that
 * cannot be sealed now (refused, backing off) or that are past the budget are returned, to be left out of the read
 * (and said so), never a refusal of the whole read. Nothing waits: nothing done. */
export function sealUnderBeforeRead(ctx: AppContext, scope: string, o: { visible?: (rel: string) => boolean } = {}): string[] {
  const paths = (ctx.db.query("SELECT path FROM artifact_reseal_files WHERE ? = '' OR path = ? OR substr(path, 1, length(?) + 1) = ? || '/'").all(scope, scope, scope, scope) as { path: string }[]).map((r) => r.path)
  if (!paths.length) return []
  const people = activePeople(ctx.db)
  const left: string[] = []
  const t0 = Date.now()
  for (const p of paths) {
    if (o.visible && !o.visible(p)) continue
    // past the budget: left out unless known to need nothing (nothing waits for it, and its bytes are known its own)
    if (Date.now() - t0 >= (bulkBudgetForTests ?? BULK_BUDGET_MS)) { if (pendingFor(ctx, p) || !viewKnownNone(ctx, p)) left.push(p); continue }
    try { sealBeforeRead(ctx, p, { people }) } catch { left.push(p); continue }
    // bytes that are not the dashboard's own: a bulk read reads the disk, so it leaves them out
    try { if (sealedViewOf(ctx, p)) left.push(p) } catch { left.push(p) }
  }
  if (left.length) queueMicrotask(() => { void kickReseal(ctx) })
  return left
}
/** a bulk read seals dashboards for this long at most; the rest are left out of it while they are prepared */
const BULK_BUDGET_MS = 50
let bulkBudgetForTests: number | null = null
export const setResealBulkBudgetForTests = (ms: number | null) => { bulkBudgetForTests = ms }

/** A dashboard whose current bytes are not its own (written outside artifact_doc: a Files save, an upload over it, a
 * folder sync's push) is never rewritten (its pins stay), but none of its values is served either: a read gets a copy
 * with every bound slot a stand-in, made from those bytes and kept under the data folder by its hash. null: the file
 * is the dashboard's own (sealed in place as usual), not a dashboard, or holds no binding. Known answers are kept by the
 * file's identity (inode, size, times), so a read of an unchanged file hashes nothing. */
export function sealedViewOf(ctx: AppContext, rel: string): { abs: string; st: fs.Stats } | null {
  if (!isTboard(rel)) return null
  const doc = ctx.db.query("SELECT id FROM artifact_docs WHERE state = 'live' AND path = ?").get(rel) as { id: string } | null
  if (!doc) return null
  let r
  try { r = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(rel), rel, 'read') } catch { return null }
  if (!r.exists || !r.st?.isFile() || r.st.size > ARTIFACT_MAX_BYTES) return null
  const st = stateOf(ctx)
  const id = `${r.st.ino}:${r.st.size}:${r.st.mtimeMs}:${r.st.ctimeMs}`
  const known = st.views.get(rel)
  let view: string | null
  if (known && known.id === id) view = known.view
  else {
    view = null
    const cur = readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes
    const latest = ctx.db.query('SELECT sha256 FROM artifact_doc_versions WHERE doc_id = ? ORDER BY version DESC LIMIT 1').get(doc.id) as { sha256: string } | null
    if (!latest || latest.sha256 !== sha(cur)) {
      const s = sealBytes(ctx, cur, rel, [], { closed: true, droppable: false, onLinks: () => {} })
      if (s.kind === 'sealed') {
        const dir = path.join(ctx.config.dataDir, 'reseal-views')
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
        view = path.join(dir, `${sha(s.bytes)}.tboard`)
        if (!fs.existsSync(view)) { const tmp = `${view}.${process.pid}.tmp`; fs.writeFileSync(tmp, s.bytes, { mode: 0o600 }); fs.renameSync(tmp, view); pruneViews(dir) }
      }
    }
    if (st.views.size > 10_000) st.views.clear()
    st.views.set(rel, { id, view })
  }
  if (!view) return null
  try {
    // (in use: kept from the pruning, pruneViews)
    const now = new Date()
    try { fs.utimesSync(view, now, now) } catch { /* read only now: served all the same */ }
    return { abs: view, st: fs.lstatSync(view) }
  } catch { st.views.delete(rel); return sealedViewOf(ctx, rel) }
}
/** sealed copies not served for this long are removed (at most once an hour, when a copy is made) */
const VIEW_KEEP_MS = 7 * 24 * 3600_000
let viewsPrunedAt = 0
function pruneViews(dir: string): void {
  if (Date.now() - viewsPrunedAt < 3600_000) return
  viewsPrunedAt = Date.now()
  try {
    for (const n of fs.readdirSync(dir)) {
      const f = path.join(dir, n)
      try { if (Date.now() - fs.lstatSync(f).mtimeMs > VIEW_KEEP_MS) fs.rmSync(f, { force: true }) } catch { /* gone */ }
    }
  } catch { /* no folder */ }
}
/** Tests only: prune now the copies older than `keepMs` (-1: all), and forget the answers known. */
export function pruneViewsForTests(ctx: AppContext, keepMs: number): void {
  const dir = path.join(ctx.config.dataDir, 'reseal-views')
  for (const n of fs.existsSync(dir) ? fs.readdirSync(dir) : []) { const f = path.join(dir, n); if (Date.now() - fs.lstatSync(f).mtimeMs > keepMs) fs.rmSync(f, { force: true }) }
  stateOf(ctx).views.clear()
}

/** The teams by their root (a stream knows only the absolute path it serves). */
const byRoot = new Map<string, AppContext>()
/** A stream of `abs` is about to start (team-files/download.ts streamFile, stream-checked.ts): a team's .tboard is
 * sealed first; when that rewrote it, the stream (which checked the old file) answers "try again" (503) and the next
 * request gets the sealed bytes. Nothing under .system/ (a kept version is sealed by its download's own check,
 * versionFile; a room's copy was sealed when it was made). */
function beforeStreamOf(abs: string): string | null {
  const tp = teamPathOf(abs)
  if (!tp || !tp.segs.length || tp.segs[0] === PRODUCT.systemDir) return null
  const ctx = byRoot.get(tp.root)
  if (!ctx) return null
  const rel = tp.segs.join('/')
  if (!isTboard(rel)) return null
  if (sealBeforeRead(ctx, rel) === 'sealed') throw resealRefusal()
  // bytes that are not the dashboard's own: the stream serves its sealed copy instead
  try { return sealedViewOf(ctx, rel)?.abs ?? null } catch { throw resealRefusal() }
}

/** A .tboard's bytes copied out of the team folder (a room's copy, rooms/files.ts fromTeamFile): every bound slot a
 * stand-in (the room's people are not asked about the sheet); null when there is nothing to seal. */
export function sealedCopy(ctx: AppContext, rel: string, raw: Buffer): Buffer | null {
  if (!isTboard(rel)) return null
  try {
    const s = sealBytes(ctx, raw, rel, [], { closed: true, droppable: false, onLinks: () => {} })
    return s.kind === 'sealed' ? s.bytes : null
  } catch {
    // the template's own stand-ins could not be made: every bound tile's values a stand-in all the same (it throws when
    // even that fails: the caller refuses the copy, never keeps it raw)
    const json = JSON.parse(raw.toString('utf8')) as { content?: { tiles?: { bind?: Record<string, unknown>; slots?: Record<string, unknown> }[] } }
    const tiles = json.content?.tiles
    if (!Array.isArray(tiles)) return null
    for (const tile of tiles) if (tile?.bind && tile.slots && typeof tile.slots === 'object') for (const [k, v] of Object.entries(tile.slots)) tile.slots[k] = genericStandIn(v, tile.bind)
    return Buffer.from(JSON.stringify(json), 'utf8')
  }
}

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
  /** a copied or restored folder: up to WALK_SYNC entries at once (in this step: its run seals them at once), the rest
   * walked in chunks after */
  const walkNow = (scope: string) => {
    try { const r = indexTboardsNow(ctx, scope, walkSyncForTests ?? WALK_SYNC); for (const left of r.left) walk(left) } catch (err) { ctx.log.warn('sheet dashboard reseal: a folder walk failed', { scope, err }) }
  }
  onSharesChanged(ctx.db, soon)
  onBeforeRawRead(ctx.db, (rel, o) => { sealBeforeRead(ctx, rel, o) })
  onCopyOut(ctx.db, (rel, raw) => sealedCopy(ctx, rel, raw))
  onBeforeRawReadUnder(ctx.db, (scope, o) => sealUnderBeforeRead(ctx, scope, o))
  onSealedView(ctx.db, (rel) => sealedViewOf(ctx, rel))
  byRoot.set(ctx.files.fx.root, ctx)
  onBeforeStream(beforeStreamOf)
  ctx.onClose(() => { if (byRoot.get(ctx.files.fx.root) === ctx) byRoot.delete(ctx.files.fx.root) })
  onAccessChange((c) => { if (c === ctx) soon() })
  onFileEvent(ctx.db, (e) => {
    const d = (e.detail ?? {}) as Record<string, unknown>
    const moved = typeof d.movedFrom === 'string'
    const restored = e.action === 'restore'
    const tboard = isTboard(e.path) && (e.action === 'create' || e.action === 'upload' || e.action === 'update' || e.action === 'conflict')
    const folderMade = d.folder === true && (e.action === 'create' || e.action === 'restore')
    if (!moved && !restored && !tboard && !folderMade) return
    try {
      // a write of the .tboard itself (no move, no restore): its readers did not change
      markReseal(ctx, e.path, { fileOnly: tboard && !moved && !restored })
      if (moved) markReseal(ctx, d.movedFrom as string)
    } catch (err) { ctx.log.warn('sheet dashboard reseal: could not mark', { err }); return }
    // a copied or restored folder: its .tboard files are not in the index yet (the folder is in place once the step
    // returns: the walk runs in the microtask before the run)
    if (folderMade && !moved) queueMicrotask(() => walkNow(e.path))
    soon()
  })
  const st = stateOf(ctx)
  st.poll = setInterval(() => {
    if (st.running) return
    try { if (due(ctx)) void kickReseal(ctx) } catch { /* the database is closing */ }
  }, POLL_MS)
  ;(st.poll as { unref?: () => void }).unref?.()
  ctx.onClose(() => { if (st.poll) clearInterval(st.poll); st.poll = null })
  // at start: everything once (a run that stopped, rows from before, a server that ran without this), and a walk of the
  // whole team folder in chunks for .tboard files no event named (copied onto the disk, a partial restore, pruned events)
  try {
    markReseal(ctx, '')
    void indexTboards(ctx, '').then((r) => {
      try {
        ctx.log.info('sheet dashboard reseal: the team folder was walked for .tboard files', r)
        if (r.found) { markReseal(ctx, ''); soon() }
      } catch { /* closing */ }
    }, (err) => ctx.log.warn('sheet dashboard reseal: the team folder walk failed (tried again at the next start)', { err }))
  } catch { /* no table: an old database copy */ }
  soon()
}
