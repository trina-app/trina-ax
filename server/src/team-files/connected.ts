// Connected folders: a folder of the server Mac — a NAS share mounted in Finder (/Volumes/<share>), Google Drive for
// desktop (~/Library/CloudStorage/GoogleDrive-…/My Drive), or any ordinary folder — mirrored read-only into the team
// folder at connected/<name>. A mirror, not a link: the team folder refuses symbolic links everywhere, and a copy lets
// read / grep / search / OCR / previews and the folder rules work unchanged. Changes flow one way (source → team
// folder), every 10 minutes and on "sync now".
//
// The mirror only touches what it wrote itself (connected_files): a file someone saved into connected/<name>, or a
// mirrored file someone changed there, is never overwritten or deleted by a sync. Only the owner connects a folder
// (with their password): it reads a path of the server Mac. Hidden files, symbolic links, names the team folder doesn't
// accept and files over 100 MB are skipped. The source is checked again at every sync and a sync never follows a link
// out of it (people who can write to a share could otherwise point it at the server's own data).
import type { Database } from 'bun:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FolderRuleInput } from '@mycel/shared/api'
import { afterAccessChange, captureState, dropFolderRow, ensureFolderRow, getFolderByPath, writeFolderAccess } from '../admin/folders'
import type { AppContext } from '../context'
import { newId } from '../db'
import { badSegment } from '../policy/names'
import { resolveLayout } from '../system/layout'
import { currentPlan } from '../system/limits'
import { storageRoom } from '../system/storage'
import { openedPath } from './place'
import { createIn, lstatIn, lstatPinned, mkdirAt, mkdirsFor, placeIn, readdirPinned, rmdirPinned, tempName, unlinkAt, unlinkIn, withDir } from '../policy/pinned'

export const CONNECTED_ROOT = 'connected'
const FILE_MAX = 100 * 1024 * 1024
const LIST_MAX = 50_000
const RUN_COPIES_MAX = 2000
const RUN_BYTES_MAX = 2 * 1024 * 1024 * 1024
const EVERY_MS = 10 * 60_000

export interface ConnectedRow {
  id: string; name: string; source: string; created_by: string | null; created_at: string
  last_sync_at: string | null; last_status: string | null; last_error: string | null; files: number; bytes: number
}
export interface SyncResult { copied: number; updated: number; removed: number; kept: number; skipped: number; pending: boolean; files: number; bytes: number }

export class ConnectedError extends Error {}

/** A folder name under connected/: what the team folder accepts as one path segment. */
export function checkName(name: string): string {
  const n = name.trim().normalize('NFC')
  if (!n || n.length > 60 || badSegment(n) || n.startsWith('.')) throw new ConnectedError('bad_name')
  return n
}

/** Linux self-host (docs/INSTALL-LINUX.md "연결 폴더"): only mounted storage under these folders. /home is not seen by
 * the server unit (ProtectHome=yes) and the hosted cloud has no connected folders at all (server/src/system/deployment.ts). */
export const LINUX_ROOTS = ['/mnt', '/media', '/srv']

/**
 * The source must be a folder that is meant for sharing, and never the team folder or the server's data.
 * macOS: under /Volumes (mounted disks and NAS shares), ~/Library/CloudStorage (Google Drive, OneDrive, Dropbox …),
 * /Users/Shared, or a visible folder in the home (not the home itself, nothing hidden, not ~/Library otherwise).
 * Linux: a folder below /mnt/<name>, /media/<name> or /srv/<name> (a mount point itself counts), outside the install.
 */
