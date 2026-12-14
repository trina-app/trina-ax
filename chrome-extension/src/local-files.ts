// Files of this computer on their way to a file_upload call of the person's own AI app (docs/decisions/
// 20261209-chrome-local-file-upload.md). The local helper relays them in `local.file` pieces (Chrome takes at most 1 MB
// per message from a helper); each ticket's pieces are put together here, in order, and the call that names the ticket
// takes the whole file once (tools.ts upload(), which checks its size and sha256 like a team file's). Kept in memory
// only, a few at a time, for a short while: a ticket nobody took goes. No chrome API here (tests/unit).
import { CHROME_LOCAL_CALL_MS, CHROME_UPLOAD_MAX_BYTES } from '../../shared/src/chrome-local'

/** a staged file nobody took within this long goes: longer than the whole call it belongs to (which may wait for
 * several site questions of CHROME_LOCAL_ASK_MS each) and a minute more */
export const LOCAL_FILE_MS = CHROME_LOCAL_CALL_MS + 60_000
/** how often the staged files are looked at while any is kept (an abandoned one leaves memory without a next upload) */
export const LOCAL_FILE_SWEEP_MS = 30_000
/** at most this many tickets at once (a call has up to 20 files; several sessions may send at once) */
export const LOCAL_FILES_MAX = 40
/** at most this many bytes staged at once, all tickets together */
export const LOCAL_FILES_MAX_BYTES = 2 * CHROME_UPLOAD_MAX_BYTES

interface Staged { size: number; got: number; bytes: Uint8Array; at: number }
const staged = new Map<string, Staged>()

let timer: ReturnType<typeof setInterval> | undefined

const stagedBytes = () => [...staged.values()].reduce((n, s) => n + s.size, 0)

/** expired files go; the timer runs only while something is kept */
export function sweepLocalFiles(now = Date.now()): void {
  for (const [k, s] of staged) if (now - s.at > LOCAL_FILE_MS) staged.delete(k)
  if (!staged.size && timer !== undefined) { clearInterval(timer); timer = undefined }
}
const sweep = sweepLocalFiles
function watch() {
  if (timer === undefined && staged.size) timer = setInterval(() => sweepLocalFiles(), LOCAL_FILE_SWEEP_MS)
}

function fromB64(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** One piece in (already checked against LocalHostFrame). A piece out of order, past the size, or over the caps drops
 * the ticket: its call then says the file did not arrive. */
export function putLocalFile(f: { ticket: string; size: number; offset: number; data: string }, now = Date.now()): void {
  sweep(now)
  let s = staged.get(f.ticket)
  if (f.offset === 0 && !s) {
    if (f.size > CHROME_UPLOAD_MAX_BYTES) return
    // the oldest go first when the caps are reached
    while (staged.size && (staged.size >= LOCAL_FILES_MAX || stagedBytes() + f.size > LOCAL_FILES_MAX_BYTES)) staged.delete(staged.keys().next().value!)
    s = { size: f.size, got: 0, bytes: new Uint8Array(f.size), at: now }
    staged.set(f.ticket, s)
  }
  if (!s) return
  const part = fromB64(f.data)
  if (!part || f.size !== s.size || f.offset !== s.got || s.got + part.length > s.size) { staged.delete(f.ticket); return }
  s.bytes.set(part, s.got)
  s.got += part.length
  s.at = now
  watch()
}

/** The whole file of a ticket, once (null: it never came, came only in part, or went) */
export function takeLocalFile(ticket: string, now = Date.now()): Uint8Array | null {
  sweep(now)
  const s = staged.get(ticket)
  staged.delete(ticket)
  sweep(now)
  return s && s.got === s.size ? s.bytes : null
}

/** the session that sent these closed (the helper says so): they go now */
export function forgetLocalFiles(tickets: readonly string[]): void {
  for (const t of tickets) staged.delete(t)
  sweep(Date.now())
}

/** the helper went away: nothing it sent stays */
export function dropLocalFiles(): void {
  staged.clear()
  sweep(Date.now())
}

/** for tests */
export const localFilesStaged = () => staged.size
export const localFilesWatched = () => timer !== undefined
