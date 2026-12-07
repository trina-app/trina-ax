// Use a team path exactly where the permission check looked: never through a link at any step.
//
// authorize() (policy/authorize.ts) walks a path name by name with lstat and refuses links. What uses the path then
// (open, list, create, rename, delete) used to name it again from the root, and the system follows a link in any folder
// on the way. A dev environment run writes the person's own folders, so between the check and the use it can swap a
// folder on the checked path for a link to another group's folder (or an atomic exchange of the two): the write then
// landed there, the listing showed its names, a move took its file (tests/security/files-toctou-race.test.ts).
//
// Here every operation on a path below a registered team root starts from the root's open folder and goes one name at a
// time, each step refusing a link:
//   - Linux: `/proc/self/fd/<folder>/<name>`. The kernel resolves `/proc/self/fd/<n>` to the very folder held open, so
//     each step is an *at call on that folder (openat, mkdirat, renameat, unlinkat, fstatat, getdents).
//   - macOS: the folder is opened with O_NOFOLLOW_ANY (no link at any step, the kernel's own check), and the operation
//     on a name in it is an *at call through bun:ffi (mkdirat, renameatx_np with RENAME_NOFOLLOW_ANY, unlinkat,
//     fstatat, fdopendir).
//   - Anything else (or when /proc or bun:ffi is missing): the plain call, with the chain checked before and after.
// A link met on the way is refused (Denied); every other error keeps its system code (ENOENT, EEXIST, ENOTEMPTY,
// ENOTDIR, …), so callers answer exactly as before. The team folder holds no link the product made: authorize() refuses
// one anywhere, so none is kept here either.
//
// A path outside every team root (uploads, caches, work folders: the server's own) goes to node:fs unchanged.
//
// Writes that take several steps (a temp file, a check of the target, a rename, an undo) use the held-folder section at
// the end of this file instead: the parent folder held open for all of them, and checked to be still where it was
// authorized before and after the change (docs/decisions/20261202-store-race-free-writes.md).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { CString, dlopen, FFIType, read } from 'bun:ffi'
import { PRODUCT } from '@mycel/shared'
import { Denied } from './errors'
import { verifyChain } from './resolve'

const C = fs.constants
/** The refusal of a path that has a link on the way now (it had none when it was checked). */
export const LINKED = 'path changed while it was being used (symbolic link)'

/** Who hears of a name the server made, moved in or chmod'ed in a team folder (its absolute path). The dev environment's
 * run account reads the team folders through ACLs; a file the server makes while a run lives (an explicit 0600 cuts
 * the run's entry by the mask; a file renamed in from a work folder has no entry at all) is opened to that run at once
 * (devenv/srt/runner.ts accessRefresh: QA 2026-12-07, a dev server got 404 for the index.html the AI had just saved).
 * A listener never throws into a write; it only notes the path. */
const teamChanges = new Set<(abs: string) => void>()
export function onTeamChange(fn: (abs: string) => void): () => void { teamChanges.add(fn); return () => { teamChanges.delete(fn) } }
function told(abs: string): void {
  if (!teamChanges.size || !teamPathOf(abs)?.segs.length) return
  for (const f of teamChanges) { try { f(abs) } catch { /* a listener never stops a write */ } }
}

/** registered team roots (as callers name them) -> their real path (the start of every walk: the root itself is the
 * server's, never a person's) */
const roots = new Map<string, string>()
/** A team folder: paths below it are used only through this module's walk. Linux and macOS must have their walk
 * (/proc/self/fd; bun:ffi): without it the check-then-use gap is back, so Linux refuses to start and macOS says so. */
export function registerTeamRoot(root: string): void {
  const r = path.resolve(root)
  if (roots.has(r)) return
  if (platform() === 'plain' && (process.platform === 'linux' || process.platform === 'darwin')) {
    const why = process.platform === 'linux' ? '/proc/self/fd is not available (mount /proc)' : 'bun:ffi could not load libSystem'
    if (!plainSaid) { plainSaid = true; console.error(`team folder: no link-safe file access here: ${why}; a path could be swapped for a link between its permission check and its use`) }
    if (process.platform === 'linux') throw new Error(`team folder: refusing to start without link-safe file access: ${why}`)
  }
  let real = r
  try { real = fs.realpathSync(r) } catch { /* made later: as named */ }
  roots.set(r, real)
}
const realRoot = (root: string) => roots.get(root) ?? root

/** The registered team root `abs` is in, and the names below it (none for the root itself); null when outside. */
export function teamPathOf(abs: string): { root: string; segs: string[] } | null {
  const p = path.resolve(abs)
  let best: string | null = null
  for (const r of roots.keys()) if ((p === r || p.startsWith(r.endsWith(path.sep) ? r : r + path.sep)) && (!best || r.length > best.length)) best = r
  if (best === null) return null
  const rest = p.slice(best.length).split(path.sep).filter(Boolean)
  return { root: best, segs: rest }
}

// ---------------------------------------------------------------- platform layer

type Mode = 'linux' | 'mac' | 'plain'
let mode: Mode | null = null
let plainSaid = false
/** How paths below a team root are used here: 'linux' (/proc/self/fd), 'mac' (O_NOFOLLOW_ANY and bun:ffi *at calls),
 * 'plain' (elsewhere: the call with the chain checked before and after). */
export function pinnedMode(): Mode { return platform() }
function platform(): Mode {
  if (mode) return mode
  if (process.platform === 'linux') {
    let fd = -1
    try { fd = fs.openSync('/', C.O_RDONLY | C.O_DIRECTORY); fs.readlinkSync(`/proc/self/fd/${fd}`); mode = 'linux' } catch { mode = 'plain' } finally { if (fd >= 0) fs.closeSync(fd) }
    return mode
  }
  if (process.platform === 'darwin' && mac()) return (mode = 'mac')
  return (mode = 'plain')
}

const O_NOFOLLOW_ANY = 0x20000000 // macOS 11+: no link at any step of the path
const AT_FDCWD_MAC = -2
const AT_REMOVEDIR_MAC = 0x80
const AT_SYMLINK_NOFOLLOW_MAC = 0x20
const RENAME_NOFOLLOW_ANY = 0x10
const ERRNO_MAC: Record<number, string> = { 1: 'EPERM', 2: 'ENOENT', 5: 'EIO', 9: 'EBADF', 13: 'EACCES', 16: 'EBUSY', 17: 'EEXIST', 18: 'EXDEV', 20: 'ENOTDIR', 21: 'EISDIR', 22: 'EINVAL', 28: 'ENOSPC', 30: 'EROFS', 31: 'EMLINK', 62: 'ELOOP', 63: 'ENAMETOOLONG', 66: 'ENOTEMPTY', 69: 'EDQUOT' }

interface MacLib {
  mkdirat(fd: number, name: string, mode: number): void
  renameat(fromFd: number, from: string, toFd: number, to: string): void
  unlinkat(fd: number, name: string, dir: boolean): void
  fstatat(fd: number, name: string): fs.Stats
  readdir(fd: number): { name: string; type: number }[]
  /** a clone of the open file `src` as `name` in folder `dir` (APFS); false when the disk cannot (copy instead) */
  clone(src: number, dir: number, name: string): boolean
}
let macLib: MacLib | null | undefined
function mac(): MacLib | null {
  if (macLib !== undefined) return macLib
  try {
    const x = process.arch === 'x64' ? '$INODE64' : ''
    const I = FFIType.i32, P = FFIType.ptr
    const lib = dlopen('libSystem.B.dylib', {
      mkdirat: { args: [I, P, FFIType.u16], returns: I },
      renameatx_np: { args: [I, P, I, P, FFIType.u32], returns: I },
      unlinkat: { args: [I, P, I], returns: I },
      [`fstatat${x}`]: { args: [I, P, P, I], returns: I },
      [`fdopendir${x}`]: { args: [I], returns: P },
      [`readdir${x}`]: { args: [P], returns: P },
      closedir: { args: [P], returns: I },
      dup: { args: [I], returns: I },
      fclonefileat: { args: [I, I, P, FFIType.u32], returns: I },
      __error: { args: [], returns: P },
    }).symbols as any
    // a name with NUL would end early at the C call (another name): refused as node:fs refuses one
    const cs = (s: string) => {
      if (s.includes('\0')) throw Object.assign(new TypeError(`The argument 'path' must be a string without null bytes. Received '${s.replace(/\0/g, '\\x00')}'`), { code: 'ERR_INVALID_ARG_VALUE' })
      return Buffer.from(s + '\0', 'utf8')
    }
    const errnoError = (sys: string, name: string) => {
      const n = read.i32(lib.__error(), 0)
      const code = ERRNO_MAC[n] ?? `E${n}`
      return Object.assign(new Error(`${code}: ${sys} '${name}'`), { code, errno: -n, syscall: sys })
    }
    const fail = (sys: string, name: string): never => { throw errnoError(sys, name) }
    macLib = {
      mkdirat(fd, name, m) { const n = cs(name); if (lib.mkdirat(fd, n, m) !== 0) fail('mkdir', name) },
      renameat(a, from, b, to) { const f = cs(from), t = cs(to); if (lib.renameatx_np(a, f, b, t, RENAME_NOFOLLOW_ANY) !== 0) fail('rename', from) },
      unlinkat(fd, name, dir) { const n = cs(name); if (lib.unlinkat(fd, n, dir ? AT_REMOVEDIR_MAC : 0) !== 0) fail(dir ? 'rmdir' : 'unlink', name) },
      fstatat(fd, name) {
        const buf = new Uint8Array(256)
        const n = cs(name)
        if (lib[`fstatat${x}`](fd, n, buf, AT_SYMLINK_NOFOLLOW_MAC) !== 0) fail('lstat', name)
        // struct stat (64-bit inodes): dev i32 @0, mode u16 @4, nlink u16 @6, ino u64 @8, uid @16, gid @20, rdev @24,
        // atime @32, mtime @48, ctime @64, birthtime @80 (timespec), size @96, blocks @104, blksize @112
        const v = new DataView(buf.buffer)
        const ms = (o: number) => Number(v.getBigInt64(o, true)) * 1000 + Number(v.getBigInt64(o + 8, true)) / 1e6
        return new (fs.Stats as any)(v.getInt32(0, true), v.getUint16(4, true), v.getUint16(6, true), v.getUint32(16, true), v.getUint32(20, true),
          v.getInt32(24, true), v.getInt32(112, true), Number(v.getBigUint64(8, true)), Number(v.getBigInt64(96, true)), Number(v.getBigInt64(104, true)),
          ms(32), ms(48), ms(64), ms(80)) as fs.Stats
      },
      clone(src, dir, name) {
        const c = cs(name)
        if (lib.fclonefileat(src, dir, c, 0) === 0) return true
        const n = read.i32(lib.__error(), 0)
        if (n === 45 /* ENOTSUP */ || n === 18 /* EXDEV */) return false
        return fail('clonefile', name)
      },
      readdir(fd) {
        const d2 = lib.dup(fd)
        if (d2 < 0) fail('scandir', String(fd))
        const dir = lib[`fdopendir${x}`](d2)
        // errno first: the close below may set it again
        if (!dir) { const e = errnoError('scandir', String(fd)); fs.closeSync(d2); throw e }
        const out: { name: string; type: number }[] = []
        try {
          for (;;) {
            const e = lib[`readdir${x}`](dir)
            if (!e) break
            // struct dirent: ino u64, seekoff u64, reclen u16 @16, namlen u16 @18, type u8 @20, name @21
            const name = new CString(e, 21, read.u16(e, 18)).toString()
            if (name !== '.' && name !== '..') out.push({ name, type: read.u8(e, 20) })
          }
        } finally { lib.closedir(dir) }
        return out
      },
    }
  } catch { macLib = null }
  return macLib
}

