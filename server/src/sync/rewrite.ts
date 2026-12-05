// Content deleted for good leaves a synced folder's history; nightly upkeep of the repos (plan docs/AGENTS/plan/
// 20261202-0756-terminal-project-git.md "Purge", "Nightly upkeep", "Backup"; docs/decisions/20261205-folder-sync-purge.md).
//
// - The items wait in sync_roots.purge_due (purge-due.ts), set at once by the triggers. Every night, after the nightly
//   backup (system/ops.ts), each repo with items is rewritten under its lock (the project's queue, as every sync call):
//   1. the team folder's own changes become a point first (so main is what the team holds now);
//   2. text conflicts that wait on a purged path are closed (their refs go);
//   3. every commit of every ref, oldest first: its tree without the purged entries (purge-due.ts says which), the same
//      author, committer, dates and message (a commit whose own changes were all purged reads "Files removed for good"
//      with the trailer `Sync-kind: removed`); a commit whose tree and parents stay the same keeps its id;
//   4. one pack of what the new refs reach goes into a fresh `<id>.git.new`, its refs are set, `git fsck` and validTree
//      on main must pass, and a finished marker (trina-rewrite.json) holds the old -> new map;
//   5. swap: `<id>.git` -> `<id>.git.old`, `<id>.git.new` -> `<id>.git`; then the map goes into sync_idmap (older rows
//      that pointed at a rewritten commit follow it), the handled items leave purge_due, purged_at and purged_paths are
//      set, the marker is removed and `.old` is deleted. The new repo holds only what its refs reach: nothing to prune.
// - Start-up recovery (recoverRewrites, before any route can make an empty repo in place of a missing one): a `.new`
//   without the marker is deleted; a `.new` with the marker and no `<id>.git` is rolled forward; a `.new` next to the
//   untouched repo is deleted (the swap never started; the items stay for the next night); a repo that still holds the
//   marker gets its map applied; an `.old` next to a good repo is deleted; an `.old` alone is renamed back.
// - The rewrite fails (git refuses, fsck fails): a limited folder starts the history again at once, deleted files after
//   7 failed nights (one weekly fallback); until then the items stay and every list keeps leaving their paths out. A
//   deleted account's personal folder (moved to the owner's archive) always starts again. Starting again: main's tree
//   without the purged entries as the only point ("History restarted because files were permanently deleted",
//   `Sync-kind: restart`), the old main maps to it, then gc --prune=now.
// - A computer on a rewritten point keeps going through sync_idmap. One on a point the repo no longer has is on an
//   unknown base (decision 20261204): it combines by each file's sha256 and sends back nothing it did not change.
// - Nightly upkeep: then `git repack --geometric=2 -d` for every repo, under its lock. Unreachable objects are pruned
//   only on a night with a purge (the rewrite's fresh repo, or the gc of a start again).
// - Backups: bundleSyncRepos writes each repo as a git bundle under its lock (system/backup.ts calls it).
import fs from 'node:fs'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import type { AppContext } from '../context'
import { audit } from '../admin/audit'
import { inProjectQueue } from '../devenv/track'
import { EMPTY_TREE, syncGit } from './git'
import { TRAILER } from './history'
import { recoverJournals } from './journal'
import { closeRow, conflictsOf, openPendingRows } from './pending'
import { purgeItems, purgeTest, settlePurgeItems, underItem, type PurgeItem } from './purge-due'
import { syncOf, type Root, type SyncService } from './service'
import { GitRepo, isUnderAny, type Mode, type TreeEntry } from './tree'
import { bundleAll } from './bundle'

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
const readMarker = (dir: string): Marker | null => { try { return JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')) as Marker } catch { return null } }

/** The project's queue (the repo's lock) for a synced folder, also when its project is in the trash. */
function lockPlace(ctx: AppContext, rootId: string): { id: string; folderPath: string } | null {
  const r = ctx.db.query('SELECT p.id, p.folder_path FROM sync_roots s JOIN projects p ON p.id = s.project_id WHERE s.id = ?').get(rootId) as { id: string; folder_path: string } | null
  return r ? { id: r.id, folderPath: r.folder_path } : null
}

/** The purged paths kept for computers on an older point: the new ones first, then the older ones, at most the cap. */
function mergePaths(old: string | null, next: readonly string[]): string {
  let before: string[] = []
  try { const v = JSON.parse(old ?? '[]') as unknown; if (Array.isArray(v)) before = v.filter((x): x is string => typeof x === 'string') } catch { /* none */ }
  return JSON.stringify([...new Set([...next, ...before])].slice(0, PURGED_PATHS_MAX))
}

/** A finished rewrite's map and items into the database (idempotent: the marker is removed only after it). */
export function applyMarker(ctx: AppContext, liveDir: string, o: { recovered?: boolean } = {}): boolean {
  const m = readMarker(liveDir)
  if (!m) return false
  const db = ctx.db
  if (db.query('SELECT 1 FROM sync_roots WHERE id = ?').get(m.rootId)) {
    db.transaction(() => {
      const follow = db.query('UPDATE sync_idmap SET new_commit = ? WHERE root_id = ? AND new_commit = ?')
      const put = db.query('INSERT OR REPLACE INTO sync_idmap (root_id, old_commit, new_commit) VALUES (?, ?, ?)')
      for (const [a, b] of m.map) follow.run(b, m.rootId, a)
      for (const [a, b] of m.map) put.run(m.rootId, a, b)
      settlePurgeItems(db, m.rootId, m.items)
      const prev = (db.query('SELECT purged_paths FROM sync_roots WHERE id = ?').get(m.rootId) as { purged_paths: string | null } | null)?.purged_paths ?? null
      db.query('UPDATE sync_roots SET purged_at = ?, purged_paths = ?, head = NULL, bytes = 0 WHERE id = ?').run(m.at, mergePaths(prev, m.paths), m.rootId)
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
        if (isRepo(live)) fs.rmSync(old, { recursive: true, force: true })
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

/** Which entries leave the history: `(path, blob)` pairs the items cover (purge-due.ts). `mainOid`: main's blob at a
 * path now; `limitedNow`: the limited folders inside the synced folder now (null: unknown, so still limited). */
export function dropRule(items: readonly PurgeItem[], mainOid: (p: string) => string | undefined, limitedNow: readonly string[] | null): (p: string, oid: string) => boolean {
  return (p, oid) => items.some((i) => underItem(p, i) && (i.why === 'account' || (i.why === 'limited' && (limitedNow === null || isUnderAny(p, limitedNow))) || mainOid(p) !== oid))
}

export interface Rewritten { map: Map<string, string>; paths: string[]; commits: number; refs: { ref: string; oid: string }[] }

/**
 * Rewrite every commit without the entries `drop` names (header steps 3-4), into `<repo>.new` with its finished marker.
 * null: nothing to drop. The live repo only gains unreachable objects. The caller holds the lock.
 */
export async function buildRewrite(ctx: AppContext, rootId: string, repo: GitRepo, items: readonly PurgeItem[], drop: (p: string, oid: string) => boolean): Promise<Rewritten | null> {
  rewriteHooks.build?.()
  const refs = await refsOf(repo)
  if (!refs.length) return null
  const commits = await allCommits(repo)
  const map = new Map<string, string>()
  const trees = new Map<string, string>()
  const newTreeOf = new Map<string, string>()
  const dropped = new Set<string>()
  const filtered = async (tree: string): Promise<string> => {
    const known = trees.get(tree)
    if (known) return known
    const entries = await repo.lsTree(tree)
    const keep: TreeEntry[] = []
    for (const e of entries) { if (drop(e.path, e.oid)) dropped.add(e.path); else keep.push({ path: e.path, mode: e.mode as Mode, oid: e.oid }) }
    const next = keep.length === entries.length ? tree : await repo.buildTree(keep)
    trees.set(tree, next)
    return next
  }
  const treeOfOld = new Map(commits.map((c) => [c.commit, c.tree]))
  for (const c of commits) {
    const tree = await filtered(c.tree)
    newTreeOf.set(c.commit, tree)
    const parents = c.parents.map((p) => map.get(p) ?? p)
    if (tree === c.tree && parents.every((p, i) => p === c.parents[i])) continue
    // its own changes were all purged: one plain line in the history list
    const was = c.parents[0] ? treeOfOld.get(c.parents[0]) ?? EMPTY_TREE : EMPTY_TREE
    const now = c.parents[0] ? newTreeOf.get(c.parents[0]) ?? EMPTY_TREE : EMPTY_TREE
    const gone = c.parents.length <= 1 && c.tree !== was && tree === now && !/^Sync-kind: (restore|restart)$/m.test(c.message)
    const message = gone ? `Files removed for good\n\n${TRAILER.kind}: removed` : c.message
    const env = { GIT_AUTHOR_NAME: c.an, GIT_AUTHOR_EMAIL: c.ae, GIT_AUTHOR_DATE: c.ad, GIT_COMMITTER_NAME: c.cn, GIT_COMMITTER_EMAIL: c.ce, GIT_COMMITTER_DATE: c.cd }
    const made = (await repo.run(['commit-tree', tree, ...parents.flatMap((p) => ['-p', p])], { env, input: message + '\n' })).stdout.toString('utf8').trim()
    map.set(c.commit, made)
  }
  if (!map.size) return null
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

/** Start the history again from main's tree without the purged entries (see the header). The caller holds the lock. */
async function startAgain(sync: SyncService, rootId: string, repo: GitRepo, drop: (p: string, oid: string) => boolean, why: 'purge' | 'account'): Promise<void> {
  const ctx = sync.ctx
  const main = await repo.ref('refs/heads/main')
  for (const r of openPendingRows(ctx, rootId)) await closeRow(ctx, repo, r)
  for (const { ref } of await refsOf(repo)) if (ref !== 'refs/heads/main') await repo.run(['update-ref', '-d', ref], { okCodes: [1, 128] })
  const paths = new Set<string>()
  if (main) {
    const keep: TreeEntry[] = []
    for (const e of await repo.lsTree(await repo.treeOf(main))) { if (drop(e.path, e.oid)) paths.add(e.path); else keep.push({ path: e.path, mode: e.mode as Mode, oid: e.oid }) }
    const message = why === 'account' ? `History started again\n\n${TRAILER.kind}: restart` : `History restarted because files were permanently deleted\n\n${TRAILER.kind}: restart`
    const head = await repo.commit(await repo.buildTree(keep), [], { name: 'team', email: 'team@users.invalid' }, message)
    if (!(await repo.casRef('refs/heads/main', head, main))) throw new Error('folder sync: main moved during a start again')
    ctx.db.transaction(() => {
      ctx.db.query('DELETE FROM sync_idmap WHERE root_id = ?').run(rootId)
      ctx.db.query('INSERT INTO sync_idmap (root_id, old_commit, new_commit) VALUES (?, ?, ?)').run(rootId, main, head)
    })()
  }
  await repo.run(['gc', '--prune=now', '--quiet'], { timeoutMs: 10 * 60_000 })
  const prev = (ctx.db.query('SELECT purged_paths FROM sync_roots WHERE id = ?').get(rootId) as { purged_paths: string | null } | null)?.purged_paths ?? null
  ctx.db.query('UPDATE sync_roots SET purged_at = ?, purged_paths = ?, head = NULL, bytes = ? WHERE id = ?').run(new Date().toISOString(), mergePaths(prev, [...paths]), repo.bytes(), rootId)
  audit(ctx.db, { actor: null, action: 'sync.reroot', target: rootId, detail: { reason: why } })
}

export type PurgeOutcome = 'none' | 'nothing' | 'rewritten' | 'restarted' | 'failed'

/** One synced folder's waiting items, under its lock (see the header). */
export async function purgeRoot(sync: SyncService, rootId: string): Promise<PurgeOutcome> {
  const ctx = sync.ctx
  const place = lockPlace(ctx, rootId)
  if (!place || !purgeItems(ctx.db, rootId).length) return 'none'
  return inProjectQueue(ctx, place, async () => {
    const items = purgeItems(ctx.db, rootId)
    if (!items.length) return 'none'
    await recoverJournals(ctx, rootId)
    const repo = sync.repo(rootId)
    if (!isRepo(repo.dir)) { settlePurgeItems(ctx.db, rootId, items); return 'nothing' }
    const root: Root | null = sync.rootById(rootId)
    // 1. main is what the team holds now (a file deleted and purged with no sync call since is still in main)
    if (root) {
      try { await sync.teamCommit(root, repo, 'team', { stale: true }) } catch (e) { ctx.log.warn('folder sync: the team-side point before a purge failed', { err: e, root: rootId }) }
    }
    const main = await repo.ref('refs/heads/main')
    const mainEntries = await sync.entriesOf(repo, main)
    const drop = dropRule(items, (p) => mainEntries.get(p)?.oid, root ? root.limited : null)
    if (items.some((i) => i.why === 'account')) {
      await startAgain(sync, rootId, repo, drop, 'account')
      settlePurgeItems(ctx.db, rootId, items)
      return 'restarted'
    }
    // 2. text conflicts on a purged path: closed, their refs go
    const covered = purgeTest(items)
    for (const r of openPendingRows(ctx, rootId)) if (conflictsOf(r).some((c) => covered(c.path))) await closeRow(ctx, repo, r)
    // 3-4. the rewrite into <id>.git.new
    let built: Rewritten | null
    try { built = await buildRewrite(ctx, rootId, repo, items, drop) } catch (e) {
      fs.rmSync(repoPaths(ctx, rootId).next, { recursive: true, force: true })
      ctx.log.warn('folder sync: removing deleted files from a history failed', { err: e, root: rootId })
      const now = items.some((i) => i.why === 'limited') || items.some((i) => (i.failed ?? 0) + 1 >= REWRITE_FALLBACK_AFTER)
      if (!now) { settlePurgeItems(ctx.db, rootId, [], { failed: items }); return 'failed' }
      await startAgain(sync, rootId, repo, drop, 'purge')
      settlePurgeItems(ctx.db, rootId, items)
      return 'restarted'
    }
    if (!built) { settlePurgeItems(ctx.db, rootId, items); return 'nothing' }
    // 5. the swap
    swapIn(ctx, rootId)
    if (root) await sync.main(root, repo)
    ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(repo.bytes(), rootId)
    return 'rewritten'
  })
}

/** `git repack --geometric=2 -d` for one repo under its lock (unreachable objects stay: no prune). */
export async function repackRoot(sync: SyncService, rootId: string): Promise<boolean> {
  const place = lockPlace(sync.ctx, rootId)
  if (!place) return false
  return inProjectQueue(sync.ctx, place, async () => {
    const repo = sync.repo(rootId)
    if (!isRepo(repo.dir)) return false
    await repo.run(['repack', '--geometric=2', '-d', '--quiet'], { timeoutMs: 10 * 60_000 })
    sync.ctx.db.query('UPDATE sync_roots SET bytes = ? WHERE id = ?').run(repo.bytes(), rootId)
    return true
  })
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
    try { ids = (ctx.db.query('SELECT id FROM sync_roots ORDER BY created_at, id').all() as { id: string }[]).map((r) => r.id) } catch { return }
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
export function bundleSyncRepos(ctx: AppContext, outDir: string): Promise<{ count: number; bytes: number } | null> {
  return bundleAll(ctx.files.fx.root, outDir, async (id, fn) => {
    const place = lockPlace(ctx, id)
    if (!place) return fn()
    await inProjectQueue(ctx, place, fn)
  })
}
