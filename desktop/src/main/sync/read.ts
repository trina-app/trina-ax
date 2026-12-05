// Reading a synced folder on the computer (docs/decisions/20261202-folder-sync.md, "Desktop app"; plan "What can be
// linked, and what is never synced", "Reading on the computer"). The desktop's own safe read, not the server's
// openFilePath (that one works only under Bun).
//
// - The walk (shared/src/manifest/walk.ts) never follows a link: a symlink, a junction or another reparse point is not
//   walked and not listed; a folder is walked only when its real path is the path walked (inside the root).
// - The one exclusion table (shared/src/manifest/exclude.ts) both ways: an excluded name is left out, a refused name
//   (a character Windows cannot store, a trailing dot or space, a control or format character, a device name, an 8.3
//   name: on every OS) is left out and listed.
// - A file with more than one link (a hard link: the same bytes may be outside the folder) is skipped and listed.
// - A file is read from one handle: opened without following a link (O_NOFOLLOW where the system has it), then on that
//   handle a regular file with one link only, and the same device and inode as the walk's lstat. On Windows Node has
//   no O_NOFOLLOW and cannot open with FILE_FLAG_OPEN_REPARSE_POINT: the walk's lstat refuses a reparse point, and the
//   device and file id of the open handle must be the walk's, so a swap to a link after the walk is refused.
// - An online-only file of OneDrive, Dropbox or another cloud app on Windows (a placeholder whose bytes are not on this
//   computer: FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS / RECALL_ON_OPEN / OFFLINE) is never read, because reading it
//   downloads it. It is skipped and listed. Node shows no file attributes. Such a file takes no space on the drive (a
//   size with no allocated blocks: libuv reports the allocation size as st_blocks), but neither does a tiny file that
//   NTFS keeps inside its MFT record (Windows QA W1: every file under about 600 bytes looked online-only). So "a size,
//   no blocks" only makes a candidate, and the candidates' real attributes decide: one PowerShell process per scan for
//   all of them (winAttributes), never one per file. A file read as "not a placeholder" is remembered by its stat
//   (PlaceholderCheck); attributes that cannot be read leave the candidate online-only for this scan (never read, so
//   never downloaded), asked again at the next.
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { judgePath } from '@mycel/shared/manifest/exclude'
import { SNAPSHOT_MAX_FILES, walkFolder } from '@mycel/shared/manifest/walk'
import { PRODUCT } from '@mycel/shared/product'
import { winPlaceholder } from '../../common/work-places'

/** The app's temp files in a synced folder (a received file before its rename): never listed, never sent. */
export const SYNC_TEMP_PREFIX = `.${PRODUCT.id}-sync-`

/** What the walk saw of one file (lstat). */
export interface LocalFile { size: number; mtimeMs: number; ctimeMs: number; ino: number; dev: number }

export interface LocalScan {
  files: Map<string, LocalFile>
  /** names the sync cannot take (refused by the table): left out, listed on the pane */
  refused: string[]
  /** links and hard links: never read, listed */
  links: string[]
  /** online-only files of a cloud app (see the header): never read, listed */
  online: string[]
  /** files that may be online-only (a size and no blocks, on Windows): their attributes decide (PlaceholderCheck). In
   * neither `files` nor `online` until then. */
  maybeOnline: { rel: string; st: LocalFile & { blocks: number } }[]
  /** more files than one sync reads */
  truncated: boolean
}

/** May this be an online-only placeholder of a cloud app (see the header)? Windows only: elsewhere a file with no blocks
 * is a sparse file, and macOS cloud folders are refused as a whole. On Windows a tiny file kept in the MFT has no blocks
 * either, so the attributes decide (onlineOnly). */
export function placeholderCandidate(st: { size: number; blocks: number }, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && st.size > 0 && st.blocks === 0
}

/** Is this file online-only? `attrs`: its FILE_ATTRIBUTE_* bits (undefined: they could not be read). Not a candidate:
 * no. A candidate whose attributes could not be read counts as online-only (never read, so never downloaded). */
export function onlineOnly(st: { size: number; blocks: number }, attrs: number | undefined, platform: NodeJS.Platform = process.platform): boolean {
  if (!placeholderCandidate(st, platform)) return false
  return attrs === undefined ? true : winPlaceholder(attrs)
}

/** The script of winAttributes: one path a line in (a UTF-8 file), "<line index>\t<attributes>" a line out (a UTF-8
 * file; a path it cannot read gets no line). No console code page is involved, so any name passes. GetAttributes reads
 * the directory entry only: it never opens the file, so it never recalls one from the cloud. */
