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
//   When        at once after the change (a microtask: the step that changed it has returned, no other request ran
//               yet) when a hook saw it; within POLL_MS for a change only the triggers saw (an account made); at start.
//               A run of a few files is synchronous; a long one yields between files.
//   Which       a row's scope is a path: the dashboards at or under it and those bound to a sheet at or under it, and
//               the .tboard files there with no artifact row (a Files copy, a conflict copy, an upload). '' : all.
//   What        the file and every kept file version (.system/history blobs) that hold a binding, sealed with
//               hideNarrower against where the file is NOW and who it is shared with now; a slot it hides becomes its
//               stand-in, everything else stays as it was. Written only when the bytes change (idempotent).
//   Safely      the pins a version reads are checked first (FileShares.confirmPin: a pin open() would still accept is
//               never judged on the folder rules alone); the newest file is sealed only while it is the artifact's own
//               (its pin, and the newest version's hash); its share is re-pinned only when it was that file. All bytes
//               are planned first, then journalled, written (a temp name, then a rename), and the hashes moved in one
//               transaction (file_versions, artifact_doc_versions, artifact_docs); a run that stopped in between is
//               finished from the journal first, and a version row whose hash is not its blob's is repaired.
//   Quietly     no audit row, no notice, no file event; shares are only looked at (a pin is checked as any open()
//               would). The folder sync's history drops the replaced blobs at night (sync/purge-due.ts 'sealed').
//   Failing     a reader error (an unreadable blob, a pin that cannot be checked, hideNarrower throwing) skips that
//               file and tries again later (RETRY_MS); after RETRIES_CLOSED tries it seals every bound slot (closed).
//               A history blob that is not JSON but names a binding leaves the history.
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
/** a run of more files than this yields between them */
const SYNC_TARGETS_MAX = 20
/** a skipped file is tried again after these waits; past them it is sealed closed */
const RETRY_MS = [1000, 5000, 30_000, 120_000, 600_000]
export const RETRIES_CLOSED = RETRY_MS.length
/** entries looked at in one folder scope (a copied folder) */
const WALK_MAX = 5000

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
  /** rows a failed run put back wait until then (a new change does not wait) */
  notBefore: number
  /** tries of a skipped file (by path) */
  tries: Map<string, number>
  /** the pins each dashboard's versions read (by artifact id, with the newest version when it was read) */
  links: Map<string, { version: number; links: Set<string> }>
}
const states = new WeakMap<AppContext, State>()
const stateOf = (ctx: AppContext): State => {
  let s = states.get(ctx)
  if (!s) { s = { running: null, again: false, poll: null, notBefore: 0, tries: new Map(), links: new Map() }; states.set(ctx, s) }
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
function sealBytes(ctx: AppContext, raw: Buffer, place: string, people: readonly Principal[], o: { closed: boolean; history: boolean; onLinks: (links: string[]) => void }): Sealed {
  const key = sha(raw)
  if (unbound.has(key)) return { kind: 'same' }
  let json: Record<string, unknown>
  try { json = JSON.parse(raw.toString('utf8')) as Record<string, unknown> } catch {
    // not JSON: a history blob that names a binding leaves the history (it cannot be sealed); anything else is not ours
    if (o.history && raw.includes('"bind"')) return { kind: 'drop' }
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
interface Write { fvId: string | null; segs: string[]; oldSha: string; newSha: string; bytes: Buffer; old: Buffer }
interface Repair { fvId: string; oldSha: string; newSha: string; size: number }
interface Drop { fvId: string; storage: string }

/** Seal one dashboard (or a .tboard with no artifact row) and its kept versions. 'retry': (some of it) skipped for now. */
function resealTarget(ctx: AppContext, tgt: Target, people: readonly Principal[], closed: boolean): 'done' | 'retry' {
  const root = ctx.files.fx.root
  let r
  try { r = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(tgt.path), tgt.path, 'read') } catch { return 'done' }
  if (!r.exists || !r.st!.isFile()) return 'done'
  const seenLinks = tgt.doc ? linksOf(ctx, { id: tgt.doc.id, path: tgt.path }) : new Set<string>()
  const onLinks = (links: string[]) => { for (const l of links) seenLinks.add(l) }
  const writes: Write[] = []
  const repairs: Repair[] = []
  const drops: Drop[] = []
  let retry = false
  // the kept versions (.system/history blobs of this path)
  const fvs = ctx.db.query('SELECT id, sha256, storage_path FROM file_versions WHERE path = ? AND storage_path IS NOT NULL').all(tgt.path) as { id: string; sha256: string; storage_path: string }[]
  for (const v of fvs) {
    if (!v.storage_path.startsWith(`${PRODUCT.systemDir}/history/`)) continue
    let raw: Buffer
    try { raw = readRegular(path.join(root, ...v.storage_path.split('/')), ARTIFACT_MAX_BYTES + 1).bytes } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') continue
      retry = true
      continue
    }
    const h = sha(raw)
    // a row whose hash is not its blob's (a run that stopped before its hashes moved): the blob is the truth
    if (h !== v.sha256) repairs.push({ fvId: v.id, oldSha: v.sha256, newSha: h, size: raw.length })
    const s = sealBytes(ctx, raw, tgt.path, people, { closed, history: true, onLinks })
    if (s.kind === 'retry') { retry = true; continue }
    if (s.kind === 'drop') { drops.push({ fvId: v.id, storage: v.storage_path }); continue }
    if (s.kind === 'sealed') writes.push({ fvId: v.id, segs: v.storage_path.split('/'), oldSha: h, newSha: sha(s.bytes), bytes: s.bytes, old: raw })
  }
  // the file itself: only while it is the artifact's own (pinned to it, and the newest version's bytes); a file changed
  // or replaced outside the app is never adopted (store.ts openDoc refuses it too)
  let cur: Buffer | null = null
  try { cur = readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes } catch { retry = true }
  let shareId: string | null = null
  if (cur) {
    const curSha = sha(cur)
    let mine = true
    if (tgt.doc) {
      const latest = ctx.db.query('SELECT sha256 FROM artifact_doc_versions WHERE doc_id = ? ORDER BY version DESC LIMIT 1').get(tgt.doc.id) as { sha256: string } | null
      mine = !!latest && latest.sha256 === curSha && samePin(tgt.doc, r.st!)
    }
    if (mine) {
      const s = sealBytes(ctx, cur, tgt.path, people, { closed, history: false, onLinks })
      if (s.kind === 'retry') retry = true
      else if (s.kind === 'sealed') {
        // the file's own share is re-pinned after only when it is this file now
        shareId = fileSharesOf(ctx).stillPinned(tgt.path, curSha)
        writes.push({ fvId: null, segs: r.segs, oldSha: curSha, newSha: sha(s.bytes), bytes: s.bytes, old: cur })
      }
    }
  }
  if (writes.length || repairs.length || drops.length) commit(ctx, tgt, writes, repairs, drops, shareId)
  return retry ? 'retry' : 'done'
}

/** Tests only: what fails between a run's writes and its hashes (a server stopped there). */
let failAfterWritesForTests: (() => void) | null = null
export const setResealFailAfterWritesForTests = (f: (() => void) | null) => { failAfterWritesForTests = f }

/** Journal, write, then move the hashes in one transaction (see the header). Synchronous from the plan to the end. */
function commit(ctx: AppContext, tgt: Target, writes: Write[], repairs: Repair[], drops: Drop[], shareId: string | null): void {
  const db = ctx.db
  const root = ctx.files.fx.root
  const ids = db.transaction(() => writes.map((w) => Number(db.query('INSERT INTO artifact_reseal_journal (doc_id, path, fv_id, old_sha, new_sha, size) VALUES (?,?,?,?,?,?)')
    .run(tgt.doc?.id ?? null, tgt.path, w.fvId, w.oldSha, w.newSha, w.bytes.length).lastInsertRowid)))()
  for (const w of writes) writeAt(root, w.segs, w.bytes)
  failAfterWritesForTests?.()
  const fileWrite = writes.find((w) => w.fvId === null)
  db.transaction(() => {
    for (const rp of repairs) applyHash(ctx, tgt.doc?.id ?? null, rp.fvId, rp.oldSha, rp.newSha, rp.size)
    for (const w of writes) applyHash(ctx, tgt.doc?.id ?? null, w.fvId, w.oldSha, w.newSha, w.bytes.length)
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
/** The .tboard files at or under `scope` (a bounded walk; a file scope is itself). */
function tboardsUnder(ctx: AppContext, scope: string): string[] {
  if (!scope || scope.split('/')[0] === PRODUCT.systemDir) return []
  let r
  try { r = authorize(ctx.files.fx, ctx.files.rules(), keeperOf(scope), scope, 'read') } catch { return [] }
  if (!r.exists) return []
  if (r.st!.isFile()) return r.rel.endsWith(EXT) ? [r.rel] : []
  const out: string[] = []
  let seen = 0
  const walk = (abs: string, rel: string) => {
    let names: fs.Dirent[]
    try { names = fs.readdirSync(abs, { withFileTypes: true }) } catch { return }
    for (const n of names) {
      if (++seen > WALK_MAX) return
      const p = `${rel}/${n.name}`
      if (n.isDirectory()) walk(path.join(abs, n.name), p)
      else if (n.isFile() && n.name.endsWith(EXT)) out.push(p)
    }
  }
  walk(r.abs, r.rel)
  return out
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
    const j = JSON.parse(readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes.toString('utf8')) as { template?: { id?: string; version?: number }; content?: unknown }
    const t = j.template?.id ? resolveTemplate(ctx.db, j.template.id, j.template.version) : null
    if (t) for (const l of bindLinks(t, j.content)) links.add(l)
  } catch { /* unreadable now: what was seen before */ }
  st.links.set(d.id, { version: v, links })
  return links
}

/** The files a run of these scopes looks at: the live dashboards at or under a scope or bound to a sheet there, and
 * the .tboard files there with no live artifact row. */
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
  // .tboard files with no artifact row (a Files copy, a conflict copy, an upload)
  const loose = new Set<string>()
  if (all) {
    for (const r of ctx.db.query("SELECT DISTINCT path FROM file_events WHERE path LIKE ? AND action IN ('create', 'upload', 'update', 'restore')").all(`%${EXT}`) as { path: string }[]) loose.add(r.path)
    for (const r of ctx.db.query("SELECT DISTINCT path FROM file_events WHERE action IN ('create', 'restore') AND json_extract(detail, '$.folder') = 1").all() as { path: string }[]) for (const p of tboardsUnder(ctx, r.path)) loose.add(p)
  } else for (const sc of scopes) for (const p of tboardsUnder(ctx, sc)) loose.add(p)
  for (const p of loose) if (!live.has(p) && !ctx.db.query("SELECT 1 FROM artifact_docs WHERE state = 'live' AND path = ?").get(p)) out.push({ path: p, doc: null })
  return out
}

// ── the run ───────────────────────────────────────────────────────────────────────────────────────────────────────
const yieldNow = () => new Promise<void>((r) => setImmediate(r))

async function runOnce(ctx: AppContext): Promise<void> {
  const st = stateOf(ctx)
  repairJournal(ctx)
  const rows = ctx.db.query('SELECT id, scope FROM artifact_reseal_dirty ORDER BY id').all() as { id: number; scope: string }[]
  if (!rows.length) return
  const maxId = rows.at(-1)!.id
  const scopes = rows.some((r) => r.scope === '') ? [''] : [...new Set(rows.map((r) => r.scope))]
  const list = targetsOf(ctx, scopes)
  // the active people once a run (embedNarrowerFor's readers), not once a file
  const people = activePeople(ctx.db)
  const failed: string[] = []
  for (const [i, t] of list.entries()) {
    if (list.length > SYNC_TARGETS_MAX && i > 0) await yieldNow()
    const tries = st.tries.get(t.path) ?? 0
    let r: 'done' | 'retry'
    try { r = resealTarget(ctx, t, people, tries >= RETRIES_CLOSED) } catch (err) { ctx.log.warn('sheet dashboard reseal failed', { path: t.path, err }); r = 'retry' }
    if (r === 'retry') { st.tries.set(t.path, tries + 1); failed.push(t.path) } else st.tries.delete(t.path)
  }
  ctx.db.transaction(() => {
    ctx.db.query('DELETE FROM artifact_reseal_dirty WHERE id <= ?').run(maxId)
    for (const p of failed) markReseal(ctx, p)
  })()
  if (failed.length) {
    const n = Math.max(...failed.map((p) => st.tries.get(p) ?? 1))
    st.notBefore = Date.now() + RETRY_MS[Math.min(n, RETRY_MS.length) - 1]!
  } else st.notBefore = 0
}

/** Run now (or once more after the run going on). Resolves when the work waiting now is done. */
export function kickReseal(ctx: AppContext): Promise<void> {
  const st = stateOf(ctx)
  if (st.running) { st.again = true; return st.running }
  st.running = (async () => {
    try {
      do { st.again = false; await runOnce(ctx) } while (st.again && Date.now() >= st.notBefore)
    } catch (err) { ctx.log.warn('sheet dashboard reseal failed', { err }) } finally { st.running = null }
  })()
  return st.running
}

/** Tests: everything waiting now (a retry's wait too), and wait for it. */
export async function flushReseal(ctx: AppContext): Promise<void> {
  const st = stateOf(ctx)
  if (st.running) await st.running
  st.notBefore = 0
  await kickReseal(ctx)
}
/** Does something wait? */
export const resealPending = (ctx: AppContext) => !!ctx.db.query('SELECT 1 FROM artifact_reseal_dirty LIMIT 1').get()
/** Every dashboard now (tests; a start does the same). */
export async function resealAll(ctx: AppContext): Promise<void> { markReseal(ctx, ''); await flushReseal(ctx) }
/** Tests only: forget the blobs known to hold no binding, the tries and the pins seen. */
export const resetResealMemo = (ctx?: AppContext) => { unbound.clear(); if (ctx) { stateOf(ctx).tries.clear(); stateOf(ctx).links.clear() } }
/** Tests: how often a file was skipped. */
export const resealTries = (ctx: AppContext, rel: string) => stateOf(ctx).tries.get(rel) ?? 0

const registered = new WeakSet<AppContext>()
/** The triggers (see the header). Once per server: everything at start, the hooks, and the poll. */
export function registerSheetReseal(ctx: AppContext): void {
  if (registered.has(ctx)) return
  registered.add(ctx)
  const soon = () => queueMicrotask(() => { void kickReseal(ctx) })
  onSharesChanged(ctx.db, soon)
  onAccessChange((c) => { if (c === ctx) soon() })
  onFileEvent(ctx.db, (e) => {
    const d = (e.detail ?? {}) as Record<string, unknown>
    const moved = typeof d.movedFrom === 'string'
    const restored = e.action === 'restore'
    const tboard = e.path.endsWith(EXT) && (e.action === 'create' || e.action === 'upload' || e.action === 'update')
    const folderMade = d.folder === true && e.action === 'create'
    if (!moved && !restored && !tboard && !folderMade) return
    try {
      markReseal(ctx, e.path)
      if (moved) markReseal(ctx, d.movedFrom as string)
    } catch (err) { ctx.log.warn('sheet dashboard reseal: could not mark', { err }); return }
    soon()
  })
  const st = stateOf(ctx)
  st.poll = setInterval(() => {
    if (st.running || Date.now() < st.notBefore) return
    try { if (resealPending(ctx)) void kickReseal(ctx) } catch { /* the database is closing */ }
  }, POLL_MS)
  ;(st.poll as { unref?: () => void }).unref?.()
  ctx.onClose(() => { if (st.poll) clearInterval(st.poll); st.poll = null })
  // at start: everything once (a run that stopped, rows from before, a server that ran without this)
  try { markReseal(ctx, '') } catch { /* no table: an old database copy */ }
  soon()
}
