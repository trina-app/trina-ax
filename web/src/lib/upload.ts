// Uploads (tab 4 "업로드와 오래 걸리는 작업"): small files in one multipart request, larger ones as a chunked
// upload session (8 MB chunks, sha256 checked by the server). A session survives a dropped connection and a page
// reload: it is remembered per file (name, size, mtime, target) and continues from the chunks the server already has.
import { createSHA256 } from 'hash-wasm'
import { t, translate } from '../i18n'
import { errorText } from './api'
import { UPLOADS_KEY } from './localData'
import { API, ApiError, SMALL_UPLOAD_MAX, UPLOAD_CHUNK_SIZE, UPLOAD_SESSION_MAX, type ApiClient, type UploadComplete, type UploadSession, type UploadTarget, type Locale } from '@mycel/shared/api'

/** Up to this size one request is enough; bigger files go chunked. */
export const SINGLE_REQUEST_MAX = 8 * 1024 * 1024
/** The browser counts sent bytes many times a second, and each report redraws what shows it: a new whole percent, at most
 * this often, is enough for a person. */
const REPORT_EVERY_MS = 250
/** Uploads on their way at a time, on the whole page: a small file, or one chunk of a large one. Each holds a copy in memory
 * until its request ends, and the file screen and a chat start all that was picked at once: 20 files of 8 MB took 684 MB in
 * WebKit's network process. A folder upload sends three at a time by itself and takes its places in the same line. */
const COPIES_AT_ONCE = 3
/** No byte out for this long: the upload goes on without its place, and the line moves. There is no time limit on a
 * request, so a stopped one would otherwise hold its place until the person removes it. */
const PLACE_IDLE_MS = 20_000

/** No byte can go out, so the upload waits for the connection before it tries again: at most this long, then it fails
 * (the row offers 다시 시도). QA TC-223: it gave up after about 15 s and stayed failed when the network came back. */
export const CONNECTION_WAIT_MS = 10 * 60_000
/** the longest pause between two tries while the connection is gone (the browser's `online` event ends it sooner) */
const CONNECTION_PAUSE_MAX_MS = 10_000

/** Large files (each an upload session on the server) on their way at a time, on the whole page; the others wait their
 * turn before anything of them is read. The server lets a person hold MAX_OPEN_SESSIONS (10) unfinished sessions:
 * eleven files of 10 MB dropped at once asked for eleven, the last ones were refused and failed. Three is also what
 * goes out at a time anyway (COPIES_AT_ONCE). A folder upload's large files wait in the same line. */
export const SESSIONS_AT_ONCE = 3

/** `loaded` and `total` count the file's own bytes, in every phase. `queued`: a large file waits for its turn behind
 * others (SESSIONS_AT_ONCE). `hashing`: its checksum is made, before any byte goes out. `waiting`: the connection is
 * gone and the upload goes on by itself when it is back (`loaded` stays what had gone out). */
export interface UploadProgress {
  phase: 'queued' | 'hashing' | 'uploading' | 'finishing' | 'waiting'
  loaded: number
  total: number
}

export type Running = { phase: UploadProgress['phase'] | null; loaded: number; total: number } | null | undefined

/** The whole percent of a running upload, or null when there is no number to show: nothing has gone out yet, the file
 * is being hashed (a percent of that would fall back to 0 when the bytes start), or the server is taking the last of
 * it. Never 100 while the upload runs: the answer can still take a while, and 100 would look stuck. */
export function uploadPercent(p: Running): number | null {
  if (p?.phase !== 'uploading' || !p.total) return null
  const pct = Math.floor((p.loaded / p.total) * 100)
  return pct > 0 ? Math.min(pct, 99) : null
}

/** The share of the bar: full while the server finishes, what had gone out while it waits for the connection. */
export function uploadBar(p: Running): number {
  if (p?.phase === 'finishing') return 100
  if (p?.phase === 'waiting') return p.total ? Math.min(99, Math.floor((p.loaded / p.total) * 100)) : 0
  return uploadPercent(p) ?? 0
}

/** What a running upload says beside its spinner. A large file says what happens before and after its bytes go out, so a
 * minute of checking a file of several GB, or the server putting it in place, does not look stuck. */