const WIN_ATTR_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  '$in = [IO.File]::ReadAllLines($env:MYCEL_ATTR_IN, [Text.Encoding]::UTF8)',
  '$out = New-Object System.Collections.Generic.List[string]',
  'for ($i = 0; $i -lt $in.Length; $i++) { try { $out.Add(("{0}`t{1}" -f $i, [int][IO.File]::GetAttributes($in[$i]))) } catch {} }',
  '[IO.File]::WriteAllLines($env:MYCEL_ATTR_OUT, $out, (New-Object Text.UTF8Encoding $false))',
].join('\n')

/** winAttributes' answer: line index → attributes (an index outside the list is dropped). */
export function parseWinAttributes(out: string, count: number): Map<number, number> {
  const res = new Map<number, number>()
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s*(\d+)\t(-?\d+)\s*$/.exec(line)
    if (!m) continue
    const i = Number(m[1])
    if (i < count) res.set(i, Number(m[2]) >>> 0)
  }
  return res
}

/** The Windows attributes of these files (absolute paths), one PowerShell process for all of them; a path it could not
 * read is not in the map. Throws when PowerShell does not run. */
export async function winAttributes(abs: readonly string[], tmpDir: string): Promise<Map<string, number>> {
  const res = new Map<string, number>()
  if (!abs.length) return res
  fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 })
  const tag = crypto.randomBytes(6).toString('hex')
  const inFile = path.join(tmpDir, `attrs-${tag}.in`)
  const outFile = path.join(tmpDir, `attrs-${tag}.out`)
  try {
    fs.writeFileSync(inFile, abs.join('\r\n'), { mode: 0o600 })
    await new Promise<void>((ok, fail) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_ATTR_SCRIPT], { timeout: 30_000, windowsHide: true, env: { ...process.env, MYCEL_ATTR_IN: inFile, MYCEL_ATTR_OUT: outFile } }, (err) => (err ? fail(err) : ok()))
    })
    for (const [i, a] of parseWinAttributes(fs.readFileSync(outFile, 'utf8'), abs.length)) res.set(abs[i]!, a)
    return res
  } finally {
    fs.rmSync(inFile, { force: true })
    fs.rmSync(outFile, { force: true })
  }
}

/** The attributes of a list of files (absolute paths); a path not in the map: not read. */
export type AttributesOf = (abs: readonly string[]) => Promise<Map<string, number>>

/**
 * Decides a scan's candidates (LocalScan.maybeOnline) by their attributes, one call for all of them, and moves each into
 * `files` or `online`. A file read as "not a placeholder" is remembered by its stat (inode, size, mtime, ctime: on NTFS
 * a change of attributes moves the ctime, so a file the cloud app frees later is asked again); a placeholder is asked
 * again at every scan (it may have been downloaded meanwhile). One instance per synced folder.
 */
export class PlaceholderCheck {
  private plain = new Map<string, string>()
  constructor(private readonly root: string, private readonly attrsOf: AttributesOf, private readonly platform: NodeJS.Platform = process.platform) {}

  async resolve(scan: LocalScan): Promise<LocalScan> {
    if (!scan.maybeOnline.length) return scan
    const stamp = (st: LocalFile) => `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`
    const abs = (rel: string) => path.join(this.root, ...rel.split('/'))
    const ask = scan.maybeOnline.filter((m) => this.plain.get(m.rel) !== stamp(m.st))
    const attrs = ask.length ? await this.attrsOf(ask.map((m) => abs(m.rel))).catch(() => new Map<string, number>()) : new Map<string, number>()
    const files = new Map(scan.files)
    const online = [...scan.online]
    for (const m of scan.maybeOnline) {
      const { blocks: _blocks, ...st } = m.st
      // remembered as plain: attributes 0 (no cloud bit)
      const a = this.plain.get(m.rel) === stamp(m.st) ? 0 : attrs.get(abs(m.rel))
      if (onlineOnly(m.st, a, this.platform)) { online.push(m.rel); this.plain.delete(m.rel) }
      else { files.set(m.rel, st); this.plain.set(m.rel, stamp(m.st)) }
    }
    // files that are gone are forgotten
    const seen = new Set(scan.maybeOnline.map((m) => m.rel))
    for (const k of [...this.plain.keys()]) if (!seen.has(k)) this.plain.delete(k)
    return { ...scan, files, online, maybeOnline: [] }
  }
}

const statOf = (st: fs.Stats): LocalFile => ({ size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ino: st.ino, dev: st.dev })

/** The real path of a folder, or null when it is not a folder (or a link to one). */
export function realFolderOf(p: string): string | null {
  try {
    const real = fs.realpathSync(p)
    return fs.statSync(real).isDirectory() ? real : null
  } catch {
    return null
  }
}

/** Walk a synced folder (`root`: its real path). Paths use '/'. `online`: a test seam that decides online-only files
 * itself (no candidates then). */
