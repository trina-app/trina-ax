// Content deleted for good leaves a synced folder's history; nightly upkeep of the repos (plan docs/AGENTS/plan/
// 20261202-0756-terminal-project-git.md "Purge", "Nightly upkeep", "Backup"; docs/decisions/20261205-folder-sync-purge.md).
//
// - The items wait in sync_roots.purge_due (purge-due.ts), set at once by the triggers. Every night, after the nightly
//   backup (system/ops.ts), each repo with items is rewritten under its lock (the project's queue, as every sync call):
//   1. the team folder's own changes become a point first (so main is what the team holds now), and its state says
//      which bytes are still live. A point that cannot be made (an error, a full history) fails the night: the items
//      stay and are counted;
//   2. text conflicts that wait on a purged path or blob are closed with no copy (their refs go);
//   3. every commit of every ref, oldest first: its tree without the purged entries (makePlan / drops: by blob id at
//      every path, and by path), the same author, committer, dates and message (a commit whose own changes were all
//      purged reads "Files removed for good" with the trailer `Sync-kind: removed`; a restore's `Restored-to:` names the
//      new id). Every tree is read once (`cat-file --batch`); only trees on a changed path are written again; a commit
//      whose tree and parents stay the same keeps its id. Past rewriteLimits.maxMs the night fails;
//   4. one pack of what the new refs reach goes into a fresh `<id>.git.new`, its refs are set, `git fsck` and validTree
//      on main must pass, and a finished marker (trina-rewrite.json) holds the old -> new map;
//   5. swap: `<id>.git` -> `<id>.git.old`, `<id>.git.new` -> `<id>.git`; then the map goes into sync_idmap (older rows
//      that pointed at a rewritten commit follow it), the handled items leave purge_due, purged_at and purged_paths are
//      set, the marker is removed and `.old` is deleted. The new repo holds only what its refs reach: nothing to prune.
// - Start-up recovery (recoverRewrites, before any route can make an empty repo in place of a missing one): a `.new`
//   without the marker is deleted; a `.new` with the marker and no `<id>.git` is rolled forward; a `.new` next to the
//   untouched repo is deleted (the swap never started; the items stay for the next night); a repo that still holds the
//   marker gets its map applied; an `.old` next to a repo with refs is deleted (next to an empty repo made in its place:
//   put back); an `.old` alone is renamed back. purgeRoot applies a marker it finds first too.
// - The rewrite fails (git refuses, fsck fails, too long): a limited folder starts the history again at once, deleted files after
//   7 failed nights (one weekly fallback); until then the items stay and every list keeps leaving their paths out. A
//   deleted account's personal folder (moved to the owner's archive) always starts again. Starting again: main's tree
//   without the purged entries as the only point ("History restarted because files were permanently deleted",
//   `Sync-kind: restart`), the old main maps to it, then gc --prune=now. Text conflicts that still wait then (none on a
//   purged path: step 2) keep the computer's version as a conflict copy first (closePendingAsCopy).
// - A computer on a rewritten point keeps going through sync_idmap. One on a point the repo no longer has is on an
//   unknown base (decision 20261204): it combines by each file's sha256 and sends back nothing it did not change.
// - Nightly upkeep: then `git repack --geometric=2 -d` for every repo, under its lock. Unreachable objects are pruned
//   only on a night with a purge (the rewrite's fresh repo, or the gc of a start again).
// - Backups: bundleSyncRepos writes each repo as a bundle under its lock (system/backup.ts calls it; bundle.ts).
import fs from 'node:fs'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import type { AppContext } from '../context'
import { audit } from '../admin/audit'
import { inProjectQueue } from '../devenv/track'
import { allTables, tablesOf } from './tables'
import { EMPTY_TREE, syncGit } from './git'
import { TRAILER } from './history'
import { recoverJournals } from './journal'
import { closePendingAsCopy, closeRow, conflictsOf, openPendingRows } from './pending'
import { parsePurgedPaths, purgeItems, purgeOids, purgeTest, settlePurgeItems, underItem, type PurgeItem } from './purge-due'
import { syncOf, type Root, type SyncService } from './service'
import { GitRepo, type Mode, type TreeEntry } from './tree'
import { bundleAll, type Bundled } from './bundle'

