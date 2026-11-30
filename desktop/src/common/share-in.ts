// What another Mac app shared to this one through the share menu (Share → <app> in Finder, Photos, Safari;
// docs/decisions/20261130-mac-share-extension.md). The Share extension (desktop/native/share-extension) copies what came
// into the App Group container it shares with the app, under share-in/<id>/: the files named 0, 1, 2… (never the
// sharing app's name on disk) and share.json, written last, naming them; then it opens `<scheme>://share-in?id=<id>`.
// This app moves that folder into its own data folder (the extension cannot reach it there), checks it again (the
// manifest's shape, regular files only, the sizes as they are on disk, the phone's limits) and keeps one share (a newer
// one replaces it) for 30 minutes, until the team page takes it (mycelDesktop.shareIn, the same sheet the phone shows:
// web/src/store/shareIn.ts) and says it is done. The names the page sees are made safe here. Nothing is sent anywhere
// until the person chooses on the page. Pure file work, no Electron: tests/unit/desktop-share-in.test.ts.
import { constants, promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { PRODUCT } from '@mycel/shared/product'
import { DESKTOP_APP_ID } from './app-id'

/** The phone's limits (mobile/src/protocol.ts MAX_PICK_FILES, MAX_FILE_BYTES, MAX_PICK_BYTES, MAX_SHARE_TEXT,
 * SHARE_KEEP_MS), also the extension's (ShareViewController.swift). */
export const SHARE_LIMITS = { files: 20, fileBytes: 50 * 1024 * 1024, totalBytes: 200 * 1024 * 1024, textChars: 4000, keepMs: 30 * 60_000 } as const
/** The Developer ID team that signs the dmg (electron-builder.devid.config.ts): the App Group must carry its id first,
 * which on macOS needs no provisioning profile. */
export const MAC_TEAM_ID = 'YWW96288YY'
const MANIFEST_MAX_BYTES = 256 * 1024

/** What desktop/native/share-extension/build.sh builds the extension with: the same values the app reads here. */
export function macShareExtension() {
  return { group: `${MAC_TEAM_ID}.${DESKTOP_APP_ID}`, scheme: PRODUCT.linkScheme, bundleId: `${DESKTOP_APP_ID}.share`, displayName: PRODUCT.displayName, executable: 'ShareExtension' }
}
/** Contents/PlugIns/<extension>.appex of the app whose program is `execPath` (…/Contents/MacOS/<name>): only an app that
 * carries the extension (the dmg) looks at the App Group, so no other build touches another app's data. */
export const macShareExtensionPath = (execPath: string): string => join(execPath, '..', '..', 'PlugIns', `${macShareExtension().executable}.appex`)
/** The App Group container (~/Library/Group Containers/<group>) */
export const macShareGroupDir = (home: string): string => join(home, 'Library', 'Group Containers', macShareExtension().group)

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** The share's id from exactly `<scheme>://share-in?id=<uuid>` (the extension's link), else null: any web page can open
 * a link of the scheme, so it names nothing but an id; what it names must already be in the group container. */
export function shareLinkId(url: unknown, scheme: string = PRODUCT.linkScheme): string | null {
  if (typeof url !== 'string' || url.length > 200) return null
  const prefix = `${scheme.toLowerCase()}://share-in?id=`
  if (!url.toLowerCase().startsWith(prefix)) return null
  const id = url.slice(prefix.length)
  return ID.test(id) ? id : null
}

/** the phone app's file names (mobile/src/protocol.ts safeFileName): no path parts, no control characters */
export function safeShareName(name: string): string {
  const safe = name.slice(0, 1024).normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 120)
  return safe || 'file'
}
const MIME = /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,99}$/i
const safeType = (t: string): string => (t.length <= 200 && MIME.test(t) ? t.toLowerCase() : 'application/octet-stream')
/** the shared text and links: at most the phone's length, no half of a character pair at the end */
const cutText = (t: string | null | undefined): string | null => {
  const s = (t ?? '').slice(0, SHARE_LIMITS.textChars).replace(/[\uD800-\uDBFF]$/, '').trim()
  return s || null
}

// strings are cut, not refused (the extension counts characters, this counts UTF-16 units; the manifest's own size is
// bounded by MANIFEST_MAX_BYTES): a long name never loses the whole share
const Manifest = z.object({
  v: z.literal(1),
  id: z.string(),
  createdAt: z.number(),
  files: z.array(z.object({ name: z.string(), type: z.string(), size: z.number().int().nonnegative() })).max(SHARE_LIMITS.files),
  text: z.string().nullish(),
  leftOut: z.array(z.string()).max(200),
})

export interface SharedFileIn { name: string; type: string; bytes: Uint8Array }
/** what the team page gets (shared/src/desktop-bridge.ts DesktopSharedIn) */
export interface ShareTakeIn { shareId: string; files: SharedFileIn[]; text: string | null; leftOut: string[] }
interface Held { id: string; dir: string; files: { name: string; type: string; size: number; file: string }[]; text: string | null; leftOut: string[]; at: number }

export class ShareInbox {
  private held: Held | null = null
  private readonly now: () => number
  /** `groupDir`: the App Group container (macShareGroupDir); `dataDir`: this app's own folder for it (userData/share-in) */
  constructor(private readonly o: { groupDir: string; dataDir: string; now?: () => number }) {
    this.now = o.now ?? Date.now
  }

  /** At the app's start: copies an earlier run kept are gone (a share is the computer's for 30 minutes, not a run's:
   * the extension's folder of one that came while the app was closed is still there and comes in by its link). */
  async start(): Promise<void> {
    await fs.rm(this.o.dataDir, { recursive: true, force: true }).catch(() => {})
    await this.cleanGroup()
  }

