// Team-file writes through a held parent folder (docs/decisions/20261202-store-race-free-writes.md).
//
// A person's dev environment run writes in their own folder and their project folders, so a folder on the way to a
// file the server writes can be swapped for a link, or moved, between the server's check and its write. Every write
// in the team folder therefore walks from the team root one name at a time (O_NOFOLLOW|O_DIRECTORY on each), keeps the
// last folder open, and acts on names inside that open folder only (openat, mkdirat, renameat, unlinkat). A link
// anywhere on the way is refused; a folder moved meanwhile is found by asking the open folder where it is now
// (openedPath), before and after the change, and the change is undone where it can be. Every refusal is the one
// answer "path changed while writing".
//
// How, in Bun: Node's fs has no *at calls. On macOS they go through a small C shim compiled by bun:ffi's cc (TinyCC,
// in Bun itself; no system headers): it returns -errno, and it calls the variadic openat as variadic (macOS arm64
// passes a variadic mode on the stack: a plain dlopen call gave files a random mode). On Linux, glibc through bun:ffi
// dlopen (linuxRaw: cc cannot link there without the C development package). When that or the self-test fails,
// Linux uses /proc/self/fd/<fd>/<name> paths with plain fs calls
// (the kernel resolves the held folder: no race either), and macOS falls back to path calls with a device/inode check
// of the folder before and after each one (narrows the window, does not close it). The fallback is logged once and
// shown in the admin health check (dirfdMode).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { PRODUCT } from '@mycel/shared'
import { Denied } from '../policy/errors'
import { verifyChain } from '../policy/resolve'

export const CHANGED = 'path changed while writing'

