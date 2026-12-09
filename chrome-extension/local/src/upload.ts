// file_upload of the person's own files (docs/decisions/20261209-chrome-local-file-upload.md). The MCP server reads them
// here: it runs as the AI app's own child, so it reads exactly what that app (Claude Code, Codex) may read already; the
// helper Chrome starts never opens a path. Each file must be a regular file (no folder, device, pipe or socket), all of
// them together at most CHROME_UPLOAD_MAX_BYTES (what the extension puts into a page in one call), each sent to the
// extension in `local.file` pieces under a random one-time ticket, then named by that ticket in the call.
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_LOCAL_FILE_CHUNK, CHROME_LOCAL_UPLOAD_MAX_FILES, CHROME_UPLOAD_MAX_BYTES } from '../../../shared/src/chrome-local'

export interface LocalUpload { path: string; name: string; size: number; sha256: string; ticket: string; bytes: Buffer }

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`

/** Windows' device names: a path part of that name (with any extension, trailing dots or spaces) is the device */
const WIN_DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?[. ]*$/i

/** A path as the AI gave it, made absolute: `~` is the person's home; a relative path is refused (the MCP server's
 * folder is not the one the AI works in). On Windows a full path is a drive's (`C:\`) or a share's (`\\server\share`);
 * device paths (`\\.\`, `\\?\`) and device names (CON, NUL, COM1, … with or without an extension) are refused before
 * anything is opened. Null: not usable. */
export function resolveUploadPath(raw: string, home = os.homedir(), platform: NodeJS.Platform = process.platform): string | null {
  const win = platform === 'win32'
  const P = win ? path.win32 : path.posix
  const p = raw.trim()
  if (!p || p.length > 4096 || p.includes('\0')) return null
  if (win && /^[\\/]{2}[.?][\\/]/.test(p)) return null
  const expanded = p === '~' ? home : (win ? /^~[\\/]/ : /^~\//).test(p) ? P.join(home, p.slice(2)) : p
  if (!P.isAbsolute(expanded)) return null
  // `\x` (the current drive's root) is no full path
  if (win && !/^([A-Za-z]:[\\/]|[\\/]{2}[^\\/.?])/.test(expanded)) return null
  const out = P.normalize(expanded)
  if (win && out.split(/[\\/]/).some((part) => WIN_DEVICE.test(part))) return null
  return out
}

/** Read the files of one call (an error: the sentence the AI hears; nothing is sent then). */
export async function readUploadFiles(paths: unknown, home = os.homedir(), max = CHROME_UPLOAD_MAX_BYTES): Promise<{ files: LocalUpload[] } | { error: string }> {
  if (!Array.isArray(paths) || !paths.length) return { error: 'file_upload needs `paths`: the absolute path of each file to attach (for example ["/Users/ann/Downloads/quote.pdf"] or ["~/Downloads/quote.pdf"]).' }
  if (paths.length > CHROME_LOCAL_UPLOAD_MAX_FILES) return { error: `At most ${CHROME_LOCAL_UPLOAD_MAX_FILES} files can be attached in one call; this call has ${paths.length}.` }
  const files: LocalUpload[] = []
  let total = 0
  for (const raw of paths) {
    if (typeof raw !== 'string') return { error: 'Each entry of `paths` must be a file path (text).' }
    const p = resolveUploadPath(raw, home)
    if (!p) return { error: `"${raw}" is not a full path of a file. Give the full path of the file (starting with ${process.platform === 'win32' ? 'a drive like C:\\ or ~\\; never a device name like CON or NUL' : '/ or ~/'}).` }
    // no wait on a pipe or a device: opened without blocking, then looked at
    let fh: fs.promises.FileHandle
    try {
      fh = await fs.promises.open(p, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0))
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') return { error: `There is no file at ${p}. Check the path (list the folder first) and try again.` }
      if (code === 'EISDIR') return { error: `${p} is a folder. Attach the files in it one by one (give each file's path).` }
      if (code === 'EACCES' || code === 'EPERM') return { error: `${p} cannot be read on this computer (no permission). Ask the user to attach it themselves, or to allow access.` }
      return { error: `${p} could not be opened (${code ?? 'error'}).` }
    }
    try {
      const st = await fh.stat()
      if (st.isDirectory()) return { error: `${p} is a folder. Attach the files in it one by one (give each file's path).` }
      if (!st.isFile()) return { error: `${p} is not a regular file (a device, pipe or socket); only files can be attached.` }
      total += st.size
      if (total > max) return { error: `These files are ${mb(total)} together${paths.length > 1 ? ' (counted up to this one)' : ''}; at most ${mb(max)} can be attached in one call in Chrome. Attach fewer or smaller files, or ask the user to attach them.` }
      // at most one byte past the size it says: a file that says 0 but streams on (/proc, /sys) is never read to its end
      const buf = Buffer.alloc(st.size + 1)
      let n = 0
      for (;;) {
        const { bytesRead } = await fh.read(buf, n, buf.length - n, n)
        if (!bytesRead) break
        n += bytesRead
        if (n === buf.length) break
      }
      if (n !== st.size) return { error: `${p} changed while it was read (or is not a plain file of a known size); nothing was attached.` }
      const bytes = buf.subarray(0, n)
      files.push({ path: p, name: path.basename(p), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ticket: randomBytes(32).toString('base64url'), bytes })
    } catch (e) {
      return { error: `${p} could not be read (${(e as NodeJS.ErrnoException).code ?? 'error'}).` }
    } finally {
      await fh.close().catch(() => {})
    }
  }
  return { files }
}

/** One file as the `local.file` pieces the helper relays to the extension (at least one, also for an empty file) */
export function fileFrames(f: Pick<LocalUpload, 'ticket' | 'bytes'>, chunk = CHROME_LOCAL_FILE_CHUNK): { type: 'local.file'; ticket: string; size: number; offset: number; data: string }[] {
  const out: { type: 'local.file'; ticket: string; size: number; offset: number; data: string }[] = []
  for (let offset = 0; offset === 0 || offset < f.bytes.length; offset += chunk) {
    out.push({ type: 'local.file', ticket: f.ticket, size: f.bytes.length, offset, data: f.bytes.subarray(offset, offset + chunk).toString('base64') })
  }
  return out
}