const at = (fd: number, name: string) => `/proc/self/fd/${fd}/${name}`
const isLinkError = (e: any) => e?.code === 'ELOOP' || e?.code === 'EMLINK'

/** The open folder `root`/`segs` (each name opened in the one before it, never through a link). The caller closes it. */
function walkDir(root: string, segs: readonly string[]): number {
  const m = platform()
  if (m === 'mac') {
    try { return fs.openSync(path.join(realRoot(root), ...segs), C.O_RDONLY | C.O_DIRECTORY | O_NOFOLLOW_ANY) } catch (e: any) {
      if (isLinkError(e)) throw new Denied(LINKED)
      throw e
    }
  }
  let fd = fs.openSync(realRoot(root), C.O_RDONLY | C.O_DIRECTORY)
  for (const s of segs) {
    let next: number
    try { next = fs.openSync(at(fd, s), C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW) } catch (e: any) {
      // Linux answers ENOTDIR for a link opened with O_DIRECTORY | O_NOFOLLOW: tell a link from a file
      let link = isLinkError(e)
      if (!link && e?.code === 'ENOTDIR') { try { link = fs.lstatSync(at(fd, s)).isSymbolicLink() } catch { /* gone */ } }
      fs.closeSync(fd)
      if (link) throw new Denied(LINKED)
      throw e
    }
    fs.closeSync(fd)
    fd = next
  }
  return fd
}

/** The folder `abs` held open (O_DIRECTORY), reached without a link at any step below a team root. The caller closes
 * it. (ripgrep searches from it: files/search.ts runRg.) */
export function openDirPinned(abs: string): number {
  const t = teamPathOf(abs)
  if (!t) return fs.openSync(abs, C.O_RDONLY | C.O_DIRECTORY)
  return walkDir(t.root, t.segs)
}

/** Run `fn` with the open parent folder of team path `segs` (non-empty) and the last name. */
function inParent<T>(root: string, segs: readonly string[], fn: (dir: number, name: string) => T): T {
  const dir = walkDir(root, segs.slice(0, -1))
  try { return fn(dir, segs[segs.length - 1]!) } finally { fs.closeSync(dir) }
}

/** plain mode: every folder on the way lstat'ed (a link refused) before and after the call; a missing one is left to the
 * call itself (its own ENOENT). */
function plainChain(root: string, dirs: readonly string[]) {
  let cur = root
  for (const s of dirs) {
    cur = path.join(cur, s)
    let st: fs.Stats
    try { st = fs.lstatSync(cur) } catch { return }
    if (st.isSymbolicLink()) throw new Denied(LINKED)
  }
}
function plain<T>(root: string, dirs: readonly string[], fn: () => T): T {
  plainChain(root, dirs)
  const out = fn()
  plainChain(root, dirs)
  return out
}

// ---------------------------------------------------------------- the operations (drop-in for node:fs)

/** fs.openSync, never through a link: O_NOFOLLOW is always added (the last name), and below a team root no folder on
 * the way may be a link either. */
function openImpl(abs: string, flags: number, perm?: number): number {
  const fd = openImplRaw(abs, flags, perm)
  if (flags & C.O_CREAT) told(abs)
  return fd
}
function openImplRaw(abs: string, flags: number, perm?: number): number {
  const t = teamPathOf(abs)
  const f = flags | C.O_NOFOLLOW
  if (!t || t.segs.length === 0) return fs.openSync(abs, f, perm)
  const m = platform()
  if (m === 'linux') return inParent(t.root, t.segs, (dir, name) => fs.openSync(at(dir, name), f, perm))
  if (m === 'mac') {
    // (macOS refuses O_NOFOLLOW together with O_NOFOLLOW_ANY: EINVAL; the second covers the last name too)
    try { return fs.openSync(path.join(realRoot(t.root), ...t.segs), (f & ~C.O_NOFOLLOW) | O_NOFOLLOW_ANY, perm) } catch (e: any) {
      // the last name a link is the caller's refusal (ELOOP, as before); one on the way is ours
      if (isLinkError(e)) { let d = -1; try { d = walkDir(t.root, t.segs.slice(0, -1)) } catch (x) { if (x instanceof Denied) throw x } finally { if (d >= 0) fs.closeSync(d) } }
      throw e
    }
  }
  return plain(t.root, t.segs.slice(0, -1), () => fs.openSync(abs, f, perm))
}

/** fs.lstatSync of the last name, every folder on the way reached without a link. */
export function lstatPinned(abs: string): fs.Stats {
  const t = teamPathOf(abs)
  if (!t || t.segs.length === 0) return fs.lstatSync(abs)
  const m = platform()
  if (m === 'linux') return inParent(t.root, t.segs, (dir, name) => fs.lstatSync(at(dir, name)))
  if (m === 'mac') return inParent(t.root, t.segs, (dir, name) => mac()!.fstatat(dir, name))
  return plain(t.root, t.segs.slice(0, -1), () => fs.lstatSync(abs))
}

/** An entry of readdirTypesPinned (the part of fs.Dirent callers use). */
export interface DirEntry { name: string; isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }
const DT_DIR = 4, DT_REG = 8, DT_LNK = 10
const entry = (name: string, type: number): DirEntry => ({ name, isFile: () => type === DT_REG, isDirectory: () => type === DT_DIR, isSymbolicLink: () => type === DT_LNK })

/** At most `max` entries of a folder, read as a stream (a huge folder is not read whole; Linux and plain node:fs). */
function firstOf(dirPath: string, max: number): fs.Dirent[] {
  const out: fs.Dirent[] = []
  const d = fs.opendirSync(dirPath)
  try { for (let e = d.readSync(); e && out.length < max; e = d.readSync()) out.push(e) } finally { d.closeSync() }
  return out
}

/** fs.readdirSync(abs, { withFileTypes: true }) of the folder reached without a link. `max`: at most that many entries
 * (Linux reads only those; macOS reads the names and keeps the first). */
export function readdirTypesPinned(abs: string, max = Infinity): DirEntry[] {
  const t = teamPathOf(abs)
  const all = max === Infinity
  if (!t) return all ? fs.readdirSync(abs, { withFileTypes: true }) : firstOf(abs, max)
  const m = platform()
  if (m === 'plain') return plain(t.root, t.segs, () => all ? fs.readdirSync(abs, { withFileTypes: true }) : firstOf(abs, max))
  const dir = walkDir(t.root, t.segs)
  try {
    if (m === 'linux') return all ? fs.readdirSync(`/proc/self/fd/${dir}`, { withFileTypes: true }) : firstOf(`/proc/self/fd/${dir}`, max)
    // DT_UNKNOWN (a file system that does not say): asked of the entry itself, without following it
    return mac()!.readdir(dir).slice(0, max).map((e) => {
      if (e.type !== 0) return entry(e.name, e.type)
      let st: fs.Stats | null = null
      try { st = mac()!.fstatat(dir, e.name) } catch { /* gone */ }
      return entry(e.name, !st ? 0 : st.isSymbolicLink() ? DT_LNK : st.isDirectory() ? DT_DIR : st.isFile() ? DT_REG : 0)
    })
  } finally { fs.closeSync(dir) }
}

/** fs.readdirSync(abs) (names only) of the folder reached without a link. */
export function readdirPinned(abs: string): string[] {
  const t = teamPathOf(abs)
  if (!t) return fs.readdirSync(abs)
  return readdirTypesPinned(abs).map((e) => e.name)
}

/** fs.mkdirSync(abs, { mode }) (one folder; EEXIST as usual), made in its parent reached without a link. */
export function mkdirPinned(abs: string, perm = 0o700): void {
  mkdirPinnedRaw(abs, perm)
  told(abs)
}
function mkdirPinnedRaw(abs: string, perm: number): void {
  const t = teamPathOf(abs)
  if (!t || t.segs.length === 0) { fs.mkdirSync(abs, { mode: perm }); return }
  const m = platform()
  if (m === 'linux') return inParent(t.root, t.segs, (dir, name) => { fs.mkdirSync(at(dir, name), { mode: perm }) })
  if (m === 'mac') return inParent(t.root, t.segs, (dir, name) => mac()!.mkdirat(dir, name, perm))
  return plain(t.root, t.segs.slice(0, -1), () => { fs.mkdirSync(abs, { mode: perm }) })
}

/** fs.mkdirSync(abs, { recursive: true, mode }): each missing folder made in the one before it, none through a link. */
export function mkdirsPinned(abs: string, perm = 0o700): void {
  const t = teamPathOf(abs)
  if (!t) { fs.mkdirSync(abs, { recursive: true, mode: perm }); return }
  let cur = t.root
  for (const s of t.segs) {
    cur = path.join(cur, s)
    try { mkdirPinned(cur, perm) } catch (e: any) {
      if (e?.code !== 'EEXIST') throw e
      const st = lstatPinned(cur)
      if (st.isSymbolicLink()) throw new Denied(LINKED)
      if (!st.isDirectory()) throw Object.assign(new Error(`ENOTDIR: not a directory, mkdir '${cur}'`), { code: 'ENOTDIR' })
    }
  }
}

