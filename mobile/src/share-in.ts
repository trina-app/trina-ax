// share-in-v1: what the person shared to the app from another app's share sheet (src/protocol.ts SHARE_IN_CAPABILITY,
// docs/decisions/20261130-share-into-trina.md). Pure: no native imports (the phone's side is src/share-in-io.ts), so the
// tests run it without Expo. The page never gets a path or a URL: only names, types, sizes, the text and the bytes.
import { base64Size, MAX_FILE_BYTES, MAX_PICK_BYTES, MAX_PICK_FILES, MAX_SHARE_TEXT, pickChunkLength, safeFileName, SHARE_KEEP_MS, sharedMime, TRANSFER_IDLE_MS, type PickedFile } from './protocol'

/** One item another app shared, as expo-sharing gives it (SharePayload): a text or a link (`value` is the text), or a
 * file (`value` is a uri the app may read: Android's content://, the iPhone's copy in the App Group). */
export interface SharedItem { value: string; shareType: string; mimeType?: string | null }
export interface ShareIO {
  /** What the phone holds for the app now; [] when nothing. */
  payloads(): SharedItem[]
  /** The phone forgets it (a second look finds nothing). */
  forget(): void
  /** The shared file's name and size as the phone tells them; null when it is not a shared file the app may read
   * (Android: anything but another app's content:// file; the iPhone: anything outside the App Group), never read then. */
  stat(uri: string): Promise<{ name: string | null; size: number } | null>
  /** Copies it into the app's own cache as `name` (a name made safe here), refusing past `max` bytes; the copy's uri
   * and its size on disk. */
  copy(uri: string, name: string, max: number): Promise<{ uri: string; size: number }>
  /** The original goes when it is the app's own (the iPhone extension's copy in the App Group); else nothing. */
  release(uri: string): Promise<void>
  /** `length` bytes at `offset` of the app's copy, as base64. */
  read(uri: string, offset: number, length: number): Promise<string>
  /** Deletes the app's copy. */
  remove(uri: string): Promise<void>
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp',
  'image/bmp': 'bmp', 'image/tiff': 'tiff', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/x-m4v': 'm4v',
  'video/quicktime': 'mov', 'video/3gpp': '3gp', 'video/webm': 'webm', 'application/pdf': 'pdf', 'text/plain': 'txt',
  'text/csv': 'csv', 'application/zip': 'zip', 'application/json': 'json', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'application/msword': 'doc', 'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt', 'application/x-hwp': 'hwp', 'application/haansofthwp': 'hwp', 'application/vnd.hancom.hwpx': 'hwpx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}
const extensionOf = (s: string) => /\.([A-Za-z0-9]{1,5})$/.exec(s)?.[1]?.toLowerCase()

/** A shared file's type: what the phone says when it is a `type/subtype`, else none (a plain file). */
export const sharedType = (said: string | null | undefined): string => {
  const m = said?.toLowerCase().split(';')[0]?.trim()
  return m && sharedMime(m) && m !== '*/*' && !m.endsWith('/*') ? m : 'application/octet-stream'
}

/** A safe name for a shared file (what safeFileName keeps as it is): the sharing app's name without a folder, its own
 * extension kept, or the type's when it has none; shortened before the extension. No name: photo-1.jpg, file-2.pdf. */
export function sharedName(name: string | null | undefined, mime: string, index: number): string {
  const kind = mime.startsWith('image/') ? 'photo' : mime.startsWith('video/') ? 'video' : 'file'
  const want = EXTENSIONS[mime]
  const fallback = `${kind}-${index + 1}${want ? `.${want}` : ''}`
  // only the last part of a path: a name like "../x" or "a/b.pdf" never names a folder
  const given = (name ?? '').normalize('NFC').split(/[\\/]/).pop()!.trim()
  const ext = extensionOf(given)
  const tail = ext ? `.${ext}` : want ? `.${want}` : ''
  const stem = (ext ? given.slice(0, -(ext.length + 1)) : given)
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/^\.+/, '')
    .slice(0, 120 - tail.length)
    .replace(/[\uD800-\uDBFF]$/, '').replace(/[. ]+$/, '')
  if (!stem) return fallback
  const out = `${stem}${tail}`
  return safeFileName(out) === out ? out : fallback
}

/** A file path of a `file://` address or a plain path: decoded, and with the iPhone's "/private" in front of
 * "/var" taken off. The iPhone names the App Group both ways: FileManager (the share extension's copy, the address it
 * hands over) says file:///private/var/mobile/…, while expo-file-system's Paths.appleSharedContainers standardizes it
 * to /var/mobile/… (URL.standardizedFileURL drops "/private"). Compared as is, no shared file was ever in the App
 * Group on a real iPhone, so every picture was left out and only the text went (2026-12-14). The simulator's paths
 * have no "/private", which is why it never showed there. Null: not a file address. */