export function checkSource(raw: string, o: { home?: string; teamRoot: string; dataDir: string; platform?: NodeJS.Platform; linuxRoots?: string[]; installBase?: string | null }): string {
  const linux = (o.platform ?? process.platform) === 'linux'
  raw = raw.trim()
  if (!linux && (raw === '~' || raw.startsWith('~/'))) raw = path.join(o.home ?? os.homedir(), raw.slice(1))
  if (!path.isAbsolute(raw)) throw new ConnectedError(linux ? 'not_absolute_linux' : 'not_absolute')
  let real: string
  try { real = fs.realpathSync(raw) } catch { throw new ConnectedError(linux ? 'not_found_linux' : 'not_found') }
  if (!fs.statSync(real).isDirectory()) throw new ConnectedError('not_folder')
  const inside = (p: string, root: string) => p === root || p.startsWith(root + '/')
  const own = [o.teamRoot, o.dataDir, ...(o.installBase ? [o.installBase] : [])]
  for (const x of own) {
    let r: string
    try { r = fs.realpathSync(x) } catch { r = path.resolve(x) }
    if (inside(real, r) || inside(r, real)) throw new ConnectedError('team_folder')
  }
  if (real.split('/').some((s) => s.startsWith('.'))) throw new ConnectedError('hidden')
  if (linux) {
    const roots = (o.linuxRoots ?? LINUX_ROOTS).map((r) => { try { return fs.realpathSync(r) } catch { return r } })
    if (!roots.some((r) => real.startsWith(r + '/'))) throw new ConnectedError('not_allowed_linux')
    return real
  }
  const home = fs.realpathSync(o.home ?? os.homedir())
  const cloud = path.join(home, 'Library', 'CloudStorage')
  const ok = (real.startsWith('/Volumes/') && real.split('/').length >= 3)
    || (real.startsWith(cloud + '/'))
    || inside(real, '/Users/Shared')
    || (real.startsWith(home + '/') && !inside(real, path.join(home, 'Library')))
  if (!ok) throw new ConnectedError('not_allowed')
  return real
}

interface ManifestRow { path: string; size: number; mtime_ms: number; src_size: number; src_mtime_ms: number }
type Manifest = Map<string, ManifestRow>

export class ConnectedFolders {
  private running = new Map<string, Promise<SyncResult>>()
  /** home: the Mac user's home folder; platform / linuxRoots: the Linux rules (tests point them at temporary folders) */
  constructor(private ctx: AppContext, private o: { home?: string; platform?: NodeJS.Platform; linuxRoots?: string[] } = {}) {}
  private get db(): Database { return this.ctx.db }
  private get root() { return this.ctx.files.fx.root }

  list(): ConnectedRow[] { return this.db.query('SELECT * FROM connected_folders ORDER BY name').all() as ConnectedRow[] }
  get(id: string): ConnectedRow | null { return this.db.query('SELECT * FROM connected_folders WHERE id = ?').get(id) as ConnectedRow | null }
  folderPath(c: Pick<ConnectedRow, 'name'>) { return `${CONNECTED_ROOT}/${c.name}` }
  private sourceRules() {
    return { home: this.o.home, teamRoot: this.root, dataDir: this.ctx.engineConfig.dataDir,
      ...(this.o.platform ? { platform: this.o.platform } : {}), ...(this.o.linuxRoots ? { linuxRoots: this.o.linuxRoots } : {}),
      installBase: this.ctx.config.mode === 'prod' ? resolveLayout(this.ctx.config).base : null }
  }

  /** Connect a folder: everyone in the team can read it by default (change it in Folder permissions). */
  add(o: { name: string; source: string; actor: string }): ConnectedRow {
    const name = checkName(o.name)
    const source = checkSource(o.source, this.sourceRules())
    if (this.db.query('SELECT 1 FROM connected_folders WHERE name = ?').get(name)) throw new ConnectedError('name_taken')
    const rel = `${CONNECTED_ROOT}/${name}`
    const abs = path.join(this.root, CONNECTED_ROOT, name)
    if (fs.existsSync(abs)) throw new ConnectedError('name_taken')
    mkdirAt(this.root, [CONNECTED_ROOT, name], { parents: true })
    const id = newId()
    const rules: FolderRuleInput[] = [{ subjectType: 'everyone', subjectId: null, access: 'read' }]
    const before = captureState(this.db)
    this.db.transaction(() => {
      this.db.query('INSERT INTO connected_folders (id, name, source, created_by) VALUES (?, ?, ?, ?)').run(id, name, source, o.actor)
      writeFolderAccess(this.db, ensureFolderRow(this.db, rel).id, { rules }, o.actor)
      this.db.query("INSERT INTO audit_log (actor_id, action, target, detail) VALUES (?, 'connected.add', ?, ?)").run(o.actor, rel, JSON.stringify({ source }))
    })()
    afterAccessChange(this.ctx, before, { actor: o.actor, target: rel, created: [rel] })
    return this.get(id)!
  }