/** The finished marker in a rewritten repo. */
export const MARKER = 'trina-rewrite.json'
/** Failed nights before deleted files fall back to starting the history again (about weekly). */
export const REWRITE_FALLBACK_AFTER = 7
/** At most this many purged paths are kept for computers on an older point (sync_roots.purged_paths). */
export const PURGED_PATHS_MAX = 2000

/** Test seams: called as the rewrite starts, before the swap (the new repo is finished), and between its two renames. */
export const rewriteHooks: { build?: () => void; beforeSwap?: () => void; betweenRenames?: () => void } = {}

interface Marker { rootId: string; at: string; map: [string, string][]; items: PurgeItem[]; paths: string[]; commits: number; bytesBefore: number }

const gitDir = (ctx: AppContext) => path.join(ctx.files.fx.root, PRODUCT.systemDir, 'git')
export function repoPaths(ctx: AppContext, id: string) {
  const live = path.join(gitDir(ctx), `${id}.git`)
  return { live, next: `${live}.new`, old: `${live}.old` }
}
const isRepo = (dir: string) => fs.existsSync(path.join(dir, 'HEAD'))
/** Has the repo any ref (a loose ref file or a packed-refs line)? An empty repo made in place of a missing one has none. */
function hasRefs(dir: string): boolean {
  try { if (/^[0-9a-f]{40} refs\//m.test(fs.readFileSync(path.join(dir, 'packed-refs'), 'utf8'))) return true } catch { /* none packed */ }
  const walk = (d: string): boolean => { let names: fs.Dirent[] = []; try { names = fs.readdirSync(d, { withFileTypes: true }) } catch { return false } return names.some((n) => (n.isDirectory() ? walk(path.join(d, n.name)) : n.isFile())) }
  return walk(path.join(dir, 'refs'))
}
const readMarker = (dir: string): Marker | null => { try { return JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')) as Marker } catch { return null } }

/** The project's queue (the repo's lock) for a synced folder, also when its project is in the trash. */
function lockPlace(ctx: AppContext, rootId: string): { id: string; folderPath: string } | null {
  const r = ctx.db.query('SELECT p.id, p.folder_path FROM sync_roots s JOIN projects p ON p.id = s.project_id WHERE s.id = ?').get(rootId) as { id: string; folder_path: string } | null
  return r ? { id: r.id, folderPath: r.folder_path } : null
}

/** Run `fn` under the repo's lock: a project's queue, or a chat's own folder's chain (SyncService.locked, 705). Null:
 * no such root (or a chat folder that is not there now: in the trash, gone). */
async function underLock<T>(ctx: AppContext, rootId: string, fn: () => Promise<T>): Promise<T | null> {
  const place = lockPlace(ctx, rootId)
  if (place) return inProjectQueue(ctx, place, fn)
  if (tablesOf(ctx.db, rootId).kind !== 'chat') return null
  const sync = syncOf(ctx)
  const root = sync.rootById(rootId)
  return root ? sync.locked(root, fn) : null
}

/** The purged paths kept for computers on an older point, each with when it left (a computer whose point is older is
 * told to delete it): the new ones first, then the older ones, at most the cap. */
function mergePaths(old: string | null, next: readonly string[], at: string): string {
  const seen = new Set(next)
  const before = parsePurgedPaths(old).filter((x) => !seen.has(x.p))
  return JSON.stringify([...next.map((p) => ({ p, at })), ...before].slice(0, PURGED_PATHS_MAX))
}

/** A finished rewrite's map and items into the database (idempotent: the marker is removed only after it). */
export function applyMarker(ctx: AppContext, liveDir: string, o: { recovered?: boolean } = {}): boolean {
  const m = readMarker(liveDir)
  if (!m) return false
  const db = ctx.db
  const t = tablesOf(db, m.rootId)
  if (db.query(`SELECT 1 FROM ${t.roots} WHERE id = ?`).get(m.rootId)) {
    db.transaction(() => {
      const follow = db.query(`UPDATE ${t.idmap} SET new_commit = ? WHERE root_id = ? AND new_commit = ?`)
      const put = db.query(`INSERT OR REPLACE INTO ${t.idmap} (root_id, old_commit, new_commit) VALUES (?, ?, ?)`)
      for (const [a, b] of m.map) follow.run(b, m.rootId, a)
      for (const [a, b] of m.map) put.run(m.rootId, a, b)
      settlePurgeItems(db, m.rootId, m.items)
      const prev = (db.query(`SELECT purged_paths FROM ${t.roots} WHERE id = ?`).get(m.rootId) as { purged_paths: string | null } | null)?.purged_paths ?? null
      db.query(`UPDATE ${t.roots} SET purged_at = ?, purged_paths = ?, head = NULL, bytes = 0 WHERE id = ?`).run(m.at, mergePaths(prev, m.paths, m.at), m.rootId)
    })()
    audit(db, { actor: null, action: 'sync.rewrite', target: m.rootId, detail: { commits: m.commits, rewritten: m.map.length, paths: m.paths.length, bytesBefore: m.bytesBefore, ...(o.recovered ? { recovered: true } : {}) } })
  }
  fs.rmSync(path.join(liveDir, MARKER), { force: true })
  return true
}

/** Finish or undo every swap a crash cut off (see the header). Synchronous: start-up runs it before the routes. */
export function recoverRewrites(ctx: AppContext): number {
  let names: string[]
  try { names = fs.readdirSync(gitDir(ctx)) } catch { return 0 }
  const ids = new Set(names.flatMap((n) => { const m = /^([0-9a-zA-Z-]{8,64})\.git(?:\.new|\.old)?$/.exec(n); return m ? [m[1]!] : [] }))
  let fixed = 0
  for (const id of ids) {
    const { live, next, old } = repoPaths(ctx, id)
    try {
      if (fs.existsSync(next)) {
        if (readMarker(next) && !isRepo(live)) {
          fs.rmSync(live, { recursive: true, force: true })
          fs.renameSync(next, live)
        } else fs.rmSync(next, { recursive: true, force: true })
        fixed++
      }
      if (isRepo(live) && applyMarker(ctx, live, { recovered: true })) fixed++
      if (fs.existsSync(old)) {
        // .old goes only when the repo in its place has refs (the finished swap's repo, fsck'd before its marker); an
        // empty repo made in its place (a call during a cut-off swap) gives way to it
        if (isRepo(live) && (hasRefs(live) || !hasRefs(old))) fs.rmSync(old, { recursive: true, force: true })
        else { fs.rmSync(live, { recursive: true, force: true }); fs.renameSync(old, live) }
        fixed++
      }
    } catch (e) { ctx.log.warn('folder sync: a history swap could not be finished at start-up', { err: e, root: id }) }
  }
  return fixed
}

interface LogCommit { commit: string; parents: string[]; tree: string; an: string; ae: string; ad: string; cn: string; ce: string; cd: string; message: string }

async function allCommits(repo: GitRepo): Promise<LogCommit[]> {
  const out = (await repo.run(['log', '--all', '--reverse', '--topo-order', '--date=raw', '--format=%H%x1f%P%x1f%T%x1f%an%x1f%ae%x1f%ad%x1f%cn%x1f%ce%x1f%cd%x1f%B%x1e'], { timeoutMs: 10 * 60_000 })).stdout.toString('utf8')
  return out.split('\x1e').map((r) => r.replace(/^\n/, '')).filter(Boolean).map((r) => {
    const [commit, parents, tree, an, ae, ad, cn, ce, cd, ...msg] = r.split('\x1f')
    return { commit: commit!, parents: parents ? parents.split(' ').filter(Boolean) : [], tree: tree!, an: an!, ae: ae!, ad: ad!, cn: cn!, ce: ce!, cd: cd!, message: msg.join('\x1f').replace(/\n$/, '') }
  })
}

async function refsOf(repo: GitRepo): Promise<{ ref: string; oid: string }[]> {
  return (await repo.run(['for-each-ref', '--format=%(objectname) %(refname)'])).stdout.toString('utf8').split('\n').filter(Boolean).map((l) => { const [oid, ref] = l.split(' '); return { ref: ref!, oid: oid! } })
}

/** Time a rewrite may take (under the project's lock); past it the night counts as failed (tests lower it). */
export const rewriteLimits = { maxMs: 20 * 60_000 }

/**
 * What leaves the history (purge-due.ts), decided per `(path, blob)`:
 * - `oids`: blobs that leave at every path unless the team folder holds the same bytes now (`live`);
 * - `rules`: item paths; at or under one, a blob leaves (only the item's own blobs when it lists them) unless the team
 *   folder holds exactly that blob at that path now (`liveAt`; limited folders are not in the team state, so a folder
 *   still limited loses everything under it).
 * Rules without their own blobs add every blob seen under them (and not live there) to `oids` (collectPlan).
 */
export interface DropPlan { oids: Set<string>; rules: { path: string; oids?: Set<string> }[]; live: Set<string>; liveAt: (p: string) => string | undefined }

/** The plan of these items against the team folder now (`liveAt`: its blob ids by path, limited folders left out). */
export function makePlan(items: readonly PurgeItem[], liveAt: Map<string, string | null | undefined> | ((p: string) => string | undefined)): DropPlan {
  const at = typeof liveAt === 'function' ? liveAt : (p: string) => liveAt.get(p) ?? undefined
  const live = new Set<string>()
  if (typeof liveAt !== 'function') for (const v of liveAt.values()) if (v) live.add(v)
  const rules = items.filter((i) => i.why !== 'account' && i.why !== 'sealed').map((i) => ({ path: i.path, ...(i.why === 'deleted' && i.oids ? { oids: new Set(i.oids) } : {}) }))
  return { oids: purgeOids(items), rules, live, liveAt: at }
}

/** Does the plan drop this entry? */
export function drops(plan: DropPlan, p: string, oid: string): boolean {
  if (plan.oids.has(oid) && !plan.live.has(oid)) return true
  return plan.rules.some((r) => underItem(p, r) && (!r.oids || r.oids.has(oid)) && plan.liveAt(p) !== oid)
}

interface TreeEnt { mode: string; name: string; oid: string; type: 'tree' | 'blob' | 'commit' }

/** Every tree object of a history, read in a few `cat-file --batch` calls (level by level), kept in memory. */
class Trees {
  private m = new Map<string, TreeEnt[]>([[EMPTY_TREE, []]])
  constructor(private repo: GitRepo, private deadline: number) {}
  get(oid: string): TreeEnt[] { const e = this.m.get(oid); if (!e) throw new Error(`folder sync: tree ${oid} not read`); return e }
  private async load(oids: string[]): Promise<void> {
    for (let i = 0; i < oids.length; i += 5000) {
      overTime(this.deadline)
      const part = oids.slice(i, i + 5000)
      const out = (await this.repo.run(['cat-file', '--batch'], { input: part.join('\n') + '\n', timeoutMs: 10 * 60_000 })).stdout
      let at = 0
      while (at < out.length) {
        const nl = out.indexOf(0x0a, at)
        const [oid, type, size] = out.subarray(at, nl).toString('latin1').split(' ')
        if (type !== 'tree') throw new Error(`folder sync: ${oid} is not a tree (${type})`)
        const body = out.subarray(nl + 1, nl + 1 + Number(size))
        at = nl + 1 + Number(size) + 1
        const ents: TreeEnt[] = []
        for (let j = 0; j < body.length;) {
          const sp = body.indexOf(0x20, j), nul = body.indexOf(0, sp)
          const mode = body.subarray(j, sp).toString('latin1')
          ents.push({ mode, name: body.subarray(sp + 1, nul).toString('utf8'), oid: body.subarray(nul + 1, nul + 21).toString('hex'), type: mode === '40000' ? 'tree' : mode === '160000' ? 'commit' : 'blob' })
          j = nul + 21
        }
        this.m.set(oid!, ents)
      }
    }
  }
  /** Read every tree under these roots (each distinct tree once). */
  async loadAll(roots: string[]): Promise<void> {
    let level = [...new Set(roots)].filter((o) => !this.m.has(o))
    while (level.length) {
      await this.load(level)
      const next = new Set<string>()
      for (const o of level) for (const e of this.get(o)) if (e.type === 'tree' && !this.m.has(e.oid)) next.add(e.oid)
      level = [...next]
    }
  }
  /** Every blob at or under `p` in the tree `root`, with its path. */
  blobsUnder(root: string, p: string, out: (path: string, oid: string) => void): void {
    const walk = (tree: string, prefix: string) => { for (const e of this.get(tree)) { const q = prefix ? `${prefix}/${e.name}` : e.name; if (e.type === 'tree') walk(e.oid, q); else if (e.type === 'blob') out(q, e.oid) } }
    if (p === '') return walk(root, '')
    const segs = p.split('/')
    let tree = root
    for (let i = 0; i < segs.length; i++) {
      const e = this.get(tree).find((x) => x.name === segs[i])
      if (!e) return
      const q = segs.slice(0, i + 1).join('/')
      if (e.type === 'blob') { if (i === segs.length - 1) out(q, e.oid); return }
      if (e.type !== 'tree') return
      if (i === segs.length - 1) return walk(e.oid, q)
      tree = e.oid
    }
  }
}

function overTime(deadline: number): void {
  if (Date.now() > deadline) throw new Error('folder sync: the history rewrite took too long')
}

export interface Rewritten { map: Map<string, string>; paths: string[]; commits: number; refs: { ref: string; oid: string }[] }

/**
 * Rewrite every commit without the entries the plan drops (header steps 3-4), into `<repo>.new` with its finished
 * marker. Only trees on a changed path are written again (an untouched subtree keeps its id; each distinct tree is
 * decided once, by its id, or by id and path where a rule's path runs through it). null: nothing to drop. Throws past
 * rewriteLimits.maxMs. The live repo only gains unreachable objects. The caller holds the lock.
 */
export async function buildRewrite(ctx: AppContext, rootId: string, repo: GitRepo, items: readonly PurgeItem[], plan: DropPlan): Promise<Rewritten | null> {
  rewriteHooks.build?.()
  const deadline = Date.now() + rewriteLimits.maxMs
  const refs = await refsOf(repo)
  if (!refs.length) return null
  const commits = await allCommits(repo)
  const trees = new Trees(repo, deadline)
  await trees.loadAll(commits.map((c) => c.tree))
  // rules without their own blobs: every blob seen under them that the team folder does not hold there now
  for (const r of plan.rules) {
    if (r.oids) continue
    for (const c of commits) trees.blobsUnder(c.tree, r.path, (p, oid) => { if (plan.liveAt(p) !== oid) plan.oids.add(oid) })
  }
  const crosses = (prefix: string) => plan.rules.some((r) => prefix === '' || r.path === '' || underItem(prefix, r) || r.path.startsWith(prefix + '/'))
  const memo = new Map<string, Promise<string>>()
  const dropped = new Set<string>()
  const rewriteTree = (tree: string, prefix: string): Promise<string> => {
    const key = crosses(prefix) ? `${tree}\0${prefix}` : tree
    let p = memo.get(key)
    if (!p) { p = rewriteOne(tree, prefix); memo.set(key, p) }
    return p
  }
  const rewriteOne = async (tree: string, prefix: string): Promise<string> => {
    overTime(deadline)
    const out: TreeEnt[] = []
    let changed = false
    for (const e of trees.get(tree)) {
      const q = prefix ? `${prefix}/${e.name}` : e.name
      if (e.type === 'blob') {
        if (drops(plan, q, e.oid)) { dropped.add(q); changed = true; continue }
        out.push(e)
      } else if (e.type === 'tree') {
        const n = await rewriteTree(e.oid, q)
        if (n !== e.oid) changed = true
        if (n !== EMPTY_TREE) out.push({ ...e, oid: n })
      } else out.push(e)
    }
    if (!changed) return tree
    if (!out.length) return EMPTY_TREE
    const input = Buffer.concat(out.map((e) => Buffer.from(`${e.type === 'tree' ? '040000' : e.mode} ${e.type} ${e.oid}\t${e.name}\0`, 'utf8')))
    return (await repo.run(['mktree', '-z'], { input })).stdout.toString('utf8').trim()
  }
  const map = new Map<string, string>()
  const newTreeOf = new Map<string, string>()
  const treeOfOld = new Map(commits.map((c) => [c.commit, c.tree]))
  for (const c of commits) {
    overTime(deadline)
    const tree = await rewriteTree(c.tree, '')
    newTreeOf.set(c.commit, tree)
    const parents = c.parents.map((p) => map.get(p) ?? p)
    // a restore's trailer names the point it went back to: that point's new id
    const message = c.message.replace(new RegExp(`^${TRAILER.restoredTo}: ([0-9a-f]{40})$`, 'm'), (all, id: string) => (map.has(id) ? `${TRAILER.restoredTo}: ${map.get(id)}` : all))
    if (tree === c.tree && message === c.message && parents.every((p, i) => p === c.parents[i])) continue
    // its own changes were all purged: one plain line in the history list
    const was = c.parents[0] ? treeOfOld.get(c.parents[0]) ?? EMPTY_TREE : EMPTY_TREE
    const now = c.parents[0] ? newTreeOf.get(c.parents[0]) ?? EMPTY_TREE : EMPTY_TREE
    const gone = c.parents.length <= 1 && c.tree !== was && tree === now && !/^Sync-kind: (restore|restart)$/m.test(c.message)
    const env = { GIT_AUTHOR_NAME: c.an, GIT_AUTHOR_EMAIL: c.ae, GIT_AUTHOR_DATE: c.ad, GIT_COMMITTER_NAME: c.cn, GIT_COMMITTER_EMAIL: c.ce, GIT_COMMITTER_DATE: c.cd }
    const made = (await repo.run(['commit-tree', tree, ...parents.flatMap((p) => ['-p', p])], { env, input: (gone ? `Files removed for good\n\n${TRAILER.kind}: removed` : message) + '\n' })).stdout.toString('utf8').trim()
    map.set(c.commit, made)
  }
  if (!dropped.size || !map.size) return null
  const newRefs = refs.map((r) => ({ ref: r.ref, oid: map.get(r.oid) ?? r.oid }))
  const { next } = repoPaths(ctx, rootId)
  fs.rmSync(next, { recursive: true, force: true })
  const fresh = new GitRepo(next, repo.home, repo.tmp)
  await fresh.init()
  fs.mkdirSync(path.join(next, 'objects', 'pack'), { recursive: true })
  await repo.run(['pack-objects', '--revs', '--quiet', path.join(next, 'objects', 'pack', 'pack')], { input: [...new Set(newRefs.map((r) => r.oid))].join('\n') + '\n', timeoutMs: 10 * 60_000 })
  for (const r of newRefs) await fresh.run(['update-ref', '--no-deref', r.ref, r.oid])
  await fresh.run(['fsck', '--no-progress', '--no-dangling'], { timeoutMs: 10 * 60_000 })
  const main = newRefs.find((r) => r.ref === 'refs/heads/main')
  if (main) {
    const v = await fresh.validTree(await fresh.treeOf(main.oid), [])
    if (!v.ok) throw new Error(`folder sync: the rewritten main fails validTree (${v.reason})`)
  }
  const marker: Marker = { rootId, at: new Date().toISOString(), map: [...map], items: [...items], paths: [...dropped].sort(), commits: commits.length, bytesBefore: repo.bytes() }
  const fd = fs.openSync(path.join(next, MARKER), 'w', 0o600)
  try { fs.writeSync(fd, JSON.stringify(marker)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  return { map, paths: marker.paths, commits: commits.length, refs: newRefs }
}

/** Header step 5. A failure part way is put right at once (recoverRewrites), so no call ever finds the repo missing. */
export function swapIn(ctx: AppContext, rootId: string): void {
  const { live, next, old } = repoPaths(ctx, rootId)
  try {
    rewriteHooks.beforeSwap?.()
    fs.rmSync(old, { recursive: true, force: true })
    fs.renameSync(live, old)
    rewriteHooks.betweenRenames?.()
    fs.renameSync(next, live)
    applyMarker(ctx, live)
    fs.rmSync(old, { recursive: true, force: true })
  } catch (e) {
    recoverRewrites(ctx)
    throw e
  }
}

/** Start the history again from main's tree without what `drop` names (see the header; a deleted account's folder:
 * nothing dropped). The caller holds the lock. */
async function startAgain(sync: SyncService, rootId: string, repo: GitRepo, drop: (p: string, oid: string) => boolean, why: 'purge' | 'account'): Promise<void> {
  const ctx = sync.ctx
  const main = await repo.ref('refs/heads/main')
  // a waiting text conflict on a path that stays: the computer's version is kept as a conflict copy (as at 24 h or a
  // restore); closePendingAsCopy itself leaves out the purged paths and bytes. Only when nothing is left to copy (the
  // folder is away) the row closes with no copy
  const root = sync.rootById(rootId)
  for (const r of openPendingRows(ctx, rootId)) {
    if (root) await closePendingAsCopy(sync, root, repo, r, 'restore')
    else await closeRow(ctx, repo, r)
  }
  for (const { ref } of await refsOf(repo)) if (ref !== 'refs/heads/main') await repo.run(['update-ref', '-d', ref], { okCodes: [1, 128] })
  const paths = new Set<string>()
  if (main) {
    const keep: TreeEntry[] = []
    for (const e of await repo.lsTree(await repo.treeOf(main))) { if (drop(e.path, e.oid)) paths.add(e.path); else keep.push({ path: e.path, mode: e.mode as Mode, oid: e.oid }) }
    const message = why === 'account' ? `History started again\n\n${TRAILER.kind}: restart` : `History restarted because files were permanently deleted\n\n${TRAILER.kind}: restart`
    const head = await repo.commit(await repo.buildTree(keep), [], { name: 'team', email: 'team@users.invalid' }, message)
    if (!(await repo.casRef('refs/heads/main', head, main))) throw new Error('folder sync: main moved during a start again')
    ctx.db.transaction(() => {
      const t = tablesOf(ctx.db, rootId)
      ctx.db.query(`DELETE FROM ${t.idmap} WHERE root_id = ?`).run(rootId)
      ctx.db.query(`INSERT INTO ${t.idmap} (root_id, old_commit, new_commit) VALUES (?, ?, ?)`).run(rootId, main, head)
    })()
  }
  await repo.run(['gc', '--prune=now', '--quiet'], { timeoutMs: 10 * 60_000 })
  const at = new Date().toISOString()
  const roots = tablesOf(ctx.db, rootId).roots
  const prev = (ctx.db.query(`SELECT purged_paths FROM ${roots} WHERE id = ?`).get(rootId) as { purged_paths: string | null } | null)?.purged_paths ?? null
  ctx.db.query(`UPDATE ${roots} SET purged_at = ?, purged_paths = ?, head = NULL, bytes = ? WHERE id = ?`).run(at, mergePaths(prev, [...paths], at), repo.bytes(), rootId)
  audit(ctx.db, { actor: null, action: 'sync.reroot', target: rootId, detail: { reason: why } })
}

export type PurgeOutcome = 'none' | 'nothing' | 'rewritten' | 'restarted' | 'failed'

/** One synced folder's waiting items, under its lock (see the header). */
export async function purgeRoot(sync: SyncService, rootId: string): Promise<PurgeOutcome> {
  const ctx = sync.ctx
  if (!purgeItems(ctx.db, rootId).length) return 'none'
  const out = await underLock(ctx, rootId, async (): Promise<PurgeOutcome> => {
    const repo = sync.repo(rootId)
    // a swap whose map did not reach the database yet (a crash after the second rename): applied first
    if (isRepo(repo.dir) && readMarker(repo.dir)) applyMarker(ctx, repo.dir, { recovered: true })
    const items = purgeItems(ctx.db, rootId)
    if (!items.length) return 'none'
    await recoverJournals(ctx, rootId)
    if (!isRepo(repo.dir)) { settlePurgeItems(ctx.db, rootId, items); return 'nothing' }
    const failed = (e: unknown): PurgeOutcome => {
      ctx.log.warn('folder sync: removing deleted files from a history failed; tried again next night', { err: e, root: rootId })
      settlePurgeItems(ctx.db, rootId, [], { failed: items })
      return 'failed'
    }
    if (items.some((i) => i.why === 'account')) {
      await startAgain(sync, rootId, repo, () => false, 'account')
      settlePurgeItems(ctx.db, rootId, items)
      return 'restarted'
    }
    // its folder away (a project in the trash): nothing can say what the team still holds; the items wait
    const root: Root | null = sync.rootById(rootId)
    if (!root) return failed(new Error('the synced folder is not there now'))
    // 1. main is what the team holds now; the team folder's state says which bytes are still live. A team-side point
    // that cannot be made (an error, a full history) leaves main behind the folder: the night fails, the items stay
    let liveAt: Map<string, string | null>
    try {
      const t = await sync.teamCommit(root, repo, 'team', { stale: true })
      if (t.full) throw new Error(`the team-side point could not be made (${t.full})`)
      liveAt = new Map([...t.state.files].map(([p, f]) => [p, f.oid]))
    } catch (e) { return failed(e) }
    const plan = makePlan(items, liveAt)
    // 2. text conflicts on a purged path or holding a purged blob: closed with no copy, their refs go
    const covered = purgeTest(items)
    for (const r of openPendingRows(ctx, rootId)) if (conflictsOf(r).some((c) => covered(c.path) || plan.oids.has(c.theirs))) await closeRow(ctx, repo, r)
    // 3-4. the rewrite into <id>.git.new
    let built: Rewritten | null
    try { built = await buildRewrite(ctx, rootId, repo, items, plan) } catch (e) {
      fs.rmSync(repoPaths(ctx, rootId).next, { recursive: true, force: true })
      const now = items.some((i) => i.why === 'limited') || items.some((i) => (i.failed ?? 0) + 1 >= REWRITE_FALLBACK_AFTER)
      if (!now) return failed(e)
      ctx.log.warn('folder sync: removing deleted files from a history failed; the history starts again', { err: e, root: rootId })
      await startAgain(sync, rootId, repo, (p, oid) => drops(plan, p, oid), 'purge')
      settlePurgeItems(ctx.db, rootId, items)
      return 'restarted'
    }
    if (!built) { settlePurgeItems(ctx.db, rootId, items); return 'nothing' }
    // 5. the swap
    swapIn(ctx, rootId)
    await sync.main(root, repo)
    ctx.db.query(`UPDATE ${tablesOf(ctx.db, rootId).roots} SET bytes = ? WHERE id = ?`).run(repo.bytes(), rootId)
    return 'rewritten'
  })
  return out ?? 'none'
}

/** `git repack --geometric=2 -d` for one repo under its lock (unreachable objects stay: no prune). */
export async function repackRoot(sync: SyncService, rootId: string): Promise<boolean> {
  const done = await underLock(sync.ctx, rootId, async () => {
    const repo = sync.repo(rootId)
    if (!isRepo(repo.dir)) return false
    await repo.run(['repack', '--geometric=2', '-d', '--quiet'], { timeoutMs: 10 * 60_000 })
    sync.ctx.db.query(`UPDATE ${tablesOf(sync.ctx.db, rootId).roots} SET bytes = ? WHERE id = ?`).run(repo.bytes(), rootId)
    return true
  })
  return done ?? false
}

/** The last nightly upkeep (data/sync/upkeep.json), so a server whose nightly backup does not run still does it daily. */
const upkeepFile = (ctx: AppContext) => path.join(ctx.config.dataDir, 'sync', 'upkeep.json')
export function lastUpkeep(ctx: AppContext): number {
  try { return Date.parse((JSON.parse(fs.readFileSync(upkeepFile(ctx), 'utf8')) as { at: string }).at) || 0 } catch { return 0 }
}

const running = new WeakMap<AppContext, Promise<void>>()

/** The nightly upkeep of every repo: purges first, then the repack (see the header). Never throws. */
export function syncUpkeep(ctx: AppContext): Promise<void> {
  const busy = running.get(ctx)
  if (busy) return busy
  const p = (async () => {
    if (syncGit().state !== 'ok') return
    const sync = syncOf(ctx)
    let ids: string[] = []
    // both kinds: a project's folders and a chat's own folders (705)
    try { ids = allTables(ctx.db).flatMap((t) => (ctx.db.query(`SELECT id, created_at FROM ${t.roots}`).all() as { id: string; created_at: string }[])).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1)).map((r) => r.id) } catch { return }
    for (const id of ids) {
      try { await purgeRoot(sync, id) } catch (e) { ctx.log.warn('folder sync: the nightly purge failed', { err: e, root: id }) }
    }
    for (const id of ids) {
      try { await repackRoot(sync, id) } catch (e) { ctx.log.warn('folder sync: the nightly repack failed', { err: e, root: id }) }
    }
    try {
      fs.mkdirSync(path.dirname(upkeepFile(ctx)), { recursive: true, mode: 0o700 })
      fs.writeFileSync(upkeepFile(ctx), JSON.stringify({ at: new Date().toISOString() }), { mode: 0o600 })
    } catch { /* the next start runs it again: harmless */ }
  })().finally(() => running.delete(ctx))
  running.set(ctx, p)
  return p
}

/** The team backup's bundles, each repo under its lock (system/backup.ts BackupManagerOptions.syncBundles). A repo with
 * no sync_roots row (an orphan the start-up sweep removes) is bundled without a lock. */
export function bundleSyncRepos(ctx: AppContext, outDir: string, previous?: Record<string, string>): Promise<Bundled | null> {
  return bundleAll(ctx.files.fx.root, outDir, {
    previous,
    log: ctx.log,
    lock: async (id, fn) => {
      // a project's queue or a chat folder's chain; a repo with no root row (an orphan): no lock
      const done = await underLock(ctx, id, async () => { await fn(); return true })
      if (done === null) await fn()
    },
  })
}
