// Writing received files into a synced folder (docs/decisions/20261202-folder-sync.md, "Desktop app"; plan
// "Receiving on the computer", H3 of review 2). No link or junction on the way:
//
// - Every write, delete or trash move first checks each parent from the synced root down with lstat: each must be a
//   real folder (not a symlink, not a Windows junction or other reparse point: Node's lstat shows those as links) on
//   the root's device. A missing parent is made one level at a time and checked the same way.
// - The bytes go into a new temp file in that parent (created with O_EXCL: never through a name that is there), get
//   their mode, then the parents are checked again (the same device and inode for each, so a folder swapped for a
//   link between the two checks is seen), then the temp file is renamed over the target. A target that is a link or a
//   folder is not replaced.
// - When a check fails nothing is written there; the caller lists the path on the pane.
// - A received delete goes to the system trash (Trash, Recycle Bin, gio trash) only after the same checks. Where the
//   trash does not work (network drives, OneDrive placeholders, exFAT, Linux without gio) the file moves to a folder the
//   app keeps (`fallback`, kept 30 days). Never a hard delete.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { SYNC_TEMP_PREFIX } from './read'

export class UnsafePath extends Error {
  constructor(readonly rel: string, why: string) { super(`${rel}: ${why}`); this.name = 'UnsafePath' }
}

type Id = { dev: number; ino: number }

const parts = (rel: string) => rel.split('/').filter(Boolean)

/** Check (and with `make`, make) every parent of `rel` under `root` (see the header). The device and inode of each,
 * from the root down. Throws UnsafePath. */
export function parentChain(root: string, rel: string, o: { make?: boolean } = {}): Id[] {
  const segs = parts(rel)
  if (!segs.length || segs.some((s) => s === '.' || s === '..')) throw new UnsafePath(rel, 'bad path')
  let rootSt: fs.Stats
  try { rootSt = fs.lstatSync(root) } catch { throw new UnsafePath(rel, 'the folder is gone') }
  if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) throw new UnsafePath(rel, 'the folder is not a real folder')
  const chain: Id[] = [{ dev: rootSt.dev, ino: rootSt.ino }]
  let cur = root
  for (const seg of segs.slice(0, -1)) {
    cur = path.join(cur, seg)
    let st: fs.Stats
    try {
      st = fs.lstatSync(cur)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || !o.make) throw new UnsafePath(rel, 'a parent folder is missing')
      try { fs.mkdirSync(cur, { mode: 0o755 }) } catch (e2) { if ((e2 as NodeJS.ErrnoException).code !== 'EEXIST') throw new UnsafePath(rel, 'a parent folder could not be made') }
      st = fs.lstatSync(cur)
    }
    if (st.isSymbolicLink() || !st.isDirectory()) throw new UnsafePath(rel, 'a parent is a link or not a folder')
    if (st.dev !== rootSt.dev) throw new UnsafePath(rel, 'a parent is on another drive')
    chain.push({ dev: st.dev, ino: st.ino })
  }
  return chain
}

const sameChain = (a: Id[], b: Id[]) => a.length === b.length && a.every((x, i) => x.dev === b[i]!.dev && x.ino === b[i]!.ino)

/** Test seam: called between the first check and the rename (a test swaps a parent for a link there). */
export const writeHooks: { beforeRename?: (rel: string) => void } = {}

/** The target of a write may be replaced: missing, or a regular file (never a link or a folder). */
function replaceable(abs: string, rel: string) {
  let st: fs.Stats
  try { st = fs.lstatSync(abs) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e }
  if (st.isSymbolicLink() || !st.isFile()) throw new UnsafePath(rel, 'the file is a link or a folder')
}

/** Write a received file (see the header): its bytes, or a file of the app's own to copy. `exec`: the executable bit (macOS and Linux; Windows ignores it). `fresh`:
 * only when nothing has that name (a conflict copy). Throws UnsafePath, or EEXIST with `fresh`. */