/** fs.renameSync(from, to): both parents reached without a link (a rename never follows its last names). */
function renameImpl(from: string, to: string): void {
  const inFromOutside = !teamPathOf(from) && !!teamPathOf(to)?.segs.length
  if (inFromOutside) refuseLinkedIn(from)
  renameImplRaw(from, to)
  if (inFromOutside) {
    let st: fs.Stats | null = null
    try { st = lstatPinned(to) } catch { /* gone */ }
    if (st?.isFile() && st.nlink > 1) { try { renameImplRaw(to, from) } catch { /* left */ } throw linkedIn() }
  }
  told(to)
}
function renameImplRaw(from: string, to: string): void {
  const a = teamPathOf(from), b = teamPathOf(to)
  if ((!a && !b) || a?.segs.length === 0 || b?.segs.length === 0) { fs.renameSync(from, to); return }
  const m = platform()
  if (m === 'plain') { if (a) plainChain(a.root, a.segs.slice(0, -1)); if (b) plainChain(b.root, b.segs.slice(0, -1)); fs.renameSync(from, to); return }
  // one side outside the team folder (a server-owned upload or trash blob): that side is the server's own path, its
  // folder resolved as before (macOS: RENAME_NOFOLLOW_ANY applies to both names, so that side is given by its real path)
  const outside = (p: string) => m === 'mac' ? path.join(fs.realpathSync(path.dirname(p)), path.basename(p)) : p
  const open = (t: { root: string; segs: string[] } | null, p: string) => t ? { fd: walkDir(t.root, t.segs.slice(0, -1)), name: t.segs[t.segs.length - 1]! } : { fd: -1, name: outside(p) }
  const x = open(a, from)
  let y: { fd: number; name: string }
  try { y = open(b, to) } catch (e) { if (x.fd >= 0) fs.closeSync(x.fd); throw e }
  try {
    if (m === 'linux') fs.renameSync(x.fd >= 0 ? at(x.fd, x.name) : x.name, y.fd >= 0 ? at(y.fd, y.name) : y.name)
    else mac()!.renameat(x.fd >= 0 ? x.fd : AT_FDCWD_MAC, x.name, y.fd >= 0 ? y.fd : AT_FDCWD_MAC, y.name)
  } finally { if (x.fd >= 0) fs.closeSync(x.fd); if (y.fd >= 0) fs.closeSync(y.fd) }
}

/** fs.unlinkSync(abs) in its parent reached without a link. */
export function unlinkPinned(abs: string): void {
  const t = teamPathOf(abs)
  if (!t || t.segs.length === 0) { fs.unlinkSync(abs); return }
  const m = platform()
  if (m === 'linux') return inParent(t.root, t.segs, (dir, name) => fs.unlinkSync(at(dir, name)))
  if (m === 'mac') return inParent(t.root, t.segs, (dir, name) => mac()!.unlinkat(dir, name, false))
  return plain(t.root, t.segs.slice(0, -1), () => fs.unlinkSync(abs))
}

/** fs.rmSync(abs, { force: true }) of one file (never a tree): unlinkPinned, a missing name is no error. */
export function unlinkIfTherePinned(abs: string): void {
  try { unlinkPinned(abs) } catch (e: any) { if (e?.code !== 'ENOENT') throw e }
}

/**
 * The entries of a folder with their lstat, the folder opened once (no link on the way) and each name stat'ed in it
 * (Linux /proc/self/fd/<folder>/<name>, macOS fstatat): one walk for a whole listing instead of one per entry.
 * `names`: only these (the others are not read); otherwise every entry of the folder. `st` null: gone meanwhile.
 */
export function statsInPinned(abs: string, names?: readonly string[]): { name: string; st: fs.Stats | null }[] {
  const one = (stat: (n: string) => fs.Stats, list: () => string[]) => (names ?? list()).map((name) => {
    let st: fs.Stats | null = null
    try { st = stat(name) } catch { /* gone */ }
    return { name, st }
  })
  const t = teamPathOf(abs)
  if (!t) return one((n) => fs.lstatSync(path.join(abs, n)), () => fs.readdirSync(abs))
  const m = platform()
  if (m === 'plain') return plain(t.root, t.segs, () => one((n) => fs.lstatSync(path.join(abs, n)), () => fs.readdirSync(abs)))
  const dir = walkDir(t.root, t.segs)
  try {
    const bad = (n: string) => n.includes('/') || n === '' || n === '.' || n === '..'
    const stat = m === 'linux'
      ? (n: string) => { if (bad(n)) throw new Error('not a name'); return fs.lstatSync(at(dir, n)) }
      : (n: string) => { if (bad(n)) throw new Error('not a name'); return mac()!.fstatat(dir, n) }
    const list = m === 'linux' ? () => fs.readdirSync(`/proc/self/fd/${dir}`) : () => mac()!.readdir(dir).map((e) => e.name)
    return one(stat, list)
  } finally { fs.closeSync(dir) }
}

/** fs.rmdirSync(abs) (an empty folder) in its parent reached without a link. */
export function rmdirPinned(abs: string): void {
  const t = teamPathOf(abs)
  if (!t || t.segs.length === 0) { fs.rmdirSync(abs); return }
  const m = platform()
  if (m === 'linux') return inParent(t.root, t.segs, (dir, name) => fs.rmdirSync(at(dir, name)))
  if (m === 'mac') return inParent(t.root, t.segs, (dir, name) => mac()!.unlinkat(dir, name, true))
  return plain(t.root, t.segs.slice(0, -1), () => fs.rmdirSync(abs))
}

/** fs.rmSync(abs, { recursive: true, force: true }): the tree removed name by name from folders held open, each folder
 * entered without a link (a link inside is removed itself, never followed). A missing path is no error. */
export function rmTreePinned(abs: string): void {
  const t = teamPathOf(abs)
  if (!t || t.segs.length === 0) { fs.rmSync(abs, { recursive: true, force: true }); return }
  const m = platform()
  if (m === 'plain') { plainChain(t.root, t.segs.slice(0, -1)); fs.rmSync(abs, { recursive: true, force: true }); return }
  let parent: number
  try { parent = walkDir(t.root, t.segs.slice(0, -1)) } catch (e: any) { if (e?.code === 'ENOENT') return; throw e }
  try { removeIn(m, parent, t.segs[t.segs.length - 1]!, abs) } finally { fs.closeSync(parent) }
}
const gone = (e: any) => e?.code === 'ENOENT'
/** a team path with its root's real path in front (macOS O_NOFOLLOW_ANY opens start from there) */
const real = (abs: string) => { const t = teamPathOf(abs); return t ? path.join(realRoot(t.root), ...t.segs) : abs }
function removeIn(m: 'linux' | 'mac', dir: number, name: string, abs: string): void {
  let st: fs.Stats
  try { st = m === 'linux' ? fs.lstatSync(at(dir, name)) : mac()!.fstatat(dir, name) } catch (e) { if (gone(e)) return; throw e }
  if (st.isDirectory()) {
    let child = -1
    try {
      child = m === 'linux' ? fs.openSync(at(dir, name), C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW) : fs.openSync(real(abs), C.O_RDONLY | C.O_DIRECTORY | O_NOFOLLOW_ANY)
    } catch (e: any) {
      if (gone(e)) return
      // turned into a link or a file meanwhile: that entry itself goes (never followed)
      if (!isLinkError(e) && e?.code !== 'ENOTDIR') throw e
    }
    if (child >= 0) {
      try {
        const names = m === 'linux' ? fs.readdirSync(`/proc/self/fd/${child}`) : mac()!.readdir(child).map((e) => e.name)
        for (const n of names) removeIn(m, child, n, path.join(abs, n))
      } finally { fs.closeSync(child) }
      try { if (m === 'linux') fs.rmdirSync(at(dir, name)); else mac()!.unlinkat(dir, name, true) } catch (e) { if (!gone(e)) throw e }
      return
    }
  }
  try { if (m === 'linux') fs.unlinkSync(at(dir, name)); else mac()!.unlinkat(dir, name, false) } catch (e) { if (!gone(e)) throw e }
}

/** A path that names the open file `fd` itself (for an API that takes a path: a copy's source). Linux: a fresh open of
 * the same file; elsewhere null (read from the descriptor instead). */
export function fdSourcePath(fd: number): string | null {
  return platform() === 'linux' ? `/proc/self/fd/${fd}` : null
}

/**
 * fs.promises.copyFile(src, dst, COPYFILE_EXCL | COPYFILE_FICLONE) where either side may be a team path: the source is
 * opened without a link at any step and copied from that descriptor (never named again), the copy is made new (wx)
 * in its folder reached without a link. A clone where the disk has them (Linux FICLONE through the descriptors, APFS
 * fclonefileat), otherwise a copy off the event loop. The source must be a regular file. On a failure the caller
 * removes `dst` (as with copyFile). `expect`: the inode and device the caller's check saw; another file is refused.
 */
async function copyImpl(src: string, dst: string, expect?: { ino: number; dev: number }): Promise<void> {
  if (!teamPathOf(src) && !teamPathOf(dst) && !expect) { await fs.promises.copyFile(src, dst, C.COPYFILE_EXCL | C.COPYFILE_FICLONE); return }
  const from = openPinned(src, C.O_RDONLY | (C.O_NONBLOCK ?? 0))
  try {
    const st = fs.fstatSync(from)
    if (!st.isFile()) throw new Denied('not a regular file')
    // `expect`: the file the caller's check saw (its lstat); another one at the name now is refused
    if (expect && (st.ino !== expect.ino || st.dev !== expect.dev)) throw new Denied('path changed while copying')
    const m = platform()
    const t = teamPathOf(dst)
    if (m === 'mac' && t && t.segs.length) { if (inParent(t.root, t.segs, (dir, name) => mac()!.clone(from, dir, name))) return }
    const to = openPinned(dst, C.O_WRONLY | C.O_CREAT | C.O_EXCL, st.mode & 0o777)
    try {
      // Linux: both descriptors named by /proc, so the system's copy (a clone on btrfs/XFS) runs on the file threads
      if (m === 'linux') { await fs.promises.copyFile(`/proc/self/fd/${from}`, `/proc/self/fd/${to}`, C.COPYFILE_FICLONE); return }
      const buf = Buffer.allocUnsafe(Math.min(4 * 1024 * 1024, Math.max(1, st.size)))
      for (let pos = 0; ;) {
        const n = await new Promise<number>((ok, no) => fs.read(from, buf, 0, buf.length, pos, (e, k) => (e ? no(e) : ok(k))))
        if (n <= 0) break
        for (let w = 0; w < n;) w += await new Promise<number>((ok, no) => fs.write(to, buf, w, n - w, pos + w, (e, k) => (e ? no(e) : ok(k))))
        pos += n
      }
    } finally { fs.closeSync(to) }
  } finally { fs.closeSync(from) }
}

/** fs.writeFileSync(abs, data, { mode, flag: 'wx' }): a new file, made in its folder reached without a link. */
export function writeNewPinned(abs: string, data: Uint8Array, perm = 0o600): void {
  const fd = openPinned(abs, C.O_WRONLY | C.O_CREAT | C.O_EXCL, perm)
  try { for (let off = 0; off < data.length;) off += fs.writeSync(fd, data, off, data.length - off) } finally { fs.closeSync(fd) }
}

