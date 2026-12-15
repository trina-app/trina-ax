// A sheet dashboard's file and its history sealed again when its audience may have widened (decision
// docs/decisions/20261215-sheet-dashboard-reseal.md; it replaces the raw-file trade-off of
// docs/decisions/20261214-artifacts-sheet-dashboards.md).
//
// A save already keeps a bound slot's values in the version only where everyone who reads the dashboard reads the sheet
// too (sheet-bind.ts hideNarrower). Afterwards the dashboard may be moved or renamed into a wider folder, restored from
// the trash, or it (or a folder above it) shared, its share widened or resumed, or the sheet's own readers narrowed.
// Every page of the app then shows stand-ins, but the raw `.tboard` and its file versions (.system/history, readable
// through the file's history by its folder's readers) kept the values. Here they are sealed again:
//
//   When  a file event of a move or a trash restore (a dashboard, or a folder holding one, may have gone somewhere
//         wider; or a sheet somewhere narrower) and every share or access change (files/shares.ts onSharesChanged:
//         grants, file shares, folder shares up the tree, pauses and resumes, folder rules). One run soon after, for
//         every live dashboard (a team has few; versions with no binding are remembered and never read again).
//   What  the file and every kept version with a binding: hideNarrower against where the dashboard is NOW and who it
//         is shared with now; a slot it hides becomes its stand-in, everything else stays byte for byte as it was
//         (the JSON is written the way store.ts writes it). Nothing is written when nothing changes (idempotent).
//   How   in place: the file is written over without a new history row (the sealed bytes are not a new version), each
//         version's blob is written over at its own place, and the hashes follow in one transaction (file_versions,
//         artifact_doc_versions, the artifact's pin, the dashboard's own share pin), so every version still opens and
//         the history keeps its rows, authors and times. No audit, no notice, no file event, no share change.
//   Fail  an error deciding a version's readers (hideNarrower throwing) seals every bound slot of it; a version that
//         cannot be read or parsed is left as it is (it is not an artifact this server wrote).
//
// The values come back where they may: whoever can open the sheet sees it fresh on open (sheet-bind.ts freshAtOpen),
// and their next save keeps them in the new version if the dashboard's readers all read the sheet then.
import crypto from 'node:crypto'
import path from 'node:path'
import type { AppContext } from '../context'
import { onFileEvent, readRegular } from '../files/store'
import { fileSharesOf, onSharesChanged } from '../files/shares'
import { authorize } from '../policy/authorize'
import { loadPrincipal, SYSTEM_PRINCIPAL } from '../policy/access'
import { writeAt } from '../policy/pinned'
import { PRODUCT } from '@mycel/shared'
import { ARTIFACT_MAX_BYTES, type ArtifactContent, type ArtifactFile } from './model'
import { fileBytes, parseFile } from './store'
import { resolveTemplate } from './team-templates'
import { hasBindings, hideNarrower, standInAll } from './sheet-bind'

const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
/** a run soon after the change that asked for it (changes come in bursts: a folder move, a share dialog's saves) */
export const RESEAL_DELAY_MS = 300

/** Version blobs known to hold no binding (by hash: a blob's bytes never change under the same hash). */
const unbound = new Set<string>()

export interface ResealResult { docs: number; files: number; versions: number }

/** The content as it may be kept at `docPath` now: hideNarrower, or every bound slot a stand-in when that fails. */
function sealed(ctx: AppContext, f: ArtifactFile, docPath: string): ArtifactContent | null {
  const t = resolveTemplate(ctx.db, f.template.id, f.template.version)
  if (!t || t.kind !== 'dashboard') return null
  if (!hasBindings(t, f.content)) return null
  try { return hideNarrower(ctx, t, f.content, docPath).content } catch { return standInAll(t, f.content) }
}

/** The bytes sealed for `docPath`, or null when they are not a bound dashboard or nothing changes. */
function sealBytes(ctx: AppContext, raw: Buffer, docPath: string): Buffer | null {
  const key = sha(raw)
  if (unbound.has(key)) return null
  const f = parseFile(raw)
  const content = f ? sealed(ctx, f, docPath) : null
  if (!f || !content) { if (unbound.size > 100_000) unbound.clear(); unbound.add(key); return null }
  if (content === f.content) return null
  const out = fileBytes({ ...f, content })
  return out.equals(raw) ? null : out
}

/**
 * Seal every live dashboard (or those at or under `under`) again for where it is now. Synchronous from each read to its
 * write, so a save between them is refused as stale by its own check (store.ts writeFile), never lost.
 */