export function uploadLabel(p: Running, t: (key: 'files.preparing' | 'files.finishing' | 'files.waitingConnection' | 'files.waitingTurn' | 'files.checking') => string): string {
  if (p?.phase === 'finishing') return t('files.finishing')
  if (p?.phase === 'waiting') return t('files.waitingConnection')
  if (p?.phase === 'queued') return t('files.waitingTurn')
  if (p?.phase === 'hashing') return t('files.checking')
  const pct = uploadPercent(p)
  return pct === null ? t('files.preparing') : `${pct}%`
}

export interface UploadOptions {
  client: ApiClient
  onProgress?: (p: UploadProgress) => void
  signal?: AbortSignal
  /** where resumable sessions are remembered (default localStorage) */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  /** wait between retries (tests pass 0) */
  retryDelayMs?: number
  /** at least this long between reports of bytes on their way (tests pass 0) */
  reportEveryMs?: number
  /** how long an upload with no byte out keeps its place (tests pass less) */
  placeIdleMs?: number
  /** how long it waits for a lost connection before it fails (CONNECTION_WAIT_MS; tests pass less) */
  connectionWaitMs?: number
  singleRequestMax?: number
}

const STORE_KEY = UPLOADS_KEY
/** unfinished upload sessions remembered for resuming */
export const REMEMBER_MAX = 50

export function fingerprint(file: Pick<File, 'name' | 'size' | 'lastModified'>, target: UploadTarget): string {
  return JSON.stringify([file.name, file.size, file.lastModified, target])
}

function readStore(s: UploadOptions['storage']): Record<string, string> {
  try { return JSON.parse(s?.getItem(STORE_KEY) ?? '{}') as Record<string, string> } catch { return {} }
}
function writeStore(s: UploadOptions['storage'], v: Record<string, string>) {
  try {
    if (Object.keys(v).length) s?.setItem(STORE_KEY, JSON.stringify(v))
    else s?.removeItem(STORE_KEY)
  } catch { /* storage full / blocked: resume just won't survive a reload */ }
}

/** sha256 of a Blob, read in chunks (never the whole file in memory). */
export async function sha256Hex(blob: Blob, onProgress?: (done: number) => void, signal?: AbortSignal): Promise<string> {
  const h = await createSHA256()
  h.init()
  for (let off = 0; off < blob.size; off += UPLOAD_CHUNK_SIZE) {
    signal?.throwIfAborted()
    h.update(new Uint8Array(await blob.slice(off, off + UPLOAD_CHUNK_SIZE).arrayBuffer()))
    onProgress?.(Math.min(blob.size, off + UPLOAD_CHUNK_SIZE))
  }
  return h.digest('hex')
}

// 507 storage_full is an answer, not a server fault: a person must free space first, so it ends the file at once
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false
/** What fetch and lib/xhr.ts throw for a request that got no answer at all, in the browsers' own words: Chromium
 * "Failed to fetch", WebKit "Load failed" (and its "network connection was lost" / "appears to be offline"), Firefox
 * "NetworkError when attempting to fetch resource.", lib/xhr.ts "Network request failed". */
const NO_ANSWER = /^(failed to fetch|load failed|networkerror when attempting to fetch resource\.?|network request failed|the network connection was lost\.?|the internet connection appears to be offline\.?)$/i
/** No answer at all: one of those TypeErrors, or any TypeError while the browser says it is offline. Another TypeError
 * is a fault in the page ("x is not a function") and is not sent again, nor waited on for 10 minutes. */
export const noAnswer = (e: unknown) => e instanceof TypeError && (NO_ANSWER.test(e.message.trim()) || offline())
/** The browser could not read the file's bytes (a folder dropped as a file, a file moved or taken away since it was
 * picked, one the system does not let it read): a DOMException of the read, not a lost connection (TC-4483). */
export const unreadableFile = (e: unknown) => e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'NotReadableError' || e.name === 'SecurityError')
/** The words of a failed upload, the same on every screen: a file the browser could not read says so, never "could not
 * reach the team server" (no request went out; QA 12-11 saw that on the file screen). Anything else: errorText. */
export const uploadErrorText = (e: unknown, locale: Locale): string =>
  unreadableFile(e) ? translate(locale, 'composer.unreadable') : errorText(e, locale, translate(locale, 'error.network'))