export function safeWrite(root: string, rel: string, bytes: Uint8Array | { file: string }, o: { exec?: boolean; fresh?: boolean } = {}): fs.Stats {
  const chain = parentChain(root, rel, { make: true })
  const abs = path.join(root, ...parts(rel))
  const dir = path.dirname(abs)
  if (o.fresh) { if (fs.existsSync(abs) || isLink(abs)) { const e = new Error('exists') as NodeJS.ErrnoException; e.code = 'EEXIST'; throw e } } else replaceable(abs, rel)
  const tmp = path.join(dir, `${SYNC_TEMP_PREFIX}${crypto.randomBytes(6).toString('hex')}.tmp`)
  const mode = o.exec ? 0o755 : 0o644
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), mode)
  try {
    try {
      if (bytes instanceof Uint8Array) {
        let at = 0
        while (at < bytes.length) at += fs.writeSync(fd, bytes, at, bytes.length - at)
      } else {
        // a large file from the app's own download folder, copied in parts (never whole in memory)
        const src = fs.openSync(bytes.file, 'r')
        try {
          const buf = Buffer.alloc(1024 * 1024)
          for (let at = 0; ;) {
            const n = fs.readSync(src, buf, 0, buf.length, at)
            if (n <= 0) break
            let w = 0
            while (w < n) w += fs.writeSync(fd, buf, w, n - w)
            at += n
          }
        } finally {
          fs.closeSync(src)
        }
      }
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    if (process.platform !== 'win32') fs.chmodSync(tmp, mode)
    writeHooks.beforeRename?.(rel)
    // the parents again: the same folders, still no link on the way
    const again = parentChain(root, rel)
    if (!sameChain(chain, again)) throw new UnsafePath(rel, 'a parent folder changed while writing')
    if (o.fresh) {
      // never over a name that appeared meanwhile: link (no replace), then remove the temp name
      placeNew(tmp, abs)
      fs.rmSync(tmp, { force: true })
    } else {
      replaceable(abs, rel)
      fs.renameSync(tmp, abs)
    }
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
  return fs.lstatSync(abs)
}

function isLink(abs: string): boolean {
  try { return fs.lstatSync(abs).isSymbolicLink() } catch { return false }
}

/** Move a file of the folder to another name in the folder (a local edit kept as a copy). Same checks. */
export function safeRename(root: string, from: string, to: string): fs.Stats {
  const a = parentChain(root, from)
  const b = parentChain(root, to, { make: true })
  const src = path.join(root, ...parts(from))
  const dst = path.join(root, ...parts(to))
  const st = fs.lstatSync(src)
  if (st.isSymbolicLink() || !st.isFile()) throw new UnsafePath(from, 'the file is a link or a folder')
  if (fs.existsSync(dst) || isLink(dst)) throw new UnsafePath(to, 'the name is taken')
  if (!sameChain(a, parentChain(root, from)) || !sameChain(b, parentChain(root, to))) throw new UnsafePath(from, 'a parent folder changed')
  placeNew(src, dst)
  fs.rmSync(src, { force: true })
  return fs.lstatSync(dst)
}

/** Give a file a second, new name, never over one that is there: a hard link, else (a drive with no hard links: FAT,
 * exFAT) a copy that fails when the name is taken. The caller removes the first name. */
function placeNew(from: string, to: string) {
  try {
    fs.linkSync(from, to)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw e
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
  }
}

/** The system trash (Electron's shell.trashItem); false or a throw: it did not work there. */
export type TrashFn = (abs: string) => Promise<boolean>

/**
 * Move a file of the folder to the trash (see the header): the system trash, else `fallback` (the app's own folder,
 * kept 30 days: dropOldFallback). Returns where it went. Throws UnsafePath when a check fails (nothing moved).
 */
export async function safeTrash(root: string, rel: string, trash: TrashFn, fallback: string): Promise<'trash' | 'fallback'> {
  const chain = parentChain(root, rel)
  const abs = path.join(root, ...parts(rel))
  const st = fs.lstatSync(abs)
  if (st.isDirectory()) throw new UnsafePath(rel, 'a folder')
  writeHooks.beforeRename?.(rel)
  if (!sameChain(chain, parentChain(root, rel))) throw new UnsafePath(rel, 'a parent folder changed')
  try {
    if (await trash(abs)) return 'trash'
  } catch {}
  // the same checks again before the app's own move
  if (!sameChain(chain, parentChain(root, rel))) throw new UnsafePath(rel, 'a parent folder changed')
  const day = new Date().toISOString().slice(0, 10)
  const dir = path.join(fallback, day, crypto.randomBytes(6).toString('hex'))
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const dst = path.join(dir, path.basename(abs))
  try {
    fs.renameSync(abs, dst)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    // another drive: copy, then remove the original (the copy is whole first)
    fs.copyFileSync(abs, dst, fs.constants.COPYFILE_EXCL)
    fs.rmSync(abs)
  }
  return 'fallback'
}

/** Remove the app's fallback trash folders older than `days` (one folder per day, named YYYY-MM-DD). */
export function dropOldFallback(fallback: string, days = 30, now = Date.now()) {
  let list: string[] = []
  try { list = fs.readdirSync(fallback) } catch { return }
  for (const d of list) {
    const t = Date.parse(`${d}T00:00:00Z`)
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(t) && now - t > days * 86_400_000) fs.rmSync(path.join(fallback, d), { recursive: true, force: true })
  }
}