/** fs.chmodSync of a file (a temp name the server made): through its descriptor, opened without a link at any step. */
function chmodImpl(abs: string, perm: number): void {
  if (!teamPathOf(abs)) { fs.chmodSync(abs, perm); return }
  const fd = openPinned(abs, C.O_RDONLY | (C.O_NONBLOCK ?? 0))
  try { fs.fchmodSync(fd, perm) } finally { fs.closeSync(fd) }
  // chmod sets an ACL's mask from the group bits: 0600 shuts the run account out
  told(abs)
}

/** fs.readFileSync(abs) of a team path: opened without a link at any step (O_NONBLOCK: a FIFO never blocks), read from
 * that descriptor. */
export function readFilePinned(abs: string): Buffer
export function readFilePinned(abs: string, enc: BufferEncoding): string
export function readFilePinned(abs: string, enc?: BufferEncoding): Buffer | string {
  if (!teamPathOf(abs)) return enc ? fs.readFileSync(abs, enc) : fs.readFileSync(abs)
  const fd = openPinned(abs, C.O_RDONLY | (C.O_NONBLOCK ?? 0))
  try {
    if (!fs.fstatSync(fd).isFile()) throw Object.assign(new Error(`EISDIR: not a file, read '${abs}'`), { code: 'EISDIR' })
    const b = fs.readFileSync(fd)
    return enc ? b.toString(enc) : b
  } finally { fs.closeSync(fd) }
}

/**
 * The calls above, by the names the callers gave (never the /proc or descriptor form). Tests replace one of them to
 * inject a failure on a team path, as they replace fs.renameSync and friends for the server's own paths (an EXDEV
 * between two mounts, an EPERM on a temp name). The server never changes them.
 */
export const pinnedSeam = { openSync: openImpl, renameSync: renameImpl, chmodSync: chmodImpl, copyFile: copyImpl }

/** fs.openSync, never through a link: O_NOFOLLOW is always added (the last name), and below a team root no folder on
 * the way may be a link either. */
export function openPinned(abs: string, flags: number, perm?: number): number { return pinnedSeam.openSync(abs, flags, perm) }
/** fs.renameSync(from, to): both parents reached without a link (a rename never follows its last names). */
export function renamePinned(from: string, to: string): void { pinnedSeam.renameSync(from, to) }
/** See copyImpl. */
export function copyPinned(src: string, dst: string, expect?: { ino: number; dev: number }): Promise<void> { return pinnedSeam.copyFile(src, dst, expect) }
/** fs.chmodSync of a file (a temp name the server made): through its descriptor, opened without a link at any step. */
export function chmodPinned(abs: string, perm: number): void { pinnedSeam.chmodSync(abs, perm) }

// ================================================================ held folders: race-free writes
//
// (docs/decisions/20261202-store-race-free-writes.md) The calls above use one path: each walks from the team root and
// acts once. A write that is several steps (a temp file, a check of the target, a rename, an undo) holds its parent
// folder open instead and does every step by name inside that one open folder (openat, mkdirat, renameat, unlinkat).
// A link anywhere on the way is refused, as above. A folder moved meanwhile (not a link: a rename by a dev environment
// run) is found by asking the open folder where it is now (openedPath), before and after the change, and the change is
// undone where it can be: a replaced file comes back (an atomic exchange), a new name goes. Every refusal here is the
// one answer "path changed while writing" (CHANGED).
//
// How, in Bun: Node's fs has no *at calls. Linux: glibc through bun:ffi dlopen (renameat2 for no-replace and exchange;
// cc cannot link there without the C development package); else /proc/self/fd/<fd>/<name> paths with plain fs calls
// (the kernel resolves the held folder: no race either). macOS: a small C shim compiled by bun:ffi's cc (TinyCC, in
// Bun itself; no system headers) that calls the variadic openat as variadic (macOS arm64 passes a variadic mode on the
// stack: a plain dlopen call gave files a random mode). Else path calls with a device/inode check of the folder
// before and after each one (narrows the window, does not close it): logged once and shown in the admin health check
// (teamWritesMode).
//
// Tests: the pinnedSeam replacements above (tests/lib/fs-faults.ts) apply here too, with the caller's path (the held
// folder's path and the name): a replaced rename, open (of a file) or chmod is called instead of the held-folder call.

export const CHANGED = 'path changed while writing'

const LINUX = process.platform === 'linux'
const MAC = process.platform === 'darwin'
const O_CLOEXEC = LINUX ? 0x80000 : MAC ? 0x1000000 : 0
const O_PATH = LINUX ? 0x200000 : 0
/** macOS: open a link itself (fstat then tells it is one) */
const O_SYMLINK = MAC ? 0x200000 : 0
const AT_FDCWD = LINUX ? -100 : -2
const AT_REMOVEDIR = LINUX ? 0x200 : 0x80
const DIR_FLAGS = C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW | O_CLOEXEC
const NEW_FILE = C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW | O_CLOEXEC

const ERRNO_NAME = new Map<number, string>(Object.entries(os.constants.errno).map(([k, v]) => [v as number, k]))

/** A failed system call, shaped like Node's fs errors (`code`). */
export class SysError extends Error {
  constructor(readonly code: string, readonly errno: number, syscall: string) { super(`${code}: ${syscall}`) }
}

/** The no-follow and not-a-folder answers of a walk: the path changed after it was checked. */
const isChange = (e: any) => e?.code === 'ELOOP' || e?.code === 'ENOTDIR' || e?.code === 'EMLINK' || e?.code === 'ENOENT'
/** Denied "path changed while writing"; `gone` when a name on the way was simply not there (ENOENT). */
const changed = (e: any) => Object.assign(new Denied(CHANGED), { gone: e?.code === 'ENOENT' })

/** A folder of the team folder, held open: names are looked up in it, never through a path again. */
export class Dir {
  closed = false
  constructor(readonly fd: number, readonly abs: string, readonly root: string, readonly segs: string[]) {}
  close() { if (!this.closed) { this.closed = true; try { fs.closeSync(this.fd) } catch { /* closed */ } } }
  /** Still where it was authorized (a folder moved meanwhile has another path; the open folder follows it). */
  here(): boolean {
    const p = openedPath(this.fd)
    // a system that cannot tell (neither Linux nor macOS): only the path backend runs there, and its guard checks the
    // chain and the folder's device/inode instead
    if (p === null ? backend().kind !== 'path' : p !== this.abs) return false
    if (backend().kind === 'path') { try { pathGuard(this) } catch { return false } }
    return true
  }
  check() { if (!this.here()) throw new Denied(CHANGED) }
}

/** Where an open file or folder really is, asked of the open descriptor: Linux /proc/self/fd; macOS /dev/fd (Bun
 * resolves it with F_GETPATH, with the real case of each name). null when the system does not tell. */
export function openedPath(fd: number): string | null {
  try {
    const p = LINUX ? fs.readlinkSync(`/proc/self/fd/${fd}`) : fs.realpathSync(`/dev/fd/${fd}`)
    return p.startsWith('/') && !p.startsWith('/dev/fd/') && !p.startsWith('/proc/') ? p : null
  } catch { return null }
}

// ---------------------------------------------------------------- backends

type How = 'replace' | 'noreplace' | 'exchange'
interface Backend {
  kind: 'ffi' | 'maclib' | 'procfd' | 'path'
  /** `d` null: `name` is an absolute path of the server's own (an upload, a file in .system) */
  openat(d: Dir | null, name: string, flags: number, mode: number): number
  mkdirat(d: Dir, name: string, mode: number): void
  /** false: this file system cannot do `how` (noreplace, exchange); nothing happened */
  renameat(sd: Dir | null, sname: string, dd: Dir | null, dname: string, how: How): boolean
  unlinkat(d: Dir, name: string, folder: boolean): void
  /** the entry itself (a link is a link), or null when there is none */
  lstatAt(d: Dir, name: string): fs.Stats | null
  /** the names in a held folder */
  list(d: Dir): string[]
}

/** macOS only (linuxRaw for Linux): no system headers, so it builds where Xcode's tools are not installed. */
const SHIM = `
extern int openat(int, const char *, int, ...);
extern int mkdirat(int, const char *, unsigned short);
extern int renameat(int, const char *, int, const char *);
extern int renameatx_np(int, const char *, int, const char *, unsigned int);
extern int unlinkat(int, const char *, int);
extern int linkat(int, const char *, int, const char *, int);
extern int *__error(void);
#define AX_RET(r) return (r) < 0 ? -(*__error()) : (r)
int ax_openat(int d, const char *p, int f, int m) { int r = openat(d, p, f, m); AX_RET(r); }
int ax_mkdirat(int d, const char *p, int m) { int r = mkdirat(d, p, (unsigned short)m); AX_RET(r); }
int ax_unlinkat(int d, const char *p, int f) { int r = unlinkat(d, p, f); AX_RET(r); }
int ax_linkat(int sd, const char *sp, int dd, const char *dp) { int r = linkat(sd, sp, dd, dp, 0); AX_RET(r); }
/* how: 0 replace, 1 no replace (RENAME_EXCL), 2 exchange (RENAME_SWAP) */
int ax_renameat(int sd, const char *sp, int dd, const char *dp, int how) {
  int r = how == 0 ? renameat(sd, sp, dd, dp) : renameatx_np(sd, sp, dd, dp, how == 1 ? 0x4 : 0x2);
  AX_RET(r);
}
`

const cstr = (s: string) => Buffer.from(s + '\0', 'utf8')
const failRaw = (r: number, call: string) => { const errno = -r; throw new SysError(ERRNO_NAME.get(errno) ?? `E${errno}`, errno, call) }
const fdOf = (d: Dir | null) => (d ? d.fd : AT_FDCWD)
/** "not supported here" answers of renameat2 / renameatx_np */
const unsupported = (code: string) => code === 'EINVAL' || code === 'ENOSYS' || code === 'ENOTSUP' || code === 'EOPNOTSUPP'

/** The raw calls, each returning its result or -errno. */
interface Raw {
  openat(d: number, p: Buffer, f: number, m: number): number
  mkdirat(d: number, p: Buffer, m: number): number
  unlinkat(d: number, p: Buffer, f: number): number
  linkat(sd: number, sp: Buffer, dd: number, dp: Buffer): number
  /** how: 0 replace, 1 no replace, 2 exchange */
  renameat(sd: number, sp: Buffer, dd: number, dp: Buffer, how: number): number
}

