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

const C = fs.constants

/** Open `file` (O_RDONLY or O_WRONLY|O_APPEND, maybe O_CREAT) as a regular file with one name: never through a link,
 * never waiting on a fifo (O_NONBLOCK), never a device. Throws (ELOOP, EINVAL "not a regular file") otherwise; the
 * caller closes the descriptor. The server's reads, cuts and appends of a run's output and logs, which the run account
 * may write (review of #951, HIGH B and MEDIUM D). */
export function openOwnFile(file: string, flags: number, mode = 0o640): number {
  const fd = fs.openSync(file, flags | C.O_NOFOLLOW | C.O_NONBLOCK, mode)
  let st: fs.Stats
  try { st = fs.fstatSync(fd) } catch (e) { fs.closeSync(fd); throw e }
  if (!st.isFile() || st.nlink !== 1) {
    fs.closeSync(fd)
    throw Object.assign(new Error(`${file} is not a regular file with one name`), { code: 'EINVAL' })
  }
  return fd
}

/** fs.rmSync(abs, { recursive: true, force: true }) for a folder another account may change while it goes (a run's
 * home, temp or helper folder): on Linux the tree is removed name by name through folders held open
 * (/proc/self/fd/<folder>/<name>), each entered with O_NOFOLLOW, so a folder swapped for a link meanwhile is removed
 * itself, never followed into the server's files. `from`: a folder above `abs` that no run may change (default: the
 * folder `abs` is in); the names between are entered the same way. Never throws. */
export function rmTreeHeld(abs: string, from: string = path.dirname(abs), platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'linux') { try { fs.rmSync(abs, { recursive: true, force: true }) } catch { /* gone */ } return }
  const rel = path.relative(from, abs)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return
  const names = rel.split(path.sep)
  let dir: number
  try { dir = fs.openSync(from, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW) } catch { return }
  try {
    for (const n of names.slice(0, -1)) {
      const next = fs.openSync(`/proc/self/fd/${dir}/${n}`, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW)
      fs.closeSync(dir)
      dir = next
    }
    removeIn(dir, names[names.length - 1]!, 0)
  } catch { /* a link or gone on the way: nothing below it is removed */ } finally { try { fs.closeSync(dir) } catch {} }
}
function removeIn(dir: number, name: string, depth: number): void {
  const at = `/proc/self/fd/${dir}/${name}`
  let st: fs.Stats
  try { st = fs.lstatSync(at) } catch { return }
  if (st.isDirectory() && depth < 256) {
    let child = -1
    try { child = fs.openSync(at, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW) } catch { /* a link or a file now: the entry itself goes */ }
    if (child >= 0) {
      try { for (const n of fs.readdirSync(`/proc/self/fd/${child}`)) removeIn(child, n, depth + 1) } catch { /* what is left stays */ } finally { fs.closeSync(child) }
      try { fs.rmdirSync(at) } catch { /* not empty (made meanwhile) or held: the next sweep */ }
      return
    }
  }
  try { fs.unlinkSync(at) } catch { /* gone */ }
}