export function filePath(uri: string): string | null {
  let p = uri
  if (/^file:/i.test(p)) {
    const host = /^file:\/\/([^/]*)/i.exec(p)?.[1]
    if (host && host.toLowerCase() !== 'localhost') return null
    p = p.replace(/^file:(\/\/[^/]*)?/i, '')
    // an encoded "/", "\\" or NUL would become a folder step (or "..") only when the file is opened
    if (/%(2f|5c|00)/i.test(p)) return null
    try { p = decodeURI(p) } catch { return null }
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(p)) return null
  if (!p.startsWith('/') || p.includes('\\') || p.includes('\u0000') || p.split('/').some(part => part === '..' || part === '.')) return null
  return p.replace(/^\/private(?=\/var\/)/, '').replace(/\/+$/, '')
}
/** Whether `uri` is a file inside one of `dirs` (file addresses or paths), compared as filePath does: a folder's own
 * address is not a file in it, and "/a/bc" is not in "/a/b". */
export function inFolders(uri: string, dirs: readonly string[]): boolean {
  const p = filePath(uri)
  if (!p) return false
  return dirs.some(d => { const dir = filePath(d); return !!dir && p.startsWith(`${dir}/`) })
}

/** Android: the text or link that came with shared files (ShareName.sharedText: expo-sharing reads EXTRA_TEXT only
 * for a share of text alone, so a picture shared with its link arrived without it), added as a text of the share.
 * Not twice: a text the share already has stays one. */
export function withSharedText(items: readonly SharedItem[], text: unknown): SharedItem[] {
  const t = typeof text === 'string' ? text.trim() : ''
  if (!t || items.some(it => (it?.shareType === 'text' || it?.shareType === 'url') && typeof it.value === 'string' && it.value.trim() === t)) return [...items]
  return [{ value: t, shareType: 'text', mimeType: 'text/plain' }, ...items]
}

/** The texts and links of a share, one per line, at most MAX_SHARE_TEXT; and its files. */
export function splitShare(items: readonly SharedItem[]): { text: string | null; files: { uri: string; mime: string }[] } {
  const texts: string[] = [], files: { uri: string; mime: string }[] = []
  for (const it of items) {
    if (!it || typeof it.value !== 'string' || !it.value.trim()) continue
    if (it.shareType === 'text' || it.shareType === 'url') texts.push(it.value.trim())
    else files.push({ uri: it.value, mime: sharedType(it.mimeType) })
  }
  const joined = texts.join('\n').slice(0, MAX_SHARE_TEXT).replace(/[\uD800-\uDBFF]$/, '').trim()
  return { text: joined || null, files }
}

type Owner = { id: string; generation: number; nonce: string }
interface Held { id: string; files: (PickedFile & { uri: string })[]; tooBig: string[]; text: string | null; at: number }
interface Reader extends Owner { seq: number; index: number; offset: number; reading: boolean; timer: ReturnType<typeof setTimeout> | null }
export interface ShareTake { files: PickedFile[]; tooBig: string[]; text?: string; shareId?: string }

/** One share at a time: a newer one replaces it (its copies go). The page that takes it reads its bytes in order, one
 * chunk at a time, each exactly as long as the file says; anything else, or 60 seconds without a chunk, lets it go (the
 * share stays for the next take). `done` deletes the copies. A fence (navigation, session reset, team change) only lets
 * the reader go: the share waits for the next signed-in page, at most SHARE_KEEP_MS (a team change too: the page of the
 * team chosen takes it). */