/** macOS: the C shim (cc links it against libSystem; the variadic openat is called as variadic). */
function macRaw(): Raw {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { cc } = require('bun:ffi') as typeof import('bun:ffi')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-held-'))
  try {
    const src = path.join(dir, 'held.c')
    fs.writeFileSync(src, SHIM, { mode: 0o600, flag: 'wx' })
    const S = cc({
      source: src,
      symbols: {
        ax_openat: { args: ['i32', 'ptr', 'i32', 'i32'], returns: 'i32' },
        ax_mkdirat: { args: ['i32', 'ptr', 'i32'], returns: 'i32' },
        ax_unlinkat: { args: ['i32', 'ptr', 'i32'], returns: 'i32' },
        ax_linkat: { args: ['i32', 'ptr', 'i32', 'ptr'], returns: 'i32' },
        ax_renameat: { args: ['i32', 'ptr', 'i32', 'ptr', 'i32'], returns: 'i32' },
      },
    }).symbols as any
    return { openat: S.ax_openat, mkdirat: S.ax_mkdirat, unlinkat: S.ax_unlinkat, linkat: S.ax_linkat, renameat: S.ax_renameat }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

/** Linux: glibc through dlopen. cc cannot be used here: TinyCC links against libc.so, which only the C development
 * package installs (Bun 1.3.12 in the oven/bun image: "library 'c' not found"). The calls are not variadic on the
 * Linux ABIs (x86_64, arm64 pass a variadic int like a named one), and errno is read right after a failed call from
 * __errno_location() of the calling thread with bun:ffi read.i32 (nothing allocates in between). renameat2 (glibc
 * 2.28+) when it is there, else no exchange / no-replace (linkat stands in for files). */
function linuxRaw(): Raw {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { dlopen, read } = require('bun:ffi') as typeof import('bun:ffi')
  const base = {
    openat: { args: ['i32', 'ptr', 'i32', 'u32'], returns: 'i32' },
    mkdirat: { args: ['i32', 'ptr', 'u32'], returns: 'i32' },
    unlinkat: { args: ['i32', 'ptr', 'i32'], returns: 'i32' },
    linkat: { args: ['i32', 'ptr', 'i32', 'ptr', 'i32'], returns: 'i32' },
    renameat: { args: ['i32', 'ptr', 'i32', 'ptr'], returns: 'i32' },
    __errno_location: { args: [], returns: 'ptr' },
  } as const
  const L = dlopen('libc.so.6', base).symbols as any
  let R2: any = null
  try { R2 = (dlopen('libc.so.6', { renameat2: { args: ['i32', 'ptr', 'i32', 'ptr', 'u32'], returns: 'i32' } }).symbols as any).renameat2 } catch { /* an older glibc */ }
  const ret = (r: number) => (r < 0 ? -read.i32(L.__errno_location(), 0) : r)
  return {
    openat: (d, p, f, m) => ret(L.openat(d, p, f, m)),
    mkdirat: (d, p, m) => ret(L.mkdirat(d, p, m)),
    unlinkat: (d, p, f) => ret(L.unlinkat(d, p, f)),
    linkat: (sd, sp, dd, dp) => ret(L.linkat(sd, sp, dd, dp, 0)),
    renameat: (sd, sp, dd, dp, how) => (how === 0 ? ret(L.renameat(sd, sp, dd, dp)) : R2 ? ret(R2(sd, sp, dd, dp, how === 1 ? 1 : 2)) : -os.constants.errno.ENOSYS),
  }
}

function ffiBackend(): Backend {
  if (!MAC && !LINUX) throw new Error('no held-folder calls on this system')
  return rawBackend(MAC ? macRaw() : linuxRaw())
}

function rawBackend(S: Raw): Backend {
  const openat = (d: Dir | null, name: string, flags: number, mode: number) => {
    const r = S.openat(fdOf(d), cstr(name), flags, mode)
    if (r < 0) failRaw(r, 'openat')
    return r
  }
  return {
    kind: 'ffi',
    openat,
    mkdirat(d, name, mode) { const r = S.mkdirat(d.fd, cstr(name), mode); if (r < 0) failRaw(r, 'mkdirat') },
    renameat(sd, sname, dd, dname, how) {
      const r = S.renameat(fdOf(sd), cstr(sname), fdOf(dd), cstr(dname), how === 'replace' ? 0 : how === 'noreplace' ? 1 : 2)
      if (r >= 0) return true
      const code = ERRNO_NAME.get(-r) ?? ''
      if (how === 'noreplace' && unsupported(code)) {
        // a file system without RENAME_NOREPLACE: a hard link refuses an existing name just as well (files only)
        const l = S.linkat(fdOf(sd), cstr(sname), fdOf(dd), cstr(dname))
        if (l < 0) { const lc = ERRNO_NAME.get(-l) ?? ''; if (lc === 'EPERM' || unsupported(lc)) return false; failRaw(l, 'linkat') }
        const u = S.unlinkat(fdOf(sd), cstr(sname), 0)
        if (u < 0) failRaw(u, 'unlinkat')
        return true
      }
      if (how !== 'replace' && unsupported(code)) return false
      failRaw(r, 'renameat')
      return false
    },
    unlinkat(d, name, folder) { const r = S.unlinkat(d.fd, cstr(name), folder ? AT_REMOVEDIR : 0); if (r < 0) failRaw(r, 'unlinkat') },
    lstatAt(d, name) {
      if (MAC && mac()) return macLstatAt(d, name)
      let fd: number
      try { fd = openat(d, name, LINUX ? O_PATH | C.O_NOFOLLOW | O_CLOEXEC : C.O_RDONLY | O_SYMLINK | C.O_NONBLOCK | O_CLOEXEC, 0) } catch (e: any) {
        if (e.code === 'ENOENT') return null
        throw e
      }
      try { return fs.fstatSync(fd) } finally { fs.closeSync(fd) }
    },
    list: listNames,
  }
}

/** The entry `name` in a held folder (a link is a link), or null: fstatat(AT_SYMLINK_NOFOLLOW) on the folder. */
function macLstatAt(d: Dir, name: string): fs.Stats | null {
  try { return mac()!.fstatat(d.fd, name) } catch (e: any) { if (e.code === 'ENOENT') return null; throw e }
}

/** macOS when the shim cannot be built (cc refused, e.g. a signed app without unsigned executable memory): mkdirat,
 * renameatx_np, unlinkat and linkat through dlopen on the held folder (none is variadic), and opens by the held
 * folder's path with O_NOFOLLOW_ANY (the variadic openat cannot be called through dlopen on Apple arm64: its mode
 * would be random). No link anywhere on that path is followed; a folder moved meanwhile (a rename, not a link) is
 * caught by asking the new descriptor where it is, and by the held folder's checks before and after each change. */
function macLibBackend(): Backend {
  if (!MAC || !mac()) throw new Error('no libSystem calls')
  const I = FFIType.i32, P = FFIType.ptr
  const L = dlopen('libSystem.B.dylib', {
    mkdirat: { args: [I, P, FFIType.u16], returns: I },
    renameatx_np: { args: [I, P, I, P, FFIType.u32], returns: I },
    unlinkat: { args: [I, P, I], returns: I },
    linkat: { args: [I, P, I, P, I], returns: I },
    __error: { args: [], returns: P },
  }).symbols as any
  const ret = (r: number) => (r < 0 ? -read.i32(L.__error(), 0) : r)
  const S: Raw = {
    openat: () => { throw new Error('not used') },
    mkdirat: (dd, p, m) => ret(L.mkdirat(dd, p, m)),
    unlinkat: (dd, p, f) => ret(L.unlinkat(dd, p, f)),
    linkat: (sd, sp, dd, dp) => ret(L.linkat(sd, sp, dd, dp, 0)),
    renameat: (sd, sp, dd, dp, how) => ret(L.renameatx_np(sd, sp, dd, dp, how === 0 ? 0 : how === 1 ? 0x4 : 0x2)),
  }
  const b = rawBackend(S)
  return {
    ...b,
    kind: 'maclib',
    openat(d, name, flags, mode) {
      if (!d) return fs.openSync(name, flags & ~O_CLOEXEC, mode)
      checkName(name)
      d.check()
      const fd = fs.openSync(path.join(d.abs, name), (flags & ~O_CLOEXEC & ~C.O_NOFOLLOW) | O_NOFOLLOW_ANY, mode)
      // the file opened must be the entry `name` of the held folder itself (same device and inode, asked of the held
      // descriptor), not of another real folder put at the same path meanwhile; a failed look is refused
      let same = false
      try {
        const got = fs.fstatSync(fd), there = mac()!.fstatat(d.fd, name)
        same = got.ino === there.ino && got.dev === there.dev
      } catch { same = false }
      if (!same) { fs.closeSync(fd); throw new Denied(CHANGED) }
      return fd
    },
    lstatAt: macLstatAt,
  }
}

const proc = (d: Dir | null, name: string) => (d ? `/proc/self/fd/${d.fd}/${name}` : name)

function procBackend(): Backend {
  return {
    kind: 'procfd',
    openat: (d, name, flags, mode) => fs.openSync(proc(d, name), flags & ~O_CLOEXEC, mode),
    mkdirat: (d, name, mode) => fs.mkdirSync(proc(d, name), { mode }),
    renameat(sd, sname, dd, dname, how) {
      if (how === 'exchange') return false
      if (how === 'noreplace') {
        try { fs.linkSync(proc(sd, sname), proc(dd, dname)) } catch (e: any) { if (e.code === 'EPERM' || unsupported(e.code)) return false; throw e }
        fs.unlinkSync(proc(sd, sname))
        return true
      }
      fs.renameSync(proc(sd, sname), proc(dd, dname))
      return true
    },
    unlinkat: (d, name, folder) => (folder ? fs.rmdirSync(proc(d, name)) : fs.unlinkSync(proc(d, name))),
    lstatAt(d, name) { try { return fs.lstatSync(proc(d, name)) } catch (e: any) { if (e.code === 'ENOENT') return null; throw e } },
    list: listNames,
  }
}

/** macOS without the shim: path calls, the held folder checked to still be at its path (no link on the way, same
 * device and inode) right before each. A window stays between the check and the call. */
function pathGuard(d: Dir) {
  verifyChain(d.root, d.segs)
  const a = fs.lstatSync(d.abs), b = fs.fstatSync(d.fd)
  if (a.isSymbolicLink() || !a.isDirectory() || a.ino !== b.ino || a.dev !== b.dev) throw new Denied(CHANGED)
}
const guarded = (d: Dir | null, name: string) => { if (d) pathGuard(d); return d ? path.join(d.abs, name) : name }

function pathBackend(): Backend {
  return {
    kind: 'path',
    openat: (d, name, flags, mode) => fs.openSync(guarded(d, name), flags & ~O_CLOEXEC, mode),
    mkdirat: (d, name, mode) => fs.mkdirSync(guarded(d, name), { mode }),
    renameat(sd, sname, dd, dname, how) {
      if (how === 'exchange') return false
      const from = guarded(sd, sname), to = guarded(dd, dname)
      if (how === 'noreplace') {
        try { fs.lstatSync(to); throw new SysError('EEXIST', os.constants.errno.EEXIST, 'rename') } catch (e: any) { if (e.code !== 'ENOENT') throw e }
      }
      fs.renameSync(from, to)
      return true
    },
    unlinkat: (d, name, folder) => (folder ? fs.rmdirSync(guarded(d, name)) : fs.unlinkSync(guarded(d, name))),
    lstatAt(d, name) { try { return fs.lstatSync(guarded(d, name)) } catch (e: any) { if (e.code === 'ENOENT') return null; throw e } },
    list(d) { pathGuard(d); return fs.readdirSync(d.abs) },
  }
}

/** The names in a held folder. Linux asks the descriptor (/proc/self/fd). macOS lists the folder's path as the open
 * folder tells it: a listing only names entries, and every change is made by name in the held folder, so a listing of
 * the wrong folder only names entries that are not there (ENOENT, skipped) or leaves some (the folder is not empty). */
function listNames(d: Dir): string[] {
  if (LINUX) return fs.readdirSync(`/proc/self/fd/${d.fd}`)
  const p = openedPath(d.fd)
  if (p !== d.abs) throw new Denied(CHANGED)
  return fs.readdirSync(p)
}

let chosen: Backend | null = null
let forced: Backend['kind'] | null = null
let fallbackReason: string | null = null

/** Run each primitive once in a private temp folder: create, replace (exchange), move, link refusal, tree removal. */
function selfTest(b: Backend) {
  const prev = chosen
  chosen = b
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-held-test-')))
  try {
    const d = openDir(root, ['a', 'b'], { create: true })
    try {
      writeIn(d, 'f', Buffer.from('1'))
      writeIn(d, 'f', Buffer.from('2'))
      if (fs.readFileSync(path.join(root, 'a', 'b', 'f'), 'utf8') !== '2') throw new Error('write did not land')
      mkdirIn(d, 'c')
      moveIn(d, 'f', d, 'g', { noReplace: true })
      fs.symlinkSync(root, path.join(root, 'a', 'b', 'l'))
      let refused = false
      try { openDir(root, ['a', 'b', 'l']).close() } catch (e) { refused = e instanceof Denied }
      if (!refused) throw new Error('a link was followed')
    } finally { d.close() }
    removeTreeAt(root, ['a'])
    if (fs.existsSync(path.join(root, 'a'))) throw new Error('tree not removed')
  } finally {
    chosen = prev
    fs.rmSync(root, { recursive: true, force: true })
  }
}

function backend(): Backend {
  if (chosen) return chosen
  const tries: (() => Backend)[] = []
  if (!forced || forced === 'ffi') tries.push(ffiBackend)
  if ((!forced || forced === 'maclib') && MAC) tries.push(macLibBackend)
  if ((!forced || forced === 'procfd') && LINUX && fs.existsSync('/proc/self/fd')) tries.push(procBackend)
  if (!forced || forced === 'path') tries.push(pathBackend)
  const why: string[] = []
  for (const make of tries) {
    try {
      const b = make()
      selfTest(b)
      chosen = b
      if (b.kind !== 'ffi' && !forced) {
        fallbackReason = why.join('; ')
        // eslint-disable-next-line no-console
        console.warn(`[files] team-file writes use the ${b.kind} fallback (${fallbackReason})`)
      }
      return b
    } catch (e) { why.push(String((e as Error)?.message ?? e).slice(0, 200)) }
  }
  throw new Error(`no way to write team files safely: ${why.join('; ')}`)
}

/** The backend, through the test replacements of pinnedSeam when a test set one (never in the server). */
function be(): Backend {
  const b0 = backend()
  // a name made or moved in through a held folder: told after it is there (onTeamChange)
  const b: Backend = !teamChanges.size ? b0 : {
    ...b0,
    openat: (d, name, flags, mode) => { const fd = b0.openat(d, name, flags, mode); if (d && (flags & C.O_CREAT)) told(path.join(d.abs, name)); return fd },
    mkdirat: (d, name, mode) => { b0.mkdirat(d, name, mode); told(path.join(d.abs, name)) },
    renameat: (sd, sname, dd, dname, how) => { const ok = b0.renameat(sd, sname, dd, dname, how); if (ok && dd) told(path.join(dd.abs, dname)); return ok },
  }
  const renamed = pinnedSeam.renameSync !== renameImpl, opened = pinnedSeam.openSync !== openImpl
  if (!renamed && !opened) return b
  const named = (d: Dir | null, name: string) => (d ? path.join(d.abs, name) : name)
  return {
    ...b,
    openat: opened ? (d, name, flags, mode) => ((flags & C.O_DIRECTORY) ? b.openat(d, name, flags, mode) : pinnedSeam.openSync(named(d, name), flags & ~O_CLOEXEC, mode)) : b.openat,
    renameat: renamed ? (sd, sname, dd, dname, how) => {
      if (how === 'exchange') return false
      if (how === 'noreplace' && dd && b.lstatAt(dd, dname)) throw new SysError('EEXIST', os.constants.errno.EEXIST, 'rename')
      pinnedSeam.renameSync(named(sd, sname), named(dd, dname))
      return true
    } : b.renameat,
  }
}

/** How team-file writes reach the disk: 'ffi' (the held-folder calls), or a fallback and why (the admin health check). */
export function teamWritesMode(): { kind: Backend['kind']; reason: string | null } {
  return { kind: backend().kind, reason: fallbackReason }
}

/** Tests: use one backend (ffi, procfd, path), or null for the normal choice again. */
export function __useBackendForTests(kind: Backend['kind'] | null) { forced = kind; chosen = null; fallbackReason = null }

type RaceHook = (op: string, dir: string, name: string) => void
let raceHook: RaceHook | null = null
/** Tests: called right before each change is made in a held folder (after a temp file is written, before the rename);
 * a throw stands for that change failing. */
export function __setRaceHook(fn: RaceHook | null) { raceHook = fn }
const hook = (op: string, d: Dir, name: string) => raceHook?.(op, d.abs, name)

// ---------------------------------------------------------------- walking

function checkName(name: string) {
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) throw new Denied(CHANGED)
}

/**
 * Open team folder `segs` under `root` (the team folder's real path), one name at a time, never through a link.
 * `create`: missing folders are made (mode 0700, as before), `made` told each one. Every way the walk fails because the
 * path is not what was checked (a link, a file, gone) is Denied "path changed while writing". The caller closes it.
 */
export function openDir(root: string, segs: string[], o: { create?: boolean; mode?: number; made?: (segs: string[]) => void } = {}): Dir {
  const b = be()
  let d = new Dir(fs.openSync(root, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW), root, root, [])
  try {
    for (let i = 0; i < segs.length; i++) {
      const name = segs[i]!
      checkName(name)
      hook('walk', d, name)
      if (o.create) {
        try { b.mkdirat(d, name, o.mode ?? 0o700); o.made?.(segs.slice(0, i + 1)) } catch (e: any) { if (e?.code !== 'EEXIST') throw isChange(e) ? changed(e) : e }
      }
      let next: number
      try { next = b.openat(d, name, DIR_FLAGS, 0) } catch (e: any) { throw isChange(e) ? changed(e) : e }
      const child = new Dir(next, path.join(d.abs, name), root, segs.slice(0, i + 1))
      d.close()
      d = child
    }
    d.check()
    return d
  } catch (e) { d.close(); throw e }
}

/** openDir, `fn`, close. */
export function withDir<T>(root: string, segs: string[], fn: (d: Dir) => T, o: { create?: boolean; made?: (segs: string[]) => void } = {}): T {
  const d = openDir(root, segs, o)
  try { return fn(d) } finally { d.close() }
}

/** Team path segments of `abs`, a path in the team folder `root` (a caller that has the path only). */
export function segsUnder(root: string, abs: string): string[] {
  const rel = path.relative(root, abs)
  if (!rel) return []
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Denied(CHANGED)
  return rel.split(path.sep)
}

export const tempName = () => PRODUCT.tmpPrefix + crypto.randomBytes(8).toString('hex')

// ---------------------------------------------------------------- changes in a held folder

/** The entry `name` in `d` itself (a link is a link), or null. */
export function lstatIn(d: Dir, name: string): fs.Stats | null {
  checkName(name)
  return be().lstatAt(d, name)
}

/** A new file `name` in `d` (O_EXCL, never through a link), open for writing. The caller closes it. */
export function createIn(d: Dir, name: string, mode = 0o600): number {
  checkName(name)
  return be().openat(d, name, NEW_FILE, mode)
}

/** Open the regular, singly linked file `name` in `d` to read it (never through a link). */
export function openFileIn(d: Dir, name: string): { fd: number; st: fs.Stats } {
  checkName(name)
  hook('open', d, name)
  d.check()
  let fd: number
  try { fd = be().openat(d, name, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK | O_CLOEXEC, 0) } catch (e: any) {
    if (isChange(e)) throw new Denied('path changed while copying')
    throw e
  }
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.nlink > 1) throw new Denied('path changed while copying')
    return { fd, st }
  } catch (e) { fs.closeSync(fd); throw e }
}

