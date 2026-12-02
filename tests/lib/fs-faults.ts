// Fault injection on file calls for tests. The server's own paths go through node:fs, team paths through
// policy/pinned.ts (one walk from the team root, no link at any step), which never calls fs.renameSync & co. by the
// caller's name. These set one replacement on both, with the callers' own names, and put both back.
import fs from 'node:fs'
import { pinnedSeam } from '../../server/src/policy/pinned'

const real = { open: fs.openSync, rename: fs.renameSync, chmod: fs.chmodSync, copyFile: fs.promises.copyFile, seam: { ...pinnedSeam } }
type Rename = (a: fs.PathLike, b: fs.PathLike) => void
type Chmod = (p: fs.PathLike, m: fs.Mode) => void
type CopyFile = (src: string, dst: string, mode?: number) => Promise<void>

/** fs.renameSync and the team-path rename both become `fn` (it falls through to the real fs.renameSync). */
export function setRename(fn: Rename): void { (fs as any).renameSync = fn; pinnedSeam.renameSync = (a, b) => fn(a, b) }
/** fs.chmodSync and the team-path chmod both become `fn`. */
export function setChmod(fn: Chmod): void { (fs as any).chmodSync = fn; pinnedSeam.chmodSync = (p, m) => fn(p, m) }
/** fs.promises.copyFile and the team-path copy both become `fn` (called with copyOffLoop's own flags). */
export function setCopyFile(fn: CopyFile): void {
  ;(fs.promises as any).copyFile = fn
  pinnedSeam.copyFile = (a, b) => fn(a, b, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
}
export function restoreRename(): void { (fs as any).renameSync = real.rename; pinnedSeam.renameSync = real.seam.renameSync }
export function restoreChmod(): void { (fs as any).chmodSync = real.chmod; pinnedSeam.chmodSync = real.seam.chmodSync }
export function restoreCopyFile(): void { (fs.promises as any).copyFile = real.copyFile; pinnedSeam.copyFile = real.seam.copyFile }

/**
 * `fn(path)` before every open by name: fs.openSync and the team-path open, each with the name its caller gave. A
 * team-path open on Linux is a walk of /proc/self/fd/<folder>/<name> opens (on macOS one open of the whole path): those
 * inner opens are not the caller's and are not reported, so `fn` sees one open per caller on both systems, before the
 * walk starts (a change made in `fn` is what the walk meets). restoreOpen() puts both back.
 */
export function onOpen(fn: (p: string) => void): void {
  let inner = 0
  ;(fs as any).openSync = (p: fs.PathLike, ...rest: unknown[]) => {
    if (inner === 0) fn(String(p))
    return (real.open as (...x: unknown[]) => number)(p, ...rest)
  }
  pinnedSeam.openSync = (p, flags, perm) => {
    fn(p)
    inner++
    try { return real.seam.openSync(p, flags, perm) } finally { inner-- }
  }
}
export function restoreOpen(): void { (fs as any).openSync = real.open; pinnedSeam.openSync = real.seam.openSync }