  /** Disconnect: the files the mirror wrote (and nobody changed) go away; anything else in the folder stays. */
  remove(id: string, actor: string): boolean {
    const c = this.get(id)
    if (!c) return false
    this.dropMirrored(c, this.manifest(id), new Set())
    // folders the mirror leaves empty go too; an emptied mirror folder loses its rules row (nothing is left to guard)
    const base = path.join(this.root, CONNECTED_ROOT, c.name)
    const prune = (dir: string): boolean => {
      let st: fs.Stats
      // never through a link (policy/pinned.ts): a folder swapped for one is left, not listed or removed through it
      try { st = lstatPinned(dir) } catch { return true }
      if (!st.isDirectory()) return false
      let empty = true
      for (const n of readdirPinned(dir)) if (!prune(path.join(dir, n))) empty = false
      if (empty) { try { rmdirPinned(dir) } catch { return false } }
      return empty
    }
    const gone = prune(base)
    const before = captureState(this.db)
    this.db.transaction(() => {
      if (gone) { const f = getFolderByPath(this.db, this.folderPath(c)); if (f) dropFolderRow(this.db, f.id) }
      this.db.query('DELETE FROM connected_folders WHERE id = ?').run(id)
      this.db.query("INSERT INTO audit_log (actor_id, action, target, detail) VALUES (?, 'connected.remove', ?, ?)").run(actor, this.folderPath(c), JSON.stringify({ source: c.source }))
    })()
    afterAccessChange(this.ctx, before, { actor, target: this.folderPath(c) })
    return true
  }

  private manifest(id: string): Manifest {
    const rows = this.db.query('SELECT path, size, mtime_ms, src_size, src_mtime_ms FROM connected_files WHERE folder_id = ?').all(id) as ManifestRow[]
    return new Map(rows.map((r) => [r.path, r]))
  }

  /** The source's files (relative path → stats), without hidden files, links, unacceptable names or huge files. */
  private listSource(src: string): { files: Map<string, fs.Stats>; raw: Map<string, string>; skipped: number } {
    const files = new Map<string, fs.Stats>()
    // the key (every name composed, NFC) -> the path as the source spells it (a Mac's share keeps Korean names decomposed)
    const raw = new Map<string, string>()
    let skipped = 0
    const walk = (rel: string[], nrel: string[]) => {
      const dir = path.join(src, ...rel)
      // a folder that became a link (or now resolves elsewhere) since its parent was read is never entered; the source
      // itself changed after the check: the sync stops (an empty listing would remove the whole mirror)
      if (!realFolder(dir)) { if (!rel.length) throw new ConnectedError('moved'); skipped++; return }
      const names = fs.readdirSync(dir)
      for (const n of names.sort()) {
        if (files.size >= LIST_MAX) return
        if (n.startsWith('.') || n.startsWith('~$')) continue
        const nfc = n.normalize('NFC')
        if (badSegment(nfc)) { skipped++; continue }
        let st: fs.Stats
        try { st = fs.lstatSync(path.join(src, ...rel, n)) } catch { skipped++; continue }
        if (st.isDirectory()) walk([...rel, n], [...nrel, nfc])
        else if (st.isFile()) { if (st.size > FILE_MAX) skipped++; else { const key = [...nrel, nfc].join('/'); if (files.has(key)) skipped++; else { files.set(key, st); raw.set(key, [...rel, n].join('/')) } } }
      }
    }
    walk([], [])
    return { files, raw, skipped }
  }

  /** The team path (names from the team root) of `rel` in the mirror folder, its folders made through held folders
   * (policy/pinned.ts): a link or a file on the way is refused, never followed. */
  private dest(c: ConnectedRow, rel: string): string[] {
    const segs = [CONNECTED_ROOT, c.name, ...rel.split('/')]
    try { mkdirsFor(this.root, segs) } catch { throw new ConnectedError('blocked') }
    return segs
  }

  private dropMirrored(c: ConnectedRow, man: Manifest, keep: Set<string>): { removed: number; kept: number } {
    let removed = 0, kept = 0
    for (const [rel, m] of man) {
      if (keep.has(rel)) continue
      const segs = [CONNECTED_ROOT, c.name, ...rel.split('/')]
      try {
        // looked at and removed in its held folder (policy/pinned.ts): what goes is the file that was looked at
        withDir(this.root, segs.slice(0, -1), (d) => {
          const name = segs[segs.length - 1]!
          const st = lstatIn(d, name)
          if (!st) return
          if (st.isFile() && st.size === m.size && Math.floor(st.mtimeMs) === m.mtime_ms) { unlinkIn(d, name); removed++ } else kept++
        })
      } catch { /* already gone, or its folder is no longer a folder */ }
      this.db.query('DELETE FROM connected_files WHERE folder_id = ? AND path = ?').run(c.id, rel)
    }
    return { removed, kept }
  }

  isSyncing(id: string) { return this.running.has(id) }

  sync(id: string): Promise<SyncResult> {
    const going = this.running.get(id)
    if (going) return going
    const p = this.doSync(id).finally(() => this.running.delete(id))
    this.running.set(id, p)
    return p
  }

