// What a synced folder holds now, on the team server (plan "Team-side commits use the same filters as computer
// sends"). One walk of the folder: regular files only (links, hard links and special files are left out), the exclusion
// table (shared/src/manifest/exclude.ts), no limited subfolder, no temp name of the server. Each file gets its sha256,
// its media kind (by magic bytes) and, for a file the repo keeps, its git blob id. A per-folder cache (by size, mtime,
// ctime and inode, as the dev environment's snapshots) saves reading unchanged files again.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { SYNC_FRAMES_MAX, SYNC_FILE_REPO_MAX } from '@mycel/shared/api'
import { judgePath } from '@mycel/shared/manifest/exclude'
import { sameStat, SNAPSHOT_MAX_FILES, walkFolder } from '@mycel/shared/manifest/walk'
import { readInside } from '../devenv/snapshot'
import { isRunPlaceholder } from '../devenv/srt/placeholders'
import { hiddenEntry } from '../policy/names'
import { hashFile } from '../team-files/place'
import { mediaKind, repoFile, type MediaKind } from './media'
import { uploadTypeProblem } from '../uploads/file-type'
import { blobOid, isUnderAny } from './tree'

export interface FileInfo {
  size: number; mtimeMs: number; ctimeMs: number; ino: number
  sha256: string
  kind: MediaKind | null
  /** the git blob id (null: too large for the repo, never hashed for it) */
  oid: string | null
}

export interface FolderState {
  /** path relative to the synced folder -> what is there */
  files: Map<string, FileInfo>
  /** names the repo cannot take (a name with ':', a control character, ...): left out, listed */
  refused: string[]
  /** more files than the walk takes: the state is not whole */
  truncated: boolean
}

const HEAD = 64

function headOf(abs: string, len = HEAD): Uint8Array {
  let fd: number
  try { fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | (fs.constants.O_NONBLOCK ?? 0)) } catch { return new Uint8Array(0) }
  try { const b = Buffer.alloc(len); const n = fs.readSync(fd, b, 0, len, 0); return b.subarray(0, n) } catch { return new Uint8Array(0) } finally { fs.closeSync(fd) }
}
/** The last name of a path. */
const lastName = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1)

/** Read the folder `teamRoot/folder` (`limited`: limited subfolders, relative to it). `cache`: the last state. */
export async function readFolderState(teamRoot: string, folder: string, limited: readonly string[], cache: Map<string, FileInfo> | null): Promise<FolderState> {
  const files = new Map<string, FileInfo>()
  const refused: string[] = []
  let real: string
  try { real = fs.realpathSync(path.join(teamRoot, folder)) } catch { return { files, refused, truncated: true } }
  const big: { rel: string; abs: string; st: fs.Stats }[] = []
  const strip = (r: string) => r.slice(folder.length + 1)
  const { truncated } = walkFolder(teamRoot, folder, {
    maxFiles: SNAPSHOT_MAX_FILES,
    enter: (r, e) => {
      const rel = strip(r)
      const depth = rel.split('/').length - 1
      // the server's temp names (.<app>-tmp-...), the run sandbox's empty mount points
      if (hiddenEntry(e.name, depth) || isRunPlaceholder(path.join(teamRoot, r))) return 'skip'
      if (isUnderAny(rel, limited)) return 'skip'
      const v = judgePath(rel)
      if (v.kind === 'exclude') return 'skip'
      if (v.kind === 'refuse') { refused.push(rel); return 'skip' }
      return 'go'
    },
    file: (r, abs, st) => {
      // a hard link: the same bytes are also somewhere else (maybe outside the folder): never read
      if (st.nlink > 1) return
      const rel = strip(r)
      const old = cache?.get(rel)
      if (old && sameStat(old as never, st)) { files.set(rel, old); return }
      if (st.size > SYNC_FILE_REPO_MAX) { big.push({ rel, abs, st }); return }
      const got = readInside(abs, real, SYNC_FILE_REPO_MAX)
      if (!got) return
      const b = got.bytes
      // a type the team files do not keep (uploads/file-type.ts): left out, as in a send
      if (uploadTypeProblem(lastName(rel), b.subarray(0, 4096))) { refused.push(rel); return }
      const kind = mediaKind(rel, b.subarray(0, HEAD))
      files.set(rel, { size: b.length, mtimeMs: got.st.mtimeMs, ctimeMs: got.st.ctimeMs, ino: got.st.ino, sha256: crypto.createHash('sha256').update(b).digest('hex'), kind, oid: repoFile(b.length, kind) ? blobOid(b) : null })
    },
  })
  // large files: hashed as a stream (never read whole), their kind from the first bytes; never in the repo
  for (const f of big) {
    if (uploadTypeProblem(lastName(f.rel), headOf(f.abs, 4096))) { refused.push(f.rel); continue }
    try {
      const sha256 = await hashFile(f.abs)
      files.set(f.rel, { size: f.st.size, mtimeMs: f.st.mtimeMs, ctimeMs: f.st.ctimeMs, ino: f.st.ino, sha256, kind: mediaKind(f.rel, headOf(f.abs)), oid: null })
    } catch { /* gone, or not a plain file now */ }
  }
  return { files, refused, truncated }
}

/** The bytes of a file of the folder for the repo, read safely again (null: gone or changed into something else). */
export function readForRepo(teamRoot: string, folder: string, rel: string): Buffer | null {
  let real: string
  try { real = fs.realpathSync(path.join(teamRoot, folder)) } catch { return null }
  return readInside(path.join(teamRoot, folder, rel), real, SYNC_FILE_REPO_MAX)?.bytes ?? null
}

/** Folders with more than SYNC_FRAMES_MAX pictures directly in them: their pictures stay out of the repo (frames). */
export function frameFolders(files: Iterable<[string, { kind: MediaKind | null }]>): Set<string> {
  const n = new Map<string, number>()
  for (const [p, f] of files) if (f.kind === 'picture') { const d = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''; n.set(d, (n.get(d) ?? 0) + 1) }
  return new Set([...n].filter(([, c]) => c > SYNC_FRAMES_MAX).map(([d]) => d))
}

/** Does the repo keep this file? (Size and kind, and not a picture in a frames folder.) */
export function inRepo(p: string, f: { size: number; kind: MediaKind | null }, frames: ReadonlySet<string>): boolean {
  if (!repoFile(f.size, f.kind)) return false
  if (f.kind === 'picture' && frames.has(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')) return false
  return true
}

/** The cache of a folder's last state (a JSON file of the server's). */
export function loadStateCache(file: string): Map<string, FileInfo> | null {
  try { return new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, FileInfo>)) } catch { return null }
}
export function saveStateCache(file: string, files: Map<string, FileInfo>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(files)), { mode: 0o600 })
  fs.renameSync(tmp, file)
}