/** A folder `name` inside `d`, held (never through a link). */
export function openChild(d: Dir, name: string): Dir {
  checkName(name)
  let fd: number
  try { fd = be().openat(d, name, DIR_FLAGS, 0) } catch (e: any) { throw isChange(e) ? changed(e) : e }
  return new Dir(fd, path.join(d.abs, name), d.root, [...d.segs, name])
}

/** The names in held folder `d`. */
export function listIn(d: Dir): string[] { return be().list(d) }

function unlinkQuiet(d: Dir, name: string) { try { be().unlinkat(d, name, false) } catch { /* a temp name */ } }

/** Remove `name` from `d` when it is still the file `st` (the same inode): never someone else's file under that name. */
function removeIfSame(d: Dir, name: string, st: fs.Stats) {
  try { const now = be().lstatAt(d, name); if (now && now.ino === st.ino && now.dev === st.dev) be().unlinkat(d, name, false) } catch { /* left */ }
}

/**
 * Put the temp file `tmp` (in `d`, `tmpSt` its stat) at `name` in `d`: a regular singly linked file there is replaced,
 * anything else refused. The folder must be where it was authorized right before; after the rename it is asked again,
 * and a folder moved meanwhile gets its old file back (exchange) or loses the new one: Denied "path changed while
 * writing". `noReplace`: an existing name is EEXIST. The temp file is gone afterwards, whatever happened (except an
 * old file that could not be swapped back: it stays at the temp name rather than be deleted).
 */