const C = fs.constants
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
    if (openedPath(this.fd) !== this.abs) return false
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
  kind: 'ffi' | 'procfd' | 'path'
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
const fail = (r: number, call: string) => { const errno = -r; throw new SysError(ERRNO_NAME.get(errno) ?? `E${errno}`, errno, call) }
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-dirfd-'))
  try {
    const src = path.join(dir, 'dirfd.c')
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
  const S = MAC ? macRaw() : linuxRaw()
  const openat = (d: Dir | null, name: string, flags: number, mode: number) => {
    const r = S.openat(fdOf(d), cstr(name), flags, mode)
    if (r < 0) fail(r, 'openat')
    return r
  }
  return {
    kind: 'ffi',
    openat,
    mkdirat(d, name, mode) { const r = S.mkdirat(d.fd, cstr(name), mode); if (r < 0) fail(r, 'mkdirat') },
    renameat(sd, sname, dd, dname, how) {
      const r = S.renameat(fdOf(sd), cstr(sname), fdOf(dd), cstr(dname), how === 'replace' ? 0 : how === 'noreplace' ? 1 : 2)
      if (r >= 0) return true
      const code = ERRNO_NAME.get(-r) ?? ''
      if (how === 'noreplace' && unsupported(code)) {
        // a file system without RENAME_NOREPLACE: a hard link refuses an existing name just as well (files only)
        const l = S.linkat(fdOf(sd), cstr(sname), fdOf(dd), cstr(dname))
        if (l < 0) { const lc = ERRNO_NAME.get(-l) ?? ''; if (lc === 'EPERM' || unsupported(lc)) return false; fail(l, 'linkat') }
        const u = S.unlinkat(fdOf(sd), cstr(sname), 0)
        if (u < 0) fail(u, 'unlinkat')
        return true
      }
      if (how !== 'replace' && unsupported(code)) return false
      fail(r, 'renameat')
      return false
    },
    unlinkat(d, name, folder) { const r = S.unlinkat(d.fd, cstr(name), folder ? AT_REMOVEDIR : 0); if (r < 0) fail(r, 'unlinkat') },
    lstatAt(d, name) {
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
const at = (d: Dir | null, name: string) => { if (d) pathGuard(d); return d ? path.join(d.abs, name) : name }

function pathBackend(): Backend {
  return {
    kind: 'path',
    openat: (d, name, flags, mode) => fs.openSync(at(d, name), flags & ~O_CLOEXEC, mode),
    mkdirat: (d, name, mode) => fs.mkdirSync(at(d, name), { mode }),
    renameat(sd, sname, dd, dname, how) {
      if (how === 'exchange') return false
      const from = at(sd, sname), to = at(dd, dname)
      if (how === 'noreplace') {
        try { fs.lstatSync(to); throw new SysError('EEXIST', os.constants.errno.EEXIST, 'rename') } catch (e: any) { if (e.code !== 'ENOENT') throw e }
      }
      fs.renameSync(from, to)
      return true
    },
    unlinkat: (d, name, folder) => (folder ? fs.rmdirSync(at(d, name)) : fs.unlinkSync(at(d, name))),
    lstatAt(d, name) { try { return fs.lstatSync(at(d, name)) } catch (e: any) { if (e.code === 'ENOENT') return null; throw e } },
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
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-dirfd-test-')))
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

/** How team-file writes reach the disk: 'ffi' (the held-folder calls), or a fallback and why (the admin health check). */
export function dirfdMode(): { kind: Backend['kind']; reason: string | null } {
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
  const b = backend()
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
  return backend().lstatAt(d, name)
}

/** A new file `name` in `d` (O_EXCL, never through a link), open for writing. The caller closes it. */
export function createIn(d: Dir, name: string, mode = 0o600): number {
  checkName(name)
  return backend().openat(d, name, NEW_FILE, mode)
}

/** Open the regular, singly linked file `name` in `d` to read it (never through a link). */
export function openFileIn(d: Dir, name: string): { fd: number; st: fs.Stats } {
  checkName(name)
  hook('open', d, name)
  d.check()
  let fd: number
  try { fd = backend().openat(d, name, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK | O_CLOEXEC, 0) } catch (e: any) {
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
  try { fd = backend().openat(d, name, DIR_FLAGS, 0) } catch (e: any) { throw isChange(e) ? changed(e) : e }
  return new Dir(fd, path.join(d.abs, name), d.root, [...d.segs, name])
}

/** The names in held folder `d`. */
export function listIn(d: Dir): string[] { return backend().list(d) }

function unlinkQuiet(d: Dir, name: string) { try { backend().unlinkat(d, name, false) } catch { /* a temp name */ } }

/** Remove `name` from `d` when it is still the file `st` (the same inode): never someone else's file under that name. */
function removeIfSame(d: Dir, name: string, st: fs.Stats) {
  try { const now = backend().lstatAt(d, name); if (now && now.ino === st.ino && now.dev === st.dev) backend().unlinkat(d, name, false) } catch { /* left */ }
}

/**
 * Put the temp file `tmp` (in `d`, `tmpSt` its stat) at `name` in `d`: a regular singly linked file there is replaced,
 * anything else refused. The folder must be where it was authorized right before; after the rename it is asked again,
 * and a folder moved meanwhile gets its old file back (exchange) or loses the new one: Denied "path changed while
 * writing". `noReplace`: an existing name is EEXIST. The temp file is gone afterwards, whatever happened (except an
 * old file that could not be swapped back: it stays at the temp name rather than be deleted).
 */
export function placeIn(d: Dir, tmp: string, tmpSt: fs.Stats, name: string, o: { noReplace?: boolean; keepTemp?: boolean } = {}): void {
  checkName(name); checkName(tmp)
  const b = backend()
  let tmpHoldsOld = false
  try {
    hook('place', d, name)
    d.check()
    const cur = b.lstatAt(d, name)
    if (cur && (!cur.isFile() || cur.nlink > 1)) throw new Denied('target is not a regular file')
    if (cur && o.noReplace) throw new SysError('EEXIST', os.constants.errno.EEXIST, 'rename')
    if (cur && b.renameat(d, tmp, d, name, 'exchange')) {
      tmpHoldsOld = true
      if (!d.here()) {
        // the folder moved after the check: the old file goes back, the new one goes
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
  const fd = backend().openat(d, name, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK | O_CLOEXEC, 0)
  try { fs.fchmodSync(fd, mode) } finally { fs.closeSync(fd) }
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
  try { backend().mkdirat(d, name, mode) } catch (e: any) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') throw new Denied(CHANGED); throw e }
  if (!d.here()) { try { backend().unlinkat(d, name, true) } catch { /* not empty already: left */ } throw new Denied(CHANGED) }
}

/**
 * Rename `sname` in `sd` to `dname` in `dd` (files and folders). `noReplace`: an existing target is EEXIST (a file
 * system that cannot say so atomically: checked right before). Both folders must be where they were authorized; a
 * target folder that moved meanwhile gets the entry back where it came from.
 */
export function moveIn(sd: Dir, sname: string, dd: Dir, dname: string, o: { noReplace?: boolean } = {}): void {
  checkName(sname); checkName(dname)
  const b = backend()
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
  const b = backend()
  hook('move', d, name)
  d.check()
  if (!b.renameat(null, src, d, name, 'noreplace')) {
    // look, then rename, as moveIn does on such a file system
    if (b.lstatAt(d, name)) throw new SysError('EEXIST', os.constants.errno.EEXIST, 'rename')
    b.renameat(null, src, d, name, 'replace')
  }
  if (!d.here()) { try { b.renameat(d, name, null, src, 'noreplace') } catch { /* left */ } throw new Denied(CHANGED) }
}

/** Rename `name` in `d` out to the server's own path `dst` (back to where an upload came from). */
export function renameOut(d: Dir, name: string, dst: string): void {
  checkName(name)
  d.check()
  if (!backend().renameat(d, name, null, dst, 'noreplace')) backend().renameat(d, name, null, dst, 'replace')
}

/** Remove the file (or link) `name` in `d`. `missingOk`: no error when it is gone. */
export function unlinkIn(d: Dir, name: string, o: { missingOk?: boolean } = {}): void {
  checkName(name)
  hook('unlink', d, name)
  d.check()
  try { backend().unlinkat(d, name, false) } catch (e: any) { if (!(o.missingOk && e?.code === 'ENOENT')) throw e }
}

/** Remove the empty folder `name` in `d`. */
export function rmdirIn(d: Dir, name: string): void {
  checkName(name)
  hook('rmdir', d, name)
  d.check()
  backend().unlinkat(d, name, true)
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
  const b = backend()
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
/** Admin › System › Diagnostics, only while a fallback is in use (dirfdMode). */
export const DIRFD_TEXT = {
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