export function scanFolder(root: string, o: { maxFiles?: number; now?: number; online?: (st: fs.Stats) => boolean; platform?: NodeJS.Platform } = {}): LocalScan {
  const files = new Map<string, LocalFile>()
  const refused: string[] = []
  const links: string[] = []
  const online: string[] = []
  const maybeOnline: LocalScan['maybeOnline'] = []
  const platform = o.platform ?? process.platform
  const now = o.now ?? Date.now()
  const { truncated } = walkFolder(root, '', {
    maxFiles: o.maxFiles ?? SNAPSHOT_MAX_FILES,
    enter: (rel, e) => {
      const abs = path.join(root, rel)
      if (e.name.startsWith(SYNC_TEMP_PREFIX)) {
        // a temp file a crash left: removed after an hour (never one being written now)
        try { const st = fs.lstatSync(abs); if (st.isFile() && now - st.mtimeMs > 3_600_000) fs.rmSync(abs, { force: true }) } catch {}
        return 'skip'
      }
      if (e.isSymbolicLink()) { links.push(rel); return 'skip' }
      const v = judgePath(rel)
      if (v.kind === 'exclude') return 'skip'
      if (v.kind === 'refuse') { refused.push(rel); return 'skip' }
      if (e.isDirectory()) {
        // a junction or mount that the folder entry hides: its real path must be the path walked
        try {
          const st = fs.lstatSync(abs)
          if (st.isSymbolicLink() || !st.isDirectory() || fs.realpathSync(abs) !== abs) { links.push(rel); return 'skip' }
        } catch { return 'skip' }
      }
      return 'go'
    },
    file: (rel, _abs, st) => {
      if (st.nlink > 1) { links.push(rel); return }
      if (o.online) { if (o.online(st)) { online.push(rel); return } }
      else if (placeholderCandidate(st, platform)) { maybeOnline.push({ rel, st: { ...statOf(st), blocks: st.blocks } }); return }
      files.set(rel, statOf(st))
    },
  })
  return { files, refused, links, online, maybeOnline, truncated }
}

/** The handle of a file of the folder, checked (see the header); the caller closes it. Throws otherwise. */
function openChecked(abs: string, expect?: { dev: number; ino: number }): { fd: number; st: fs.Stats } {
  const fd = fs.openSync(abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.nlink !== 1) throw new Error('not a plain file of its own')
    if (expect && (st.dev !== expect.dev || st.ino !== expect.ino)) throw new Error('the file changed into another one')
    return { fd, st }
  } catch (e) {
    fs.closeSync(fd)
    throw e
  }
}

/**
 * Read a file from one handle: opened without following a symlink (O_NOFOLLOW), and on that same handle a regular file
 * with one link only (a hard link to a file elsewhere has two or more), at most `max` bytes; with `expect`, the same
 * device and inode as the walk saw. A swap after the checks cannot change what is read (security review of #919).
 * Throws otherwise.
 */
export function readOneLink(abs: string, max: number, expect?: { dev: number; ino: number }): Buffer {
  const { fd, st } = openChecked(abs, expect)
  try {
    if (st.size > max) throw new Error('too large')
    const buf = Buffer.alloc(st.size)
    let at = 0
    while (at < st.size) {
      const n = fs.readSync(fd, buf, at, st.size - at, at)
      if (n <= 0) break
      at += n
    }
    if (at !== st.size) throw new Error('changed while read')
    return buf
  } finally {
    fs.closeSync(fd)
  }
}

/** The sha256 and the first bytes of a file, read from one checked handle (any size). Throws as readOneLink. */
export function hashOneLink(abs: string, expect?: { dev: number; ino: number }): { sha256: string; head: Buffer; size: number } {
  const { fd, st } = openChecked(abs, expect)
  try {
    const h = crypto.createHash('sha256')
    const buf = Buffer.alloc(1024 * 1024)
    let at = 0
    let head = Buffer.alloc(0)
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, at)
      if (n <= 0) break
      if (at === 0) head = Buffer.from(buf.subarray(0, Math.min(n, 64)))
      h.update(buf.subarray(0, n))
      at += n
    }
    if (at !== st.size) throw new Error('changed while read')
    return { sha256: h.digest('hex'), head, size: at }
  } finally {
    fs.closeSync(fd)
  }
}

/** Read `len` bytes at `at` of a file from one checked handle (a chunk of a large file's upload). */
export function readChunk(abs: string, at: number, len: number, expect?: { dev: number; ino: number }): Buffer {
  const { fd } = openChecked(abs, expect)
  try {
    const b = Buffer.alloc(len)
    let got = 0
    while (got < len) {
      const n = fs.readSync(fd, b, got, len - got, at + got)
      if (n <= 0) break
      got += n
    }
    return b.subarray(0, got)
  } finally {
    fs.closeSync(fd)
  }
}