/** Files a live run of the dev environment has bound by their own path (a shared chat's run: srt binds each entry of a
 * folder given entry by entry, devenv/srt/mounts.ts hideDeniedNames). A bind holds the inode it was made on, so a file
 * replaced by a rename stays the old one in that run: a dev server served hello-v1 after the AI saved hello-v2 (QA
 * 2026-12-07). Such a file is written in place instead (placeIn), only at the very path the run bound AND with the very
 * inode: an inode moved elsewhere (a member moves the file into her own folder, or to the trash and back to another
 * place) is replaced by a rename there, so nothing saved at its new place reaches the run (security review of #1191).
 * Set by devenv/srt/runner.ts; null: none. */
let boundInPlace: ((abs: string, dev: number, ino: number) => boolean) | null = null
export function setBoundFiles(fn: ((abs: string, dev: number, ino: number) => boolean) | null): void { boundInPlace = fn }
/** Tests: a failure after the file was cut to nothing (ENOSPC, EIO): the save must still end whole */
let inPlaceFault: (() => void) | null = null
export function __setInPlaceFault(fn: (() => void) | null): void { inPlaceFault = fn }

/** Write the bytes of `tmp` over the file `name` in `d`, in its own inode (it is `cur`, checked again through the opened
 * file), then remove `tmp`. True when done. False when it could not (the inode changed, a write failed): `tmp` is still
 * there, whole, and the caller replaces by a rename as for any file, so the new bytes are never lost (a failure after
 * the truncate leaves the target short, which the rename then replaces). A reader may see a short file while this runs
 * (as with an editor's save); the version before it was kept by the caller (saveVersion) as for a replace. */
function writeOver(b: Backend, d: Dir, tmp: string, name: string, cur: fs.Stats): boolean {
  let to = -1, from = -1
  try {
    to = b.openat(d, name, C.O_WRONLY | C.O_NOFOLLOW | C.O_NONBLOCK | O_CLOEXEC, 0)
    const st = fs.fstatSync(to)
    if (!st.isFile() || st.nlink > 1 || st.ino !== cur.ino || st.dev !== cur.dev || !d.here()) return false
    from = b.openat(d, tmp, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK | O_CLOEXEC, 0)
    const size = fs.fstatSync(from).size
    fs.ftruncateSync(to, 0)
    inPlaceFault?.()
    const buf = Buffer.allocUnsafe(Math.min(4 * 1024 * 1024, Math.max(1, size)))
    for (let pos = 0; pos < size;) {
      const n = fs.readSync(from, buf, 0, Math.min(buf.length, size - pos), pos)
      if (n <= 0) return false
      for (let w = 0; w < n;) w += fs.writeSync(to, buf, w, n - w, pos + w)
      pos += n
    }
    fs.fsyncSync(to)
  } catch { return false } finally {
    if (from >= 0) try { fs.closeSync(from) } catch { /* closed */ }
    if (to >= 0) try { fs.closeSync(to) } catch { /* closed */ }
  }
  unlinkQuiet(d, tmp)
  return true
}

export function placeIn(d: Dir, tmp: string, tmpSt: fs.Stats, name: string, o: { noReplace?: boolean; keepTemp?: boolean } = {}): void {
  checkName(name); checkName(tmp)
  const b = be()
  let tmpHoldsOld = false
  try {
    hook('place', d, name)
    d.check()
    const cur = b.lstatAt(d, name)
    if (cur && (!cur.isFile() || cur.nlink > 1)) throw new Denied('target is not a regular file')
    if (cur && o.noReplace) throw new SysError('EEXIST', os.constants.errno.EEXIST, 'rename')
    // a file a live run has bound by its own path (this path, this inode): written in its own inode, or that run keeps
    // the old content; when that cannot be done the rename below replaces it as for any file
    if (cur && boundInPlace?.(path.join(d.abs, name), cur.dev, cur.ino) && writeOver(b, d, tmp, name, cur)) return
    if (cur && b.renameat(d, tmp, d, name, 'exchange')) {
      tmpHoldsOld = true
      const was = b.lstatAt(d, tmp)
      if (!d.here() || !was || was.ino !== cur.ino || was.dev !== cur.dev) {
        // the folder moved after the check, or the name was swapped for something else between the check and the
        // exchange: what was there goes back, the new file goes
        if (b.renameat(d, tmp, d, name, 'exchange')) tmpHoldsOld = false
        throw new Denied(CHANGED)
      }
      unlinkQuiet(d, tmp)
      tmpHoldsOld = false
      return
    }
    if (cur) b.renameat(d, tmp, d, name, 'replace')
    else if (!b.renameat(d, tmp, d, name, 'noreplace')) {
      // a file system that cannot refuse an existing name atomically: a create-only write is refused rather than risk
      // replacing a name made meanwhile; an ordinary write replaces as rename(2) does
      if (o.noReplace) throw new SysError('ENOTSUP', os.constants.errno.ENOTSUP ?? 45, 'rename (this disk cannot refuse an existing name safely)')
      b.renameat(d, tmp, d, name, 'replace')
    }
    if (!d.here()) {
      // landed in a folder that moved meanwhile: taken back (to the temp name when the caller keeps it)
      if (o.keepTemp) { try { b.renameat(d, name, d, tmp, 'noreplace') } catch { /* left where it went */ } }
      else removeIfSame(d, name, tmpSt)
      throw new Denied(CHANGED)
    }
  } catch (e) {
    if (!tmpHoldsOld && !o.keepTemp) removeIfSame(d, tmp, tmpSt)
    throw e
  }
}

/** chmod the entry `name` in `d` through a descriptor (never through a link). */
export function chmodIn(d: Dir, name: string, mode: number): void {
  checkName(name)
  hook('chmod', d, name)
  if (pinnedSeam.chmodSync !== chmodImpl) { pinnedSeam.chmodSync(path.join(d.abs, name), mode); return }
  const fd = be().openat(d, name, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK | O_CLOEXEC, 0)
  try { fs.fchmodSync(fd, mode) } finally { fs.closeSync(fd) }
  told(path.join(d.abs, name))
}