// a file that cannot be read (a DOMException), an answer that is not what was asked for or a fault in the page is not made
// better by sending again
const retryable = (e: unknown) => noAnswer(e) || (e instanceof ApiError && ((e.status >= 500 && e.code !== 'storage_full') || e.code === 'rate_limited' || e.code === 'unavailable'))
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted', 'AbortError')) }, { once: true })
  })

/** The connection is gone, not refused: no answer at all (noAnswer), or the relay could not reach the team server (502,
 * 504). */
const connectionLost = (e: unknown) => noAnswer(e) || (e instanceof ApiError && (e.status === 502 || e.status === 504))

/** A pause of up to `ms` that the browser's `online` event ends at once. */
const untilOnline = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const win = typeof window === 'undefined' ? null : window
    const done = () => {
      clearTimeout(timer)
      win?.removeEventListener('online', done)
      signal?.removeEventListener('abort', stop)
      resolve()
    }
    const stop = () => {
      clearTimeout(timer)
      win?.removeEventListener('online', done)
      reject(signal?.reason ?? new DOMException('aborted', 'AbortError'))
    }
    const timer = setTimeout(done, ms)
    win?.addEventListener('online', done)
    signal?.addEventListener('abort', stop, { once: true })
  })

/**
 * `fn` again after a failure that may pass. A server error: 5 tries in all (1, 2, 4, 8 s between). A lost connection
 * (QA TC-223): the upload waits for it, a growing pause up to 10 s or until the browser is online again, and asks
 * nothing while the browser says it is offline, for up to `connectionWaitMs`; `waiting` is called while it waits.
 */
async function withRetry<T>(fn: () => Promise<T>, o: UploadOptions, waiting?: () => void, tries = 5): Promise<T> {
  let lostSince: number | null = null
  let pauses = 0
  for (let i = 0; ; ) {
    try {
      return await fn()
    } catch (e) {
      if (o.signal?.aborted || !retryable(e)) throw e
      if (connectionLost(e)) {
        lostSince ??= Date.now()
        const left = () => (o.connectionWaitMs ?? CONNECTION_WAIT_MS) - (Date.now() - lostSince!)
        if (left() <= 0) throw e
        waiting?.()
        const pause = Math.min(CONNECTION_PAUSE_MAX_MS, (o.retryDelayMs ?? 1000) * 2 ** pauses++)
        await untilOnline(Math.min(pause, left()), o.signal)
        while (offline() && left() > 0) await untilOnline(Math.min(CONNECTION_PAUSE_MAX_MS, left()), o.signal)
        continue
      }
      if (++i >= tries) throw e
      await sleep((o.retryDelayMs ?? 1000) * 2 ** (i - 1), o.signal)
    }
  }
}

/** One file to a target. Returns what the server made of it (file entry, attachment or transcription job). */
export async function uploadFile(file: File, target: UploadTarget, o: UploadOptions): Promise<UploadComplete> {
  const max = Math.min(o.singleRequestMax ?? SINGLE_REQUEST_MAX, SMALL_UPLOAD_MAX)
  if (file.size <= max) return uploadSmall(file, target, o)
  return uploadChunked(file, target, o)
}

/** Reports bytes on their way, sparingly (REPORT_EVERY_MS). A report of a new phase goes straight to o.onProgress. */
function sparingly(o: UploadOptions) {
  let at = 0
  let percent = -1
  return (p: UploadProgress) => {
    const now = Date.now()
    const pct = Math.floor((p.loaded / p.total) * 100)
    if (pct === percent || now - at < (o.reportEveryMs ?? REPORT_EVERY_MS)) return
    at = now
    percent = pct
    o.onProgress?.(p)
  }
}

let onTheirWay = 0
/** Uploads that gave their place back and still run. A slow line that reports late can look stopped, so this has a limit
 * too: with COPIES_AT_ONCE more, at most six copies are on their way, what a browser opens to one host anyway. */
let overtime = 0
const inLine: (() => void)[] = []

interface Place {
  /** bytes went out */
  moved(): void
  /** the upload or the chunk ended, whichever way */
  end(): void
}