  private async doSync(id: string): Promise<SyncResult> {
    const c = this.get(id)
    if (!c) throw new ConnectedError('not_found')
    const now = new Date().toISOString()
    let listed: { files: Map<string, fs.Stats>; raw: Map<string, string>; skipped: number }
    try {
      // the source is checked again at every sync, not only when it was connected: someone who can write to the share
      // may have replaced it with a link (to the server's own data, for example). It must still be the same real folder.
      if (!fs.lstatSync(c.source).isDirectory()) throw new ConnectedError('moved')
      // a read error here (macOS privacy, a folder nobody may open) reaches the errno mapping below, not "not found"
      fs.realpathSync(c.source)
      let again: string
      try { again = checkSource(c.source, this.sourceRules()) } catch (e) {
        if (!(e instanceof ConnectedError)) throw e // a read error (macOS privacy, for example): reported as before
        throw new ConnectedError(e.message.startsWith('not_found') ? 'not_found' : 'moved')
      }
      if (again.normalize('NFC') !== c.source.normalize('NFC')) throw new ConnectedError('moved')
      listed = this.listSource(c.source)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (e instanceof ConnectedError) {
        this.db.query("UPDATE connected_folders SET last_sync_at = ?, last_status = 'error', last_error = ? WHERE id = ?").run(now, e.message, id)
        throw e
      }
      // macOS privacy (TCC): a background process may not read network volumes or cloud folders until allowed
      const why = code === 'EPERM' || code === 'EACCES' ? 'permission' : code === 'ENOENT' ? 'not_found' : 'unreadable'
      this.db.query("UPDATE connected_folders SET last_sync_at = ?, last_status = 'error', last_error = ? WHERE id = ?").run(now, why, id)
      throw new ConnectedError(why)
    }
    const man = this.manifest(id)
    // a mirror made before folder names were composed too: its rows carry the share's decomposed folder names; they move
    // to the composed spelling first, or the files (the same files on a disk that ignores the difference) would count
    // as changed here and be dropped for one sync
    for (const [k, m] of [...man]) {
      const nk = k.normalize('NFC')
      if (nk === k || man.has(nk)) continue
      this.db.query('UPDATE connected_files SET path = ? WHERE folder_id = ? AND path = ?').run(nk, id, k)
      man.delete(k); man.set(nk, m)
    }
    const r: SyncResult = { copied: 0, updated: 0, removed: 0, kept: 0, skipped: listed.skipped, pending: false, files: 0, bytes: 0 }
    let budget = RUN_BYTES_MAX
    const put = this.db.query('INSERT OR REPLACE INTO connected_files (folder_id, path, size, mtime_ms, src_size, src_mtime_ms) VALUES (?, ?, ?, ?, ?, ?)')
    let n = 0
    for (const [rel, st] of listed.files) {
      // the server keeps answering while a big share is copied
      if (++n % 50 === 0) await new Promise((r) => setImmediate(r))
      const m = man.get(rel)
      let dst: string[]
      try { dst = this.dest(c, rel) } catch { r.skipped++; continue }
      const dir = dst.slice(0, -1), name = dst[dst.length - 1]!
      let cur: fs.Stats | null = null
      try { cur = withDir(this.root, dir, (d) => lstatIn(d, name)) } catch { r.skipped++; continue }
      const unchangedHere = !!cur && !!m && cur.isFile() && cur.size === m.size && Math.floor(cur.mtimeMs) === m.mtime_ms
      const srcChanged = !m || m.src_size !== st.size || m.src_mtime_ms !== Math.floor(st.mtimeMs)
      if (cur && !unchangedHere) { r.kept++; if (m) this.db.query('DELETE FROM connected_files WHERE folder_id = ? AND path = ?').run(id, rel); continue }
      if (cur && !srcChanged) continue
      // with a plan, the disk near full or over the plan's limit (system/storage.ts): the file waits for the next sync
      if (r.copied + r.updated >= RUN_COPIES_MAX || st.size > budget || (currentPlan() && storageRoom(st.size)?.ok === false)) { r.pending = true; continue }
      // the copy is made and put in place through the held mirror folder (policy/pinned.ts): a folder on the way swapped
      // for a link after dest() is refused, so the server never writes outside the team folder
      const tmp = tempName()
      let tmpSt: fs.Stats
      try {
        const out = withDir(this.root, dir, (d) => createIn(d, tmp, 0o644))
        try {
          await copyNoFollow(path.join(c.source, ...(listed.raw.get(rel) ?? rel).split('/')), c.source, out)
          fs.futimesSync(out, st.atime, st.mtime)
          tmpSt = fs.fstatSync(out)
        } finally { fs.closeSync(out) }
      } catch {
        // the copy failed before it was put in place: its temp file goes, and only when it is still this copy
        try { withDir(this.root, dir, (d) => { const t = lstatIn(d, tmp); if (t) unlinkIn(d, tmp) }) } catch { /* its folder moved */ }
        r.skipped++; continue
      }
      let after: fs.Stats
      // placeIn removes its own temp file (or keeps an old file it could not swap back, which is not deleted here)
      try { after = withDir(this.root, dir, (d) => { placeIn(d, tmp, tmpSt, name); return lstatIn(d, name) ?? tmpSt }) } catch { r.skipped++; continue }
      put.run(id, rel, after.size, Math.floor(after.mtimeMs), st.size, Math.floor(st.mtimeMs))
      budget -= st.size
      if (cur) r.updated++; else r.copied++
    }
    const gone = this.dropMirrored(c, man, new Set(listed.files.keys()))
    r.removed = gone.removed
    r.kept += gone.kept
    const tot = this.db.query('SELECT count(*) AS n, coalesce(sum(size), 0) AS b FROM connected_files WHERE folder_id = ?').get(id) as { n: number; b: number }
    r.files = tot.n
    r.bytes = tot.b
    this.db.query('UPDATE connected_folders SET last_sync_at = ?, last_status = ?, last_error = NULL, files = ?, bytes = ? WHERE id = ?')
      .run(now, r.pending ? 'partial' : 'ok', r.files, r.bytes, id)
    return r
  }