export class ShareInbox {
  private held: Held | null = null
  private reader: Reader | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private listeners = new Set<() => void>()
  private count = 0
  private expiry: ReturnType<typeof setTimeout> | null = null
  constructor(private io: ShareIO, private now: () => number = Date.now, private idle = TRANSFER_IDLE_MS, private keep = SHARE_KEEP_MS) {}
  /** Called when a new share came (the page is told). */
  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  /** A share waits for a page. */
  get waiting(): boolean { this.expire(); return !!this.held }
  /** Takes what the phone holds now into the app's copies; true when a new share came. One at a time. */
  ingest(): Promise<boolean> {
    const run = this.queue.then(() => this.ingestNow(), () => this.ingestNow())
    this.queue = run.catch(() => {})
    return run
  }
  private async ingestNow(): Promise<boolean> {
    let items: SharedItem[]
    try { items = this.io.payloads() } catch { return false }
    if (!Array.isArray(items) || !items.length) return false
    // forgotten first: the next look (a foreground, the share link) does not take the same again
    try { this.io.forget() } catch { /* it is replaced by the next share anyway */ }
    const { text, files } = splitShare(items)
    const kept: Held['files'] = [], tooBig: string[] = []
    let total = 0
    for (const [i, f] of files.entries()) {
      const stat = await this.io.stat(f.uri).catch(() => null)
      const name = sharedName(stat?.name, f.mime, i)
      const said = stat && Number.isSafeInteger(stat.size) && stat.size > 0 ? stat.size : 0
      if (!stat || kept.length >= MAX_PICK_FILES || said > MAX_FILE_BYTES || total + said > MAX_PICK_BYTES) {
        if (tooBig.length < MAX_PICK_FILES) tooBig.push(name)
        await this.io.release(f.uri).catch(() => {})
        continue
      }
      let copy: { uri: string; size: number } | null = null
      try { copy = await this.io.copy(f.uri, name, Math.min(MAX_FILE_BYTES, MAX_PICK_BYTES - total)) } catch { copy = null }
      await this.io.release(f.uri).catch(() => {})
      // the copy is what counts (a phone may tell no size, or a wrong one)
      if (!copy || !Number.isSafeInteger(copy.size) || copy.size < 1 || copy.size > MAX_FILE_BYTES || total + copy.size > MAX_PICK_BYTES) {
        if (copy) await this.io.remove(copy.uri).catch(() => {})
        if (tooBig.length < MAX_PICK_FILES) tooBig.push(name)
        continue
      }
      total += copy.size
      kept.push({ name, mime: f.mime, size: copy.size, uri: copy.uri })
    }
    if (!kept.length && !text && !tooBig.length) return false
    await this.drop()
    this.held = { id: `share-${++this.count}-${this.now().toString(36)}`, files: kept, tooBig, text, at: this.now() }
    // its copies go when no page took it in time, also while no page asks
    if (this.expiry) clearTimeout(this.expiry)
    this.expiry = setTimeout(() => this.expire(), this.keep + 1000)
    ;(this.expiry as { unref?: () => void }).unref?.()
    for (const fn of this.listeners) { try { fn() } catch { /* a listener's failure is its own */ } }
    return true
  }
  private expire() { if (this.held && this.now() - this.held.at > this.keep) void this.drop() }
  private letGo() {
    const r = this.reader
    if (r?.timer) clearTimeout(r.timer)
    this.reader = null
  }
  private touch(r: Reader) {
    if (r.timer) clearTimeout(r.timer)
    r.timer = setTimeout(() => { if (this.reader === r) this.letGo() }, this.idle)
  }
  private mine(m: Owner): Reader {
    const r = this.reader
    if (!r || r.id !== m.id || r.generation !== m.generation || r.nonce !== m.nonce) throw new Error('share_missing')
    return r
  }
  /** What waits, for the page that asks (the envelope id names its read); nothing: empty lists. */
  take(m: Owner): ShareTake {
    this.expire()
    this.letGo()
    const h = this.held
    if (!h) return { files: [], tooBig: [] }
    const r: Reader = { id: m.id, generation: m.generation, nonce: m.nonce, seq: 0, index: 0, offset: 0, reading: false, timer: null }
    this.reader = r; this.touch(r)
    return { files: h.files.map(({ name, mime, size }) => ({ name, mime, size })), tooBig: [...h.tooBig], ...(h.text ? { text: h.text } : {}), shareId: h.id }
  }
  /** The next chunk, base64: exactly `pickChunkLength(size, offset)` bytes of file `index`. */
  async chunk(m: Owner & { seq: number; index: number; offset: number }): Promise<string> {
    const r = this.mine(m), h = this.held
    const file = h?.files[r.index]
    if (r.reading || !h || !file || m.seq !== r.seq || m.index !== r.index || m.offset !== r.offset) { this.letGo(); throw new Error('share_sequence') }
    const length = pickChunkLength(file.size, r.offset)
    r.reading = true; this.touch(r)
    try {
      const b64 = await this.io.read(file.uri, r.offset, length)
      if (this.reader !== r || this.held !== h) throw new Error('share_cancelled')
      // the copy changed under the app: no short or long chunk reaches the page
      if (base64Size(b64) !== length) throw new Error('share_size')
      r.seq++; r.offset += length
      if (r.offset >= file.size) { r.index++; r.offset = 0 }
      return b64
    } catch (error) {
      if (this.reader === r) this.letGo()
      throw error
    } finally { r.reading = false }
  }
  /** The person sent it, asked about it or put it away (the page names the share it took): its copies go. A newer share
   * than that one stays. By the share's id, not the read's envelope: a session reset in between (a sign-in) does not
   * keep a share the person already handled. */
  async done(id: string): Promise<void> { if (this.held?.id === id) await this.drop() }
  /** A fence: the page that was reading lets go; the share waits for the next one. */
  fence(): void { this.letGo() }
  /** Every copy goes (a newer share, or expired). Not at a sign-out: the share is the phone's, not a session's (one
   * made while signed out waits for the sign-in), and the person chooses where it goes. */
  async drop(): Promise<void> {
    this.letGo()
    const h = this.held
    this.held = null
    for (const f of h?.files ?? []) await this.io.remove(f.uri).catch(() => {})
  }
}