function holdPlace(idleMs: number): Place {
  let held = true
  let timer: ReturnType<typeof setTimeout>
  const giveBack = () => {
    held = false
    // the next in line takes the place over as it is
    const next = inLine.shift()
    if (next) next()
    else onTheirWay--
  }
  const watch = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (overtime >= COPIES_AT_ONCE) return watch()
      overtime++
      giveBack()
    }, idleMs)
  }
  watch()
  return {
    moved: () => { if (held) watch() },
    end: () => {
      clearTimeout(timer)
      if (held) giveBack()
      else overtime--
    },
  }
}

/** A voice recording is in memory already, there is one at a time, and the person waits for it with the message box shut. */
const NO_PLACE: Place = { moved: () => {}, end: () => {} }

/** A place among COPIES_AT_ONCE, first come first served. A cancel leaves the line at once. */
async function takePlace(target: UploadTarget, o: UploadOptions): Promise<Place> {
  if (target.kind === 'transcribe') return NO_PLACE
  const { signal } = o
  signal?.throwIfAborted()
  if (onTheirWay < COPIES_AT_ONCE) onTheirWay++
  else {
    await new Promise<void>((resolve, reject) => {
      const turn = () => {
        signal?.removeEventListener('abort', leave)
        resolve()
      }
      const leave = () => {
        inLine.splice(inLine.indexOf(turn), 1)
        reject(signal!.reason)
      }
      inLine.push(turn)
      signal?.addEventListener('abort', leave, { once: true })
    })
  }
  return holdPlace(o.placeIdleMs ?? PLACE_IDLE_MS)
}

async function uploadSmall(file: File, target: UploadTarget, o: UploadOptions): Promise<UploadComplete> {
  const total = file.size
  const finishing = () => o.onProgress?.({ phase: 'finishing', loaded: total, total })
  o.onProgress?.({ phase: 'uploading', loaded: 0, total })
  // a file for a team folder is sent again after a lost connection: if the first one did arrive (its answer was lost),
  // the server keeps that one at its name and answers with it, no "(2)" (TeamFiles.placeUpload keepSame). An
  // attachment or a recording is sent once, as before: a second one would be a second attachment or transcription.
  if (target.kind !== 'path') return smallOnce(file, target, o, finishing, { now: false })
  const waiting = { now: false }
  // only a lost connection is waited for: a server error ends a small file at once, as before (one try)
  return withRetry(() => smallOnce(file, target, o, finishing, waiting), o, () => {
    waiting.now = true
    o.onProgress?.({ phase: 'waiting', loaded: 0, total })
  }, 1)
}

/** One try of a small upload, in a place of the line. `waiting.now`: the try after a wait for the connection, whose first
 * bytes out say so at once (not after a new whole percent). */