  /** Every 10 minutes (and a minute after the start), outside tests. */
  startLoop(): void {
    const tick = () => { for (const c of this.list()) void this.sync(c.id).catch(() => {}) }
    const first = setTimeout(tick, 60_000)
    const every = setInterval(tick, EVERY_MS)
    first.unref?.(); every.unref?.()
    this.ctx.onClose(() => { clearTimeout(first); clearInterval(every) })
  }
}

const nfc = (p: string) => p.normalize('NFC')
const within = (p: string, root: string) => nfc(p) === nfc(root) || nfc(p).startsWith(nfc(root) + '/')

/** A real folder at exactly this path: not a link, and no link on the way (realpath gives the same path). A folder that
 * may not be read throws (EPERM / EACCES: reported as "permission", never skipped silently). */
function realFolder(p: string): boolean {
  try { return fs.lstatSync(p).isDirectory() && nfc(fs.realpathSync(p)) === nfc(p) } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'EPERM' || code === 'EACCES') throw e
    return false
  }
}

// where an open file really is (place.ts); named here too for what already imports it from this file
export { openedPath }

/** Copy one source file without ever following a link: not in its last name (O_NOFOLLOW), and not in a folder on the
 * way that was swapped for a link after the listing (the opened file must really be inside the source). O_NONBLOCK:
 * a pipe planted in place of a file cannot hang the sync. Unknown where the file is: refused. */
async function copyNoFollow(file: string, source: string, out: number): Promise<void> {
  const k = fs.constants
  const inp = await fs.promises.open(file, k.O_RDONLY | k.O_NOFOLLOW | k.O_NONBLOCK)
  try {
    const st = await inp.stat()
    if (!st.isFile() || st.size > FILE_MAX) throw new Error('not a file')
    const where = openedPath(inp.fd)
    if (!where || !within(where, source)) throw new Error('outside the source')
    // `out`: the new file, made in its held folder by the caller
    const buf = Buffer.allocUnsafe(Math.min(st.size + 1, 1 << 20)) // per call: syncs of two folders may run at once
    let total = 0
    for (;;) {
      const { bytesRead } = await inp.read(buf, 0, buf.length, null)
      if (bytesRead <= 0) break
      total += bytesRead
      if (total > FILE_MAX) throw new Error('too large')
      let off = 0
      while (off < bytesRead) off += await new Promise<number>((res, rej) => fs.write(out, buf, off, bytesRead - off, null, (e, n) => (e ? rej(e) : res(n))))
    }
  } finally { await inp.close() }
}

const SINGLETON = new WeakMap<AppContext, ConnectedFolders>()
export function connectedFolders(ctx: AppContext): ConnectedFolders {
  let c = SINGLETON.get(ctx)
  if (!c) { c = new ConnectedFolders(ctx); SINGLETON.set(ctx, c); if (process.env.NODE_ENV !== 'test') c.startLoop() }
  return c
}