export function resealDashboards(ctx: AppContext, o: { under?: string } = {}): ResealResult {
  const out: ResealResult = { docs: 0, files: 0, versions: 0 }
  const root = ctx.files.fx.root
  const rows = ctx.db.query("SELECT id, path FROM artifact_docs WHERE state = 'live' AND kind = 'dashboard'").all() as { id: string; path: string }[]
  for (const doc of rows) {
    if (o.under && doc.path !== o.under && !doc.path.startsWith(`${o.under}/`)) continue
    try {
      if (resealOne(ctx, root, doc)) out.docs++
    } catch (err) { ctx.log.warn('sheet dashboard reseal failed', { doc: doc.id, err }) }
  }
  return out

  function resealOne(c: AppContext, rootDir: string, doc: { id: string; path: string }): boolean {
    const segs = doc.path.split('/')
    // the file read as its keeper (its person for a personal file, else the server), as store.ts grantOf does
    const keeper = segs[0] === 'users' ? (segs[1] ? loadPrincipal(c.db, segs[1]) : null) : SYSTEM_PRINCIPAL
    if (!keeper) return false
    const r = authorize(c.files.fx, c.files.rules(), keeper, doc.path, 'read')
    if (!r.exists || !r.st!.isFile()) return false
    const changes: { from: string; to: string; size: number }[] = []
    // the kept versions first (their blobs never take part in a save's stale check)
    const fvs = c.db.query('SELECT id, sha256, storage_path FROM file_versions WHERE path = ? AND storage_path IS NOT NULL').all(doc.path) as { id: string; sha256: string; storage_path: string }[]
    for (const v of fvs) {
      if (!v.storage_path.startsWith(`${PRODUCT.systemDir}/history/`)) continue
      if (unbound.has(v.sha256)) continue
      let raw: Buffer
      try { raw = readRegular(path.join(rootDir, ...v.storage_path.split('/')), ARTIFACT_MAX_BYTES + 1).bytes } catch { continue }
      const next = sealBytes(c, raw, doc.path)
      if (!next) continue
      writeAt(rootDir, v.storage_path.split('/'), next)
      const to = sha(next)
      c.db.query('UPDATE file_versions SET sha256 = ?, size = ? WHERE id = ?').run(to, next.length, v.id)
      changes.push({ from: sha(raw), to, size: next.length })
      out.versions++
    }
    // the file itself, written over in place (no new history row: the sealed bytes are not a new version)
    const cur = readRegular(r.abs, ARTIFACT_MAX_BYTES + 1, r.st).bytes
    const next = sealBytes(c, cur, doc.path)
    let file: { sha: string } | null = null
    if (next) {
      writeAt(rootDir, r.segs, next)
      const to = sha(next)
      changes.push({ from: sha(cur), to, size: next.length })
      file = { sha: to }
      out.files++
    }
    if (!changes.length) return false
    c.db.transaction(() => {
      for (const ch of changes) c.db.query('UPDATE artifact_doc_versions SET sha256 = ?, size = ? WHERE doc_id = ? AND sha256 = ?').run(ch.to, ch.size, doc.id, ch.from)
      if (file) {
        const st = authorize(c.files.fx, c.files.rules(), keeper, doc.path, 'read').st!
        const birth = st.birthtimeMs && st.birthtimeMs > 0 ? Math.round(st.birthtimeMs * 1000) / 1000 : null
        c.db.query('UPDATE artifact_docs SET ino = ?, dev = ?, birth_ms = ? WHERE id = ?').run(st.ino, st.dev, birth, doc.id)
      }
    })()
    // the dashboard's own share stays pinned to it (the same file, rewritten by the app)
    if (file) fileSharesOf(c).rewritten(doc.path, file.sha)
    return true
  }
}

const pending = new WeakMap<AppContext, { timer: ReturnType<typeof setTimeout>; done: Promise<void>; resolve: () => void }>()

/** One run soon (coalesced): every live dashboard. */
export function scheduleReseal(ctx: AppContext): void {
  if (pending.has(ctx)) return
  let resolve!: () => void
  const done = new Promise<void>((r) => { resolve = r })
  const timer = setTimeout(() => {
    pending.delete(ctx)
    try { resealDashboards(ctx) } catch (err) { ctx.log.warn('sheet dashboard reseal failed', { err }) } finally { resolve() }
  }, RESEAL_DELAY_MS)
  ;(timer as { unref?: () => void }).unref?.()
  pending.set(ctx, { timer, done, resolve })
}
/** Tests: is a run waiting? */
export const resealPending = (ctx: AppContext) => pending.has(ctx)
/** Tests: run the waiting one now (if any) and wait for it. */
export async function flushReseal(ctx: AppContext): Promise<void> {
  const p = pending.get(ctx)
  if (!p) return
  clearTimeout(p.timer)
  pending.delete(ctx)
  try { resealDashboards(ctx) } finally { p.resolve() }
  await p.done
}
/** Tests only: forget the hashes known to hold no binding. */
export const resetResealMemo = () => unbound.clear()

const registered = new WeakSet<AppContext>()
/** The triggers (see the header). Once per server. */
export function registerSheetReseal(ctx: AppContext): void {
  if (registered.has(ctx)) return
  registered.add(ctx)
  onSharesChanged(ctx.db, () => scheduleReseal(ctx))
  onFileEvent(ctx.db, (e) => {
    const d = (e.detail ?? {}) as Record<string, unknown>
    // a move or rename (the file event of its new place), and a trash restore
    if (typeof d.movedFrom === 'string' || (e.action === 'restore' && typeof d.trashId === 'string')) scheduleReseal(ctx)
  })
}