async function smallOnce(file: File, target: UploadTarget, o: UploadOptions, finishing: () => void, waiting: { now: boolean }): Promise<UploadComplete> {
  const total = file.size
  const place = await takePlace(target, o)
  try {
    // WebKit bug 319985: Safari and iOS from 26.5 can send a File with no bytes (Content-Length: 0), and a page under a
    // service worker is the reported case, as this app with web/pwa/sw.js is. A copy in memory goes out whole. In every
    // browser: all browsers on an iPhone are WebKit, a wrong guess from the user agent fails the whole upload, and only a
    // few copies exist at a time. A chunk of a larger file is copied too: a slice is still read from the disk by the network
    // process, which is where iOS refuses it.
    const body = new Blob([await file.arrayBuffer()], { type: file.type })
    o.signal?.throwIfAborted()
    const report = sparingly(o)
    // the last byte out is not the end: the server still stores the file and answers
    const onUploadProgress = o.onProgress && ((sent: number) => {
      place.moved()
      const back = waiting.now
      waiting.now = false
      if (sent >= 1) finishing()
      else if (back) o.onProgress?.({ phase: 'uploading', loaded: Math.round(sent * total), total })
      else report({ phase: 'uploading', loaded: Math.round(sent * total), total })
    })
    const request = { signal: o.signal, onUploadProgress }
    // the server refuses a part of another size before it stores it; this is for one that has no such check
    const kept = (size: number | null) => { if (size !== total) throw new ApiError(400, { code: 'validation', message: t('files.incompleteUpload') }) }
    let out: UploadComplete
    if (target.kind === 'path') {
      const slash = target.path.lastIndexOf('/')
      const folder = slash < 0 ? '' : target.path.slice(0, slash)
      const name = target.path.slice(slash + 1)
      const entry = await o.client.call(API.upload, { body: { fields: { folder, name, onExists: target.onExists, size: String(total) }, file: body, filename: name }, ...request })
      kept(entry.size)
      out = { kind: 'path', entry }
    } else if (target.kind === 'attachment') {
      const attachment = await o.client.call(API.uploadAttachment, { body: { fields: { chatId: target.chatId, name: target.name, size: String(total) }, file: body, filename: target.name }, ...request })
      // a picture kept with a chat shared with people is stored without its place and camera (smaller): the server says
      // how many bytes it received before that (QA TC-2023)
      kept(attachment.receivedSize ?? attachment.size)
      out = { kind: 'attachment', attachment }
    } else if (target.kind === 'room') {
      // a picture is stored without its place and camera (smaller), so the answer's size is not compared; the server
      // checks the part against `size` before it keeps it
      const file = await o.client.call(API.uploadRoomFile, { params: { id: target.roomId }, body: { fields: { name: target.name, size: String(total) }, file: body, filename: target.name }, ...request })
      out = { kind: 'room', file }
    } else {
      const { jobId } = await o.client.call(API.transcribe, { body: { fields: target.chatId ? { chatId: target.chatId } : {}, file: body, filename: target.name }, ...request })
      out = { kind: 'transcribe', jobId }
    }
    finishing()
    return out
  } finally {
    place.end()
  }
}

let sessionsOpen = 0
const sessionLine: (() => void)[] = []
/** A turn among SESSIONS_AT_ONCE, first come first served; the returned function gives it to the next. A cancel leaves
 * the line at once. A recording does not wait (one at a time, the person waits for it). */
async function takeSessionTurn(target: UploadTarget, total: number, o: UploadOptions): Promise<() => void> {
  if (target.kind === 'transcribe') return () => {}
  o.signal?.throwIfAborted()
  if (sessionsOpen < SESSIONS_AT_ONCE) sessionsOpen++
  else {
    o.onProgress?.({ phase: 'queued', loaded: 0, total })
    await new Promise<void>((resolve, reject) => {
      const turn = () => { o.signal?.removeEventListener('abort', leave); resolve() }
      const leave = () => { sessionLine.splice(sessionLine.indexOf(turn), 1); reject(o.signal!.reason) }
      sessionLine.push(turn)
      o.signal?.addEventListener('abort', leave, { once: true })
    })
  }
  let given = false
  return () => {
    if (given) return
    given = true
    // the next in line takes the turn over as it is
    const next = sessionLine.shift()
    if (next) next()
    else sessionsOpen--
  }
}

async function uploadChunked(file: File, target: UploadTarget, o: UploadOptions): Promise<UploadComplete> {
  const done = await takeSessionTurn(target, file.size, o)
  try { return await chunkedInTurn(file, target, o) } finally { done() }
}

