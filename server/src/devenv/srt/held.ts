// What the server reads or reaches in a folder another account controls: a preview helper's devenv/rt/<id>, which root
// hands to the dev environment's run account for the run (mycel-ctl devenv-acl, docs/decisions/20261202-devenv-run-account.md).
// A run of that account that escapes srt may put a link there in place of the helper's output file or socket, to a
// secret or a socket of the server account: these never follow it (security review of #951, HIGH 1).
import fs from 'node:fs'
import path from 'node:path'

/** Linux's O_PATH (not in node's constants): a descriptor of the entry itself, no read or write needed */
const O_PATH = 0o10000000

/** The first `max` bytes of `file` as text: a regular file with one name only, never through a link (O_NOFOLLOW), never
 * waiting on a fifo. '' when it is anything else or not there. */
export function readOwnText(file: string, max: number): string {
  let fd: number
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK) } catch { return '' }
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.nlink !== 1) return ''
    const buf = Buffer.alloc(max)
    const n = fs.readSync(fd, buf, 0, max, 0)
    return buf.subarray(0, n).toString('utf8')
  } catch { return '' } finally { fs.closeSync(fd) }
}

/** A unix socket to connect to, held by its own inode: on Linux an O_PATH descriptor of the socket entry itself (a link
 * there is refused: O_NOFOLLOW gives the link, not a socket), which must belong to the account that owns its folder (the
 * run account in a helper's folder, the server in devenv/run), and the path /proc/self/fd/N that reaches exactly that
 * socket. Null when it is not such a socket. close() after the connection is made. Elsewhere the path as it is. */
export function heldSocket(socket: string, platform: NodeJS.Platform = process.platform): { path: string; close(): void } | null {
  if (platform !== 'linux') return { path: socket, close() {} }
  let fd: number
  try { fd = fs.openSync(socket, O_PATH | fs.constants.O_NOFOLLOW) } catch { return null }
  let ok = false
  try {
    const st = fs.fstatSync(fd), dir = fs.lstatSync(path.dirname(socket))
    ok = st.isSocket() && dir.isDirectory() && st.uid === dir.uid
  } catch { ok = false }
  if (!ok) { try { fs.closeSync(fd) } catch {} return null }
  return { path: `/proc/self/fd/${fd}`, close: () => { try { fs.closeSync(fd) } catch {} } }
}
