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
import fs from 'node:fs'
import path from 'node:path'
import { CString, dlopen, FFIType, read } from 'bun:ffi'
import { Denied } from './errors'

const C = fs.constants
/** The refusal of a path that has a link on the way now (it had none when it was checked). */
export const LINKED = 'path changed while it was being used (symbolic link)'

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
function openDir(root: string, segs: readonly string[]): number {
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
  return openDir(t.root, t.segs)
}

/** Run `fn` with the open parent folder of team path `segs` (non-empty) and the last name. */
function inParent<T>(root: string, segs: readonly string[], fn: (dir: number, name: string) => T): T {
  const dir = openDir(root, segs.slice(0, -1))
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
  const t = teamPathOf(abs)
  const f = flags | C.O_NOFOLLOW
  if (!t || t.segs.length === 0) return fs.openSync(abs, f, perm)
  const m = platform()
  if (m === 'linux') return inParent(t.root, t.segs, (dir, name) => fs.openSync(at(dir, name), f, perm))
  if (m === 'mac') {
    // (macOS refuses O_NOFOLLOW together with O_NOFOLLOW_ANY: EINVAL; the second covers the last name too)
    try { return fs.openSync(path.join(realRoot(t.root), ...t.segs), (f & ~C.O_NOFOLLOW) | O_NOFOLLOW_ANY, perm) } catch (e: any) {
      // the last name a link is the caller's refusal (ELOOP, as before); one on the way is ours
      if (isLinkError(e)) { let d = -1; try { d = openDir(t.root, t.segs.slice(0, -1)) } catch (x) { if (x instanceof Denied) throw x } finally { if (d >= 0) fs.closeSync(d) } }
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
  const dir = openDir(t.root, t.segs)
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
  const a = teamPathOf(from), b = teamPathOf(to)
  if ((!a && !b) || a?.segs.length === 0 || b?.segs.length === 0) { fs.renameSync(from, to); return }
  const m = platform()
  if (m === 'plain') { if (a) plainChain(a.root, a.segs.slice(0, -1)); if (b) plainChain(b.root, b.segs.slice(0, -1)); fs.renameSync(from, to); return }
  // one side outside the team folder (a server-owned upload or trash blob): that side is the server's own path, its
  // folder resolved as before (macOS: RENAME_NOFOLLOW_ANY applies to both names, so that side is given by its real path)
  const outside = (p: string) => m === 'mac' ? path.join(fs.realpathSync(path.dirname(p)), path.basename(p)) : p
  const open = (t: { root: string; segs: string[] } | null, p: string) => t ? { fd: openDir(t.root, t.segs.slice(0, -1)), name: t.segs[t.segs.length - 1]! } : { fd: -1, name: outside(p) }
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
  const dir = openDir(t.root, t.segs)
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
  try { parent = openDir(t.root, t.segs.slice(0, -1)) } catch (e: any) { if (e?.code === 'ENOENT') return; throw e }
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