  private queue: Promise<unknown> = Promise.resolve()
  /** The share the extension's link named comes in: true when there is something to show (it replaced the one before).
   * One at a time, in the order the links came. */
  receive(id: string): Promise<boolean> {
    const run = this.queue.then(() => this.receiveNow(id))
    this.queue = run.catch(() => {})
    return run.catch(() => false)
  }

  private async receiveNow(id: string): Promise<boolean> {
    if (!ID.test(id)) return false
    // the same link twice (a second start forwarded it too): the one held stays
    if (this.held?.id === id) return true
    const src = join(this.o.groupDir, 'share-in', id)
    const dst = join(this.o.dataDir, id)
    try {
      const st = await fs.lstat(src)
      if (!st.isDirectory()) return false
    } catch {
      return false
    }
    await fs.mkdir(this.o.dataDir, { recursive: true, mode: 0o700 })
    await fs.rm(dst, { recursive: true, force: true })
    try {
      await fs.rename(src, dst)
      // the folder could have been swapped for a link between the look above and the move
      if (!(await fs.lstat(dst)).isDirectory()) throw new Error('not a folder')
    } catch {
      await fs.rm(src, { recursive: true, force: true }).catch(() => {})
      await fs.rm(dst, { recursive: true, force: true }).catch(() => {})
      return false
    }
    const held = await this.check(id, dst).catch(() => null)
    if (!held) {
      await fs.rm(dst, { recursive: true, force: true }).catch(() => {})
      return false
    }
    const old = this.held
    this.held = held
    if (old) await fs.rm(old.dir, { recursive: true, force: true }).catch(() => {})
    void this.cleanGroup()
    return true
  }

  /** the folder as it is in this app's own data folder: the manifest, then each file as it is on disk */
  private async check(id: string, dir: string): Promise<Held | null> {
    const raw = await readRegular(join(dir, 'share.json'), MANIFEST_MAX_BYTES)
    if (!raw) return null
    let parsed: unknown
    try { parsed = JSON.parse(Buffer.from(raw).toString('utf8')) } catch { return null }
    const m = Manifest.safeParse(parsed)
    if (!m.success || m.data.id !== id) return null
    const files: Held['files'] = []
    const leftOut = m.data.leftOut.map(safeShareName)
    let total = 0
    for (const [i, f] of m.data.files.entries()) {
      const name = safeShareName(f.name)
      const file = join(dir, String(i))
      let size = -1
      try {
        const st = await fs.lstat(file)
        if (st.isFile()) size = st.size
      } catch {}
      if (size < 0 || size > SHARE_LIMITS.fileBytes || total + size > SHARE_LIMITS.totalBytes) {
        leftOut.push(name)
        continue
      }
      total += size
      files.push({ name, type: safeType(f.type), size, file })
    }
    const text = cutText(m.data.text)
    if (!files.length && !text && !leftOut.length) return null
    return { id, dir, files, text, leftOut, at: this.now() }
  }

  /** What waits, read whole for the team page; null when nothing does (or it is older than 30 minutes: then it is
   * gone). A file that changed or went meanwhile is named as left out. */
  take(): Promise<ShareTakeIn | null> {
    // after any share coming in now: never the one it replaces, read half-way
    const run = this.queue.then(() => this.takeNow())
    this.queue = run.catch(() => {})
    return run.catch(() => null)
  }

  private async takeNow(): Promise<ShareTakeIn | null> {
    const h = this.held
    if (!h) return null
    if (this.now() - h.at > SHARE_LIMITS.keepMs) {
      this.held = null
      await fs.rm(h.dir, { recursive: true, force: true }).catch(() => {})
      return null
    }
    const files: SharedFileIn[] = []
    const leftOut = [...h.leftOut]
    for (const f of h.files) {
      const bytes = await readRegular(f.file, f.size)
      if (bytes && bytes.byteLength === f.size) files.push({ name: f.name, type: f.type, bytes })
      else leftOut.push(f.name)
    }
    return { shareId: h.id, files, text: h.text, leftOut }
  }

  /** The person sent it, asked about it or put it away: its copies go. Another id (an older share): nothing. */
  async done(id: string): Promise<void> {
    const h = this.held
    if (!h || h.id !== id) return
    this.held = null
    await fs.rm(h.dir, { recursive: true, force: true }).catch(() => {})
  }

  /** the id of the share held now (tests, logs) */
  heldId(): string | null {
    return this.held?.id ?? null
  }

  /** shares in the group container older than 30 minutes that no link brought in (the extension cleans them too) */
  private async cleanGroup(): Promise<void> {
    const root = join(this.o.groupDir, 'share-in')
    let names: string[]
    try { names = await fs.readdir(root) } catch { return }
    for (const n of names) {
      const p = join(root, n)
      try {
        const st = await fs.lstat(p)
        if (this.now() - st.mtimeMs > SHARE_LIMITS.keepMs) await fs.rm(p, { recursive: true, force: true })
      } catch {}
    }
  }
}

/** a regular file's bytes, never through a link, at most `max` bytes (null: not a regular file, larger, or unreadable) */
async function readRegular(path: string, max: number): Promise<Uint8Array | null> {
  let h: FileHandle | undefined
  try {
    h = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    const st = await h.stat()
    if (!st.isFile() || st.size > max) return null
    const buf = Buffer.alloc(st.size)
    let off = 0
    while (off < st.size) {
      const { bytesRead } = await h.read(buf, off, st.size - off, off)
      if (!bytesRead) break
      off += bytesRead
    }
    return off === st.size ? new Uint8Array(buf.buffer, buf.byteOffset, off) : null
  } catch {
    return null
  } finally {
    await h?.close().catch(() => {})
  }
}