/** Whether `abs` is inside the team folder `root` (then it is reached through held folders, never by its path). */
export function isUnder(root: string, abs: string): boolean {
  const rel = path.relative(root, abs)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * Write `data` as `name` in held folder `d`: a temp file (O_EXCL|O_NOFOLLOW, `mode`), flushed, then placeIn. Replaces
 * a regular file there unless `noReplace`.
 */
export function writeIn(d: Dir, name: string, data: Uint8Array, o: { mode?: number; noReplace?: boolean } = {}): void {
  const tmp = tempName()
  const fd = createIn(d, tmp, o.mode ?? 0o600)
  let st: fs.Stats
  try {
    try {
      let off = 0
      while (off < data.length) off += fs.writeSync(fd, data, off, data.length - off)
      fs.fsyncSync(fd)
      st = fs.fstatSync(fd)
    } catch (e) { unlinkQuiet(d, tmp); throw e }
  } finally { fs.closeSync(fd) }
  placeIn(d, tmp, st, name, o)
}

/** A new folder `name` in `d` (EEXIST when there is one). */
export function mkdirIn(d: Dir, name: string, mode = 0o700): void {
  checkName(name)
  hook('mkdir', d, name)
  d.check()
  try { be().mkdirat(d, name, mode) } catch (e: any) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') throw new Denied(CHANGED); throw e }
  if (!d.here()) { try { be().unlinkat(d, name, true) } catch { /* not empty already: left */ } throw new Denied(CHANGED) }
}

/**
 * Rename `sname` in `sd` to `dname` in `dd` (files and folders). `noReplace`: an existing target is EEXIST (a file
 * system that cannot say so atomically: checked right before). Both folders must be where they were authorized; a
 * target folder that moved meanwhile gets the entry back where it came from.
 */
export function moveIn(sd: Dir, sname: string, dd: Dir, dname: string, o: { noReplace?: boolean } = {}): void {
  checkName(sname); checkName(dname)
  const b = be()
  hook('move', sd, sname)
  hook('move', dd, dname)
  sd.check(); dd.check()
  if (o.noReplace) {
    if (!b.renameat(sd, sname, dd, dname, 'noreplace')) {
      // a file system without a no-replace rename (exFAT, some network shares): look, then rename. The gap only lets a
      // name made in that instant inside this same held folder be replaced; nothing leaves the checked folder
      if (b.lstatAt(dd, dname)) throw new SysError('EEXIST', os.constants.errno.EEXIST, 'rename')
      b.renameat(sd, sname, dd, dname, 'replace')
    }
  } else b.renameat(sd, sname, dd, dname, 'replace')
  if (!dd.here() || !sd.here()) {
    try { if (!b.renameat(dd, dname, sd, sname, 'noreplace')) b.renameat(dd, dname, sd, sname, 'replace') } catch { /* left where it went */ }
    throw new Denied(CHANGED)
  }
}

/** Rename the server's own file `src` (an absolute path outside the team folder or in .system) to `name` in `d`
 * (never replacing). EXDEV when it is on another volume. */
export function renameInto(src: string, d: Dir, name: string): void {
  checkName(name)
  const b = be()
  refuseLinkedIn(src)
  hook('move', d, name)
  d.check()
  if (!b.renameat(null, src, d, name, 'noreplace')) {
    // look, then rename, as moveIn does on such a file system
    if (b.lstatAt(d, name)) throw new SysError('EEXIST', os.constants.errno.EEXIST, 'rename')
    b.renameat(null, src, d, name, 'replace')
  }
  if (!d.here()) { try { b.renameat(d, name, null, src, 'noreplace') } catch { /* left */ } throw new Denied(CHANGED) }
  // a second name made between the look and the rename: back where it came from, and copied instead
  const st = b.lstatAt(d, name)
  if (st && st.isFile() && st.nlink > 1) { try { b.renameat(d, name, null, src, 'noreplace') } catch { /* left */ } throw linkedIn() }
}

/** A regular file with more than one name never comes into the team folder by a rename from outside it: its other name
 * (a run's work folder or home) would keep reaching the team file's inode wherever the file is moved later (a private
 * folder, skills/; security review of #1187). EXDEV: every caller copies then (team-files/place.ts, copy-off-loop.ts). */
function refuseLinkedIn(src: string): void {
  let st: fs.Stats
  try { st = fs.lstatSync(src) } catch { return }
  if (st.isFile() && st.nlink > 1) throw linkedIn()
}
const linkedIn = () => new SysError('EXDEV', os.constants.errno.EXDEV, 'rename (a file with more than one name is copied in)')

/** Rename `name` in `d` out to the server's own path `dst` (back to where an upload came from). */
export function renameOut(d: Dir, name: string, dst: string): void {
  checkName(name)
  d.check()
  if (!be().renameat(d, name, null, dst, 'noreplace')) be().renameat(d, name, null, dst, 'replace')
}

/** Remove the file (or link) `name` in `d`. `missingOk`: no error when it is gone. */
export function unlinkIn(d: Dir, name: string, o: { missingOk?: boolean } = {}): void {
  checkName(name)
  hook('unlink', d, name)
  d.check()
  try { be().unlinkat(d, name, false) } catch (e: any) { if (!(o.missingOk && e?.code === 'ENOENT')) throw e }
}

/** Remove the empty folder `name` in `d`. */
export function rmdirIn(d: Dir, name: string): void {
  checkName(name)
  hook('rmdir', d, name)
  d.check()
  be().unlinkat(d, name, true)
}

/**
 * Remove `name` in `d` and everything below it, each folder held while its entries go: a link is removed, never
 * followed, and a folder swapped for a link meanwhile is refused (not walked). Missing: nothing to do.
 */
export function removeTreeIn(d: Dir, name: string): void {
  // a deep tree is never walked deeper than DEEP levels (one descriptor per level held): a folder at that depth is
  // moved up next to `name` under a temp name (a rename between held folders) and removed from there afterwards, so
  // any depth is removed without holding more descriptors
  const later: string[] = []
  removeTreeLevel(d, name, 0, { top: d, later })
  for (let i = 0; i < later.length; i++) removeTreeLevel(d, later[i]!, 0, { top: d, later })
}
const DEEP = 64

function removeTreeLevel(d: Dir, name: string, depth: number, up: { top: Dir; later: string[] }): void {
  checkName(name)
  const b = be()
  if (depth >= DEEP) {
    const tmp = tempName()
    if (!b.renameat(d, name, up.top, tmp, 'noreplace')) b.renameat(d, name, up.top, tmp, 'replace')
    up.later.push(tmp)
    return
  }
  hook('rmtree', d, name)
  d.check()
  let child: Dir
  try { child = openChild(d, name) } catch (e: any) {
    if (e instanceof Denied) {
      // not a folder (a file or a link: removed as it is), or gone
      try { b.unlinkat(d, name, false) } catch (u: any) { if (u?.code !== 'ENOENT') throw u }
      return
    }
    throw e
  }
  try {
    for (let round = 0; ; round++) {
      for (const n of listIn(child)) {
        try { removeTreeLevel(child, n, depth + 1, up) } catch (e: any) { if (e?.code !== 'ENOENT') throw e }
      }
      try { b.unlinkat(d, name, true); return } catch (e: any) {
        if (e?.code === 'ENOENT') return
        if (e?.code !== 'ENOTEMPTY' && e?.code !== 'EEXIST') throw e
        if (round >= 3) throw e
      }
    }
  } finally { child.close() }
}

// ---------------------------------------------------------------- by team path (root + segments)

/** Write `data` at team path `segs` (atomicWrite): parents made when `createDirs`. */
export function writeAt(root: string, segs: string[], data: Uint8Array, o: { createDirs?: boolean; mode?: number; noReplace?: boolean } = {}): void {
  withDir(root, segs.slice(0, -1), (d) => writeIn(d, segs[segs.length - 1]!, data, o), { create: o.createDirs !== false })
}

/** A new folder at team path `segs` (its parent must exist unless `parents`). */
export function mkdirAt(root: string, segs: string[], o: { parents?: boolean; mode?: number } = {}): void {
  // a parent that is not there: ENOENT, as mkdir says (a link or a file on the way stays Denied)
  try { withDir(root, segs.slice(0, -1), (d) => mkdirIn(d, segs[segs.length - 1]!, o.mode), { create: !!o.parents }) } catch (e) {
    if ((e as { gone?: boolean }).gone) throw new SysError('ENOENT', os.constants.errno.ENOENT, 'mkdir')
    throw e
  }
}

/** Rename team path `from` to team path `to`. */
export function moveAt(root: string, from: string[], to: string[], o: { noReplace?: boolean } = {}): void {
  withDir(root, from.slice(0, -1), (sd) => withDir(root, to.slice(0, -1), (dd) => moveIn(sd, from[from.length - 1]!, dd, to[to.length - 1]!, o)))
}

/** Remove the file at team path `segs`. */
export function unlinkAt(root: string, segs: string[], o: { missingOk?: boolean } = {}): void {
  // `missingOk`: a parent that is gone is missing too (a link or a file on the way stays Denied)
  try { withDir(root, segs.slice(0, -1), (d) => unlinkIn(d, segs[segs.length - 1]!, o)) } catch (e) { if (!(o.missingOk && (e as { gone?: boolean }).gone)) throw e }
}

/** Remove the empty folder at team path `segs`. */
export function rmdirAt(root: string, segs: string[]): void {
  try { withDir(root, segs.slice(0, -1), (d) => rmdirIn(d, segs[segs.length - 1]!)) } catch (e) {
    if ((e as { gone?: boolean }).gone) throw new SysError('ENOENT', os.constants.errno.ENOENT, 'rmdir')
    throw e
  }
}

/** Remove team path `segs` and everything below it (removeTreeIn). A parent that is gone: nothing to do. */
export function removeTreeAt(root: string, segs: string[]): void {
  if (!segs.length) throw new Error('refusing to remove the team folder')
  let d: Dir
  try { d = openDir(root, segs.slice(0, -1)) } catch (e) { if ((e as { gone?: boolean }).gone) return; throw e }
  try { removeTreeIn(d, segs[segs.length - 1]!) } finally { d.close() }
}

/**
 * Copy the open file `src` (`size` bytes, as its fstat said) into the open file `dst`, in pieces of at most 4 MiB on
 * Bun's file threads (never holding the event loop: a 20 GB file on ext4 takes minutes), then flush it. `each`: every
 * piece, in order (a hash).
 */
let copyGate: ((src: string | null, dst: string | null) => Promise<void> | void) | null = null
/** Tests: awaited before each copyFd copy starts, with the paths the caller names (to hold a copy or fail it). */
export function __setCopyGate(fn: typeof copyGate) { copyGate = fn }

export async function copyFd(src: number, dst: number, size: number, o: { signal?: AbortSignal; each?: (piece: Buffer) => void; from?: string; to?: string } = {}): Promise<number> {
  if (copyGate) await copyGate(o.from ?? null, o.to ?? null)
  const buf = Buffer.allocUnsafe(Math.min(4 * 1024 * 1024, Math.max(1, size)))
  const read = (pos: number, len: number) => new Promise<number>((ok, no) => fs.read(src, buf, 0, len, pos, (e, n) => (e ? no(e) : ok(n))))
  const write = (at: number, from: number, len: number) => new Promise<number>((ok, no) => fs.write(dst, buf, from, len, at, (e, n) => (e ? no(e) : ok(n))))
  let pos = 0
  while (pos < size) {
    o.signal?.throwIfAborted()
    const n = await read(pos, Math.min(buf.length, size - pos))
    if (n <= 0) break
    o.each?.(buf.subarray(0, n))
    for (let w = 0; w < n;) w += await write(pos + w, w, n - w)
    pos += n
  }
  await new Promise<void>((ok, no) => fs.fsync(dst, (e) => (e ? no(e) : ok())))
  return pos
}

/**
 * The same changes by absolute path, for callers that hold `root + names` (authorize's `abs`): each path must be inside
 * `root` and is walked from it through held folders like the calls above, never resolved as a path.
 */
export const teamFs = {
  mkdir: (root: string, abs: string, o: { parents?: boolean; mode?: number } = {}) => mkdirAt(root, segsUnder(root, abs), o),
  rename: (root: string, from: string, to: string, o: { noReplace?: boolean } = {}) => moveAt(root, segsUnder(root, from), segsUnder(root, to), o),
  rmdir: (root: string, abs: string) => rmdirAt(root, segsUnder(root, abs)),
  unlink: (root: string, abs: string, o: { missingOk?: boolean } = {}) => unlinkAt(root, segsUnder(root, abs), o),
  /** rm -rf without following a link; missing is fine */
  rmTree: (root: string, abs: string) => removeTreeAt(root, segsUnder(root, abs)),
  /** a new file (never replacing), `mode` as given; parents made when `parents` */
  writeNew: (root: string, abs: string, data: Uint8Array, o: { mode?: number; parents?: boolean } = {}) =>
    writeAt(root, segsUnder(root, abs), data, { mode: o.mode, noReplace: true, createDirs: !!o.parents }),
}

/** Make the missing parent folders of team path `segs`, one name at a time through held folders. */
export function mkdirsFor(root: string, segs: string[]): void {
  withDir(root, segs.slice(0, -1), () => {}, { create: true })
}

type T = Record<'ko' | 'en' | 'id' | 'ja' | 'es' | 'zh', string>
/** Admin › System › Diagnostics, only while a fallback is in use (teamWritesMode). */
export const TEAM_WRITES_TEXT = {
  label: { ko: '팀 파일 저장 방식', en: 'Team file saves', id: 'Cara menyimpan file tim', ja: 'チームファイルの保存方法', es: 'Guardado de archivos del equipo', zh: '团队文件的保存方式' } as T,
  fallback: (why: string): T => ({
    ko: `이 서버에서는 보호된 저장 방식을 쓸 수 없어 예전 방식으로 저장해요(${why}). 저장은 계속되지만, 개발 환경 명령이 폴더를 바꿔치기하는 경우를 덜 막아요.`,
    en: `This server can't use the protected way of saving files, so it saves the older way (${why}). Saves keep working, but they are less protected against a dev environment command that swaps a folder.`,
    id: `Server ini tidak bisa memakai cara simpan yang dilindungi, jadi menyimpan dengan cara lama (${why}). Penyimpanan tetap berjalan, tetapi kurang terlindungi dari perintah lingkungan dev yang menukar folder.`,
    ja: `このサーバーでは保護された保存方法が使えないため、以前の方法で保存しています(${why})。保存は続きますが、開発環境のコマンドがフォルダーを差し替える場合への備えが弱くなります。`,
    es: `Este servidor no puede usar la forma protegida de guardar archivos, así que guarda de la forma anterior (${why}). Los guardados siguen funcionando, pero están menos protegidos frente a un comando del entorno de desarrollo que cambia una carpeta.`,
    zh: `这台服务器无法使用受保护的保存方式，所以按旧方式保存（${why}）。保存照常进行，但对开发环境命令替换文件夹的情况防护较弱。`,
  }),
}