async function chunkedInTurn(file: File, target: UploadTarget, o: UploadOptions): Promise<UploadComplete> {
  const storage = o.storage === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : o.storage
  const fp = fingerprint(file, target)
  const total = file.size
  o.onProgress?.({ phase: 'hashing', loaded: 0, total })
  const sha256 = await sha256Hex(file, (done) => o.onProgress?.({ phase: 'hashing', loaded: done, total }), o.signal)
  // the most bytes reported so far: a chunk sent again does not take the number back (or a folder's sum, which adds these)
  let shown = 0
  /** waiting for the connection (QA TC-223): the row says so, with the bytes that went out; the next bytes say so at once */
  let waitingNow = false
  const waiting = () => {
    waitingNow = true
    o.onProgress?.({ phase: 'waiting', loaded: shown, total })
  }

  // resume a session for the same file if the server still has it
  let session: UploadSession | null = null
  const known = readStore(storage)[fp]
  if (known) {
    try {
      // picked again while the connection is still gone: wait for it, or the chunks the server has would be lost
      const s = await withRetry(() => o.client.call(API.getUploadSession, { params: { id: known }, signal: o.signal }), o, waiting)
      if (s.sha256 === sha256 && s.size === total) session = s
    } catch { /* expired or gone: start over */ }
  }
  if (!session) {
    o.signal?.throwIfAborted()
    // the request is not cut off by a cancel: its answer is the only way to learn the session's id, and a session made
    // after the person took the file out would hold its disk room and one of their ten sessions with nobody to drop it
    session = await withRetry(() => { o.signal?.throwIfAborted(); return o.client.call(API.createUploadSession, { body: { target, size: total, sha256 } }) }, o, waiting)
    if (o.signal?.aborted) {
      void o.client.call(API.cancelUploadSession, { params: { id: session.id } }).catch(() => {})
      throw o.signal.reason ?? new DOMException('aborted', 'AbortError')
    }
    const store = { ...readStore(storage), [fp]: session.id }
    // sessions of uploads that were never finished pile up otherwise; the server drops them after a while anyway
    const keys = Object.keys(store)
    for (const k of keys.slice(0, Math.max(0, keys.length - REMEMBER_MAX))) delete store[k]
    writeStore(storage, store)
  }

  const id = session.id
  const size = session.chunkSize
  let received = new Set(session.received)
  const sentSoFar = (onItsWay = 0): UploadProgress => {
    shown = Math.max(shown, Math.min(total, received.size * size + onItsWay))
    return { phase: 'uploading', loaded: shown, total }
  }
  const report = sparingly(o)
  o.onProgress?.(sentSoFar())
  for (let n = 0; n < session.chunkCount; n++) {
    if (received.has(n)) continue
    o.signal?.throwIfAborted()
    const chunk = file.slice(n * size, Math.min(total, (n + 1) * size))
    const r = await withRetry(async () => {
      // a place for this try only: not between tries, and between chunks other files get their turn
      const place = await takePlace(target, o)
      try {
        const body = new Blob([await chunk.arrayBuffer()]) // why a copy: uploadSmall
        o.signal?.throwIfAborted()
        const onUploadProgress = o.onProgress && ((sent: number) => {
          place.moved()
          const p = sentSoFar(Math.round(sent * chunk.size))
          if (waitingNow) o.onProgress?.(p)
          else report(p)
          waitingNow = false
        })
        return await o.client.call(API.uploadChunk, { params: { id, n: String(n) }, body, signal: o.signal, onUploadProgress })
      } catch (e) {
        // after a network drop, ask what arrived before sending again
        if (!(e instanceof ApiError)) {
          const s = await o.client.call(API.getUploadSession, { params: { id }, signal: o.signal }).catch(() => null)
          if (s?.received.includes(n)) return { received: s.received }
        }
        throw e
      } finally {
        place.end()
      }
    }, o, waiting)
    waitingNow = false
    received = new Set(r.received)
    o.onProgress?.(sentSoFar())
  }
  o.onProgress?.({ phase: 'finishing', loaded: total, total })
  const done = await withRetry(() => o.client.call(API.completeUploadSession, { params: { id }, signal: o.signal }), o, () => o.onProgress?.({ phase: 'waiting', loaded: total, total }))
  const store = readStore(storage)
  delete store[fp]
  writeStore(storage, store)
  return done
}

/** Drop an unfinished session (the person cancelled). */
export async function cancelUpload(file: File, target: UploadTarget, client: ApiClient, storage: UploadOptions['storage'] = typeof localStorage === 'undefined' ? null : localStorage) {
  const store = readStore(storage)
  const id = store[fingerprint(file, target)]
  if (!id) return
  delete store[fingerprint(file, target)]
  writeStore(storage, store)
  await client.call(API.cancelUploadSession, { params: { id } }).catch(() => {})
}

/** Files over what the server takes (UPLOAD_SESSION_MAX): the message box refuses them at once, before a checksum of
 * a huge file is made; `tooBig` is the first of them (named in the message), `fit` the others. `max`: a guest's own
 * limit (lib/guests.ts myUploadMax). */
export function splitOversize<T extends { size: number }>(files: readonly T[], max = UPLOAD_SESSION_MAX): { fit: T[]; tooBig: T | undefined } {
  const tooBig = files.find((f) => f.size > max)
  return { fit: tooBig ? files.filter((f) => f.size <= max) : [...files], tooBig }
}
