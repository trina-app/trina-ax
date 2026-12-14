// share-in-v1 (docs/decisions/20261130-share-into-trina.md): what another app shares to the phone app. The protocol,
// the app's inbox (mobile/src/share-in.ts: safe names, limits, copies, chunks in order and exactly as long as the file,
// kept across fences, done by the share's id, expiry) and the receiver's routing. The page's side is in
// web/test/unit/mobile-share-in.test.ts.
import { expect, test } from 'bun:test'
import { MobileReceiver, FileTransfers, shareEventScript, type TransferIO } from '../../mobile/src/bridge'
import { base64Bytes } from '../../mobile/src/photos'
import fs from 'node:fs'
import path from 'node:path'
import { filePath, inFolders, ShareInbox, sharedName, sharedType, splitShare, withSharedText, type ShareIO, type SharedItem } from '../../mobile/src/share-in'
import { MAX_FILE_BYTES, MAX_PICK_BYTES, MAX_PICK_FILES, MAX_SHARE_TEXT, MOBILE_CAPABILITIES, parseMessage, PICK_CHUNK_BYTES, SHARE_IN_CAPABILITY, SHARE_KEEP_MS, validShare, type MobileConfig } from '../../mobile/src/protocol'

const owner = { id: 'share-request-1', generation: 1, nonce: 'a'.repeat(64) }
const msg = (over: object) => JSON.stringify({ v: 1, ...owner, ...over })
const bytes = (n: number, seed = 1) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 255; return b }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

/** The phone: what another app shared (payloads), the originals it points at, and the app's cache. */
function phone() {
  let items: SharedItem[] = []
  const originals = new Map<string, { name: string | null; bytes: Buffer; size?: number }>()
  const cache = new Map<string, Buffer>()
  const released: string[] = [], removed: string[] = []
  let forgot = 0, n = 0
  const copies: number[] = []
  /** addresses that are not shared files (Android: a file:// address, a provider of this app) */
  const refused = new Set<string>()
  const io: ShareIO = {
    payloads: () => items,
    forget: () => { forgot++; items = [] },
    async stat(uri) { const o = originals.get(uri); return o && !refused.has(uri) ? { name: o.name, size: o.size ?? o.bytes.length } : null },
    async copy(uri, name, max) {
      const o = originals.get(uri); if (!o) throw new Error('unreadable')
      // the app's copy stops past `max`, whatever the phone said
      copies.push(max)
      if (o.bytes.length > max) throw new Error('share_too_big')
      const to = `file:///cache/share-in/${++n}/${name}`
      cache.set(to, o.bytes)
      return { uri: to, size: o.bytes.length }
    },
    async release(uri) { released.push(uri) },
    async read(uri, offset, length) { const b = cache.get(uri); if (!b) throw new Error('gone'); return base64Bytes(b.subarray(offset, offset + length)) },
    async remove(uri) { removed.push(uri); cache.delete(uri) },
  }
  const share = (list: ({ text: string } | { url: string } | { name: string | null; mime?: string; bytes: Buffer; size?: number })[]) => {
    items = list.map((x, i) => {
      if ('text' in x) return { value: x.text, shareType: 'text', mimeType: 'text/plain' }
      if ('url' in x) return { value: x.url, shareType: 'url', mimeType: 'text/plain' }
      const uri = `content://media/${i}-${Math.random()}`
      originals.set(uri, { name: x.name, bytes: x.bytes, size: x.size })
      return { value: uri, shareType: 'file', mimeType: x.mime ?? null }
    })
  }
  return { io, cache, released, removed, share, forgot: () => forgot, copies, refuse: (i: number) => refused.add(items[i]!.value) }
}

test('protocol: share-take, share-chunk and share-done (by the share id); the capability is optional', () => {
  expect(parseMessage(msg({ type: 'share-take' }))?.type).toBe('share-take')
  expect(parseMessage(msg({ type: 'share-chunk', seq: 1, index: 0, offset: PICK_CHUNK_BYTES }))).toMatchObject({ seq: 1, index: 0, offset: PICK_CHUNK_BYTES })
  for (const over of [{ offset: 5 }, { index: MAX_PICK_FILES }, { seq: -1 }]) expect(parseMessage(msg({ type: 'share-chunk', seq: 0, index: 0, offset: 0, ...over }))).toBeNull()
  expect(parseMessage(msg({ type: 'share-done', shareId: 'share-1-abc' }))).toMatchObject({ shareId: 'share-1-abc' })
  for (const shareId of [undefined, '', 'x', '../../etc', 'a'.repeat(81)]) expect(parseMessage(msg({ type: 'share-done', shareId }))).toBeNull()
  expect(MOBILE_CAPABILITIES).not.toContain(SHARE_IN_CAPABILITY as never)
  // a take's answer: any type of file, safe names, the limits, a text of at most MAX_SHARE_TEXT
  const ok = { name: 'Quote.pdf', mime: 'application/pdf', size: 10 }
  expect(validShare([ok], [], 'see this')).toBe(true)
  expect(validShare([], [], undefined)).toBe(true)
  for (const [files, text] of [[[{ ...ok, name: '../a.pdf' }], undefined], [[{ ...ok, mime: 'pdf' }], undefined], [[{ ...ok, size: 0 }], undefined], [[{ ...ok, size: MAX_FILE_BYTES + 1 }], undefined], [[ok], 'x'.repeat(MAX_SHARE_TEXT + 1)], [[ok], '  '], [Array(MAX_PICK_FILES + 1).fill(ok), undefined]] as const)
    expect(validShare(files, [], text)).toBe(false)
})

test('names: never a folder, the extension kept or taken from the type, a fallback when there is none', () => {
  expect(sharedName('Quote 2026.pdf', 'application/pdf', 0)).toBe('Quote 2026.pdf')
  expect(sharedName('../../shared_prefs/x.xml', 'text/xml', 0)).toBe('x.xml')
  expect(sharedName('a\\b\\report', 'application/pdf', 0)).toBe('report.pdf')
  expect(sharedName(null, 'image/jpeg', 1)).toBe('photo-2.jpg')
  expect(sharedName('', 'application/octet-stream', 2)).toBe('file-3')
  expect(sharedName('...', 'video/mp4', 0)).toBe('video-1.mp4')
  expect(sharedName(`${'긴'.repeat(200)}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 0)).toMatch(/^긴+\.docx$/)
  expect(sharedType('IMAGE/PNG')).toBe('image/png')
  for (const said of [null, '', '*/*', 'image/*', 'not a type']) expect(sharedType(said)).toBe('application/octet-stream')
})

test('texts and links become one text (bounded); files keep their order', () => {
  const s = splitShare([{ value: 'Look at this', shareType: 'text' }, { value: 'https://example.com/a', shareType: 'url' }, { value: 'content://x', shareType: 'image', mimeType: 'image/png' }, { value: ' ', shareType: 'text' }])
  expect(s.text).toBe('Look at this\nhttps://example.com/a')
  expect(s.files).toEqual([{ uri: 'content://x', mime: 'image/png' }])
  expect(splitShare([{ value: 'x'.repeat(MAX_SHARE_TEXT + 50), shareType: 'text' }]).text).toHaveLength(MAX_SHARE_TEXT)
  expect(splitShare([]).text).toBeNull()
})

test('Android: the text or link that came with a picture (EXTRA_TEXT, which expo-sharing leaves out) goes with it, once', () => {
  // ACTION_SEND of image/jpeg with EXTRA_STREAM and EXTRA_TEXT: expo-sharing gives the picture only (2026-12-14, 1.0.18)
  const picture: SharedItem = { value: 'content://media/external/images/media/7', shareType: 'image', mimeType: 'image/jpeg' }
  const both = splitShare(withSharedText([picture], '  Look at this https://example.com/a  '))
  expect(both.text).toBe('Look at this https://example.com/a')
  expect(both.files).toEqual([{ uri: picture.value, mime: 'image/jpeg' }])
  // SEND_MULTIPLE: two pictures and one caption
  expect(splitShare(withSharedText([picture, { ...picture, value: 'content://media/external/images/media/8' }], 'Trip')).text).toBe('Trip')
  // the same text expo-sharing already gave stays one; none, empty or not a string: unchanged
  const text: SharedItem = { value: 'https://example.com/a', shareType: 'url' }
  expect(withSharedText([text], 'https://example.com/a')).toEqual([text])
  for (const none of [null, undefined, '', '   ', 42]) expect(withSharedText([picture], none)).toEqual([picture])
  // only a text: a share whose picture could not be read still brings its text
  expect(splitShare(withSharedText([], 'Hello')).text).toBe('Hello')
  // the phone's side: ShareName reads EXTRA_TEXT of the intent expo-sharing holds, for every share it does not read it of
  const kt = fs.readFileSync(path.resolve(import.meta.dir, '../../mobile/modules/share-name/android/src/main/java/app/trina/sharename/ShareNameModule.kt'), 'utf8')
  expect(kt).toMatch(/Function\("sharedText"\) \{\s*val intent = heldShare\(\)/)
  // expo-sharing comes prebuilt (an AAR): its singleton by name, getIntent on INSTANCE
  expect(kt).toContain('Class.forName("expo.modules.sharing.SharingSingleton")')
  expect(kt).toContain('getMethod("getIntent").invoke(singleton.getField("INSTANCE").get(null))')
  // the release build minifies (R8): a consumer rule keeps the singleton, INSTANCE and getIntent under their names
  const gradle = fs.readFileSync(path.resolve(import.meta.dir, '../../mobile/modules/share-name/android/build.gradle'), 'utf8')
  expect(gradle).toContain("consumerProguardFiles 'consumer-rules.pro'")
  const keep = fs.readFileSync(path.resolve(import.meta.dir, '../../mobile/modules/share-name/android/consumer-rules.pro'), 'utf8')
  expect(keep).toMatch(/-keep class expo\.modules\.sharing\.SharingSingleton \{[\s\S]*INSTANCE;[\s\S]*getIntent\(\);/)
  expect(kt).toMatch(/ACTION_SEND_MULTIPLE/)
  expect(kt).toMatch(/intent\.action == Intent\.ACTION_SEND && intent\.type == "text\/plain"\) return@Function null/)
  expect(kt).toContain('getCharSequenceExtra(Intent.EXTRA_TEXT)')
  expect(kt).toContain('getCharSequenceArrayListExtra(Intent.EXTRA_TEXT)')
  const io = fs.readFileSync(path.resolve(import.meta.dir, '../../mobile/src/share-in-io.ts'), 'utf8')
  expect(io).toMatch(/shareName\?\.sharedText\?\.\(\)[\s\S]*return withSharedText\(items, extra\)/)
})

test('the iPhone App Group: the extension\'s /private/var address is inside the container expo-file-system names /var (2026-12-14: every picture was left out)', () => {
  // FileManager in the share extension: file:///private/var/…; Paths.appleSharedContainers (standardizedFileURL): /var/…
  const group = 'file:///var/mobile/Containers/Shared/AppGroup/0A1B2C3D-0000-4000-8000-000000000001/'
  const shared = 'file:///private/var/mobile/Containers/Shared/AppGroup/0A1B2C3D-0000-4000-8000-000000000001/IMG_0012.jpeg'
  expect(inFolders(shared, [group])).toBe(true)
  expect(inFolders(shared.replace('/private', ''), ['/private/var/mobile/Containers/Shared/AppGroup/0A1B2C3D-0000-4000-8000-000000000001'])).toBe(true)
  // the name as the extension writes it (percent-encoded), the simulator's paths (no "/private")
  expect(inFolders(`${group}%ED%9A%8C%EC%9D%98%20%EC%82%AC%EC%A7%84.png`, [group])).toBe(true)
  expect(inFolders('file:///Users/a/Library/Developer/CoreSimulator/Devices/X/data/Containers/Shared/AppGroup/Y/p.png', ['file:///Users/a/Library/Developer/CoreSimulator/Devices/X/data/Containers/Shared/AppGroup/Y/'])).toBe(true)
  expect(filePath(`${group}a%20b.png`)).toBe('/var/mobile/Containers/Shared/AppGroup/0A1B2C3D-0000-4000-8000-000000000001/a b.png')
  // never: another container that starts the same, the container itself, a way out, another scheme, the app's own files
  expect(inFolders('file:///var/mobile/Containers/Shared/AppGroup/0A1B2C3D-0000-4000-8000-0000000000012/x.png', [group])).toBe(false)
  expect(inFolders(group, [group])).toBe(false)
  expect(inFolders(`${group}../x.png`, [group])).toBe(false)
  expect(inFolders(`${group}%2E%2E/x.png`, [group])).toBe(false)
  // an encoded "/" or "\\" would become a folder step only when the file is opened; another host; a "." step
  for (const way of ['..%2F..%2FData%2Fcookies', '..%2f..%2fx', '..%5C..%5Cx', 'a%00.png', './x.png']) expect(inFolders(`${group}${way}`, [group])).toBe(false)
  expect(inFolders(shared.replace('file:///', 'file://elsewhere/'), [group])).toBe(false)
  expect(inFolders(shared.replace('file:///', 'file://localhost/'), [group])).toBe(true)
  expect(inFolders('content://media/external/images/media/1', [group])).toBe(false)
  expect(inFolders('file:///private/var/mobile/Containers/Data/Application/Z/Library/Cookies/Cookies.binarycookies', [group])).toBe(false)
  expect(inFolders(shared, [])).toBe(false)
  expect(filePath('file:///var/%E0%A4%A.png')).toBeNull()
  expect(filePath('relative/x.png')).toBeNull()
})

test('the phone\'s copies: the iPhone checks the App Group by path (inFolders), Android streams the copy in its own module (a pipe reads as 0 bytes through a file handle)', () => {
  const io = fs.readFileSync(path.resolve(import.meta.dir, '../../mobile/src/share-in-io.ts'), 'utf8')
  expect(io).toContain('inFolders(uri, ')
  expect(io).not.toMatch(/uri\.startsWith\(dir\.uri\)/)
  expect(io).toContain('shareName.copy(uri, to.uri, max)')
  const kt = fs.readFileSync(path.resolve(import.meta.dir, '../../mobile/modules/share-name/android/src/main/java/app/trina/sharename/ShareNameModule.kt'), 'utf8')
  // the copy refuses what look refuses (another app\'s content:// file only) and writes only under cache/share-in
  expect(kt).toMatch(/AsyncFunction\("copy"\) Coroutine[\s\S]*withContext\(Dispatchers\.IO\) \{ copyShared\(/)
  expect(kt).toMatch(/fun copyShared[\s\S]*shared\(context, uri\) \?: throw ShareNotSharedException\(\)/)
  // the size comes from the provider's columns, never a read (a pipe would be downloaded whole before the capped copy)
  expect(kt).toContain('OpenableColumns.SIZE')
  expect(io).toMatch(/look\.size/)
  expect(kt).toContain('File(context.cacheDir, "share-in")')
  expect(kt).toContain('openInputStream(u)')
  expect(kt).toMatch(/if \(total > limit\) throw ShareTooBigException\(\)/)
})

test('a share is copied into the app, the phone forgets it, and the page reads it whole, in order, exactly as long as each file', async () => {
  const p = phone(), inbox = new ShareInbox(p.io)
  const photo = bytes(PICK_CHUNK_BYTES + 3, 1), pdf = bytes(9, 2)
  let told = 0
  inbox.onChange(() => told++)
  p.share([{ name: 'IMG_1.jpg', mime: 'image/jpeg', bytes: photo }, { name: 'Quote.pdf', mime: 'application/pdf', bytes: pdf }, { url: 'https://example.com' }])
  expect(await inbox.ingest()).toBe(true)
  expect(told).toBe(1); expect(p.forgot()).toBe(1); expect(p.released).toHaveLength(2)
  // a second look finds nothing new
  expect(await inbox.ingest()).toBe(false)
  const take = inbox.take(owner)
  expect(take.files).toEqual([{ name: 'IMG_1.jpg', mime: 'image/jpeg', size: photo.length }, { name: 'Quote.pdf', mime: 'application/pdf', size: 9 }])
  expect(take.text).toBe('https://example.com')
  expect(take.shareId).toMatch(/^[A-Za-z0-9_-]{8,80}$/)
  // never a path or a uri
  expect(JSON.stringify(take)).not.toContain('file://')
  const got = [
    await inbox.chunk({ ...owner, seq: 0, index: 0, offset: 0 }),
    await inbox.chunk({ ...owner, seq: 1, index: 0, offset: PICK_CHUNK_BYTES }),
    await inbox.chunk({ ...owner, seq: 2, index: 1, offset: 0 }),
  ].map(b => Buffer.from(b, 'base64'))
  expect(Buffer.concat([got[0]!, got[1]!]).equals(photo)).toBe(true)
  expect(got[2]!.equals(pdf)).toBe(true)
  await inbox.done(take.shareId!)
  expect(p.cache.size).toBe(0)
  expect(inbox.waiting).toBe(false)
  expect(inbox.take(owner)).toEqual({ files: [], tooBig: [] })
})

test('limits: a file over 50 MiB, past 200 MiB together or past 20 files is left out and named; an unreadable one too', async () => {
  const p = phone(), inbox = new ShareInbox(p.io)
  p.share([
    { name: 'huge.mov', mime: 'video/quicktime', bytes: bytes(4), size: MAX_FILE_BYTES + 1 },
    ...Array.from({ length: MAX_PICK_FILES + 1 }, (_, i) => ({ name: `p${i}.png`, mime: 'image/png', bytes: bytes(3, i) })),
  ])
  await inbox.ingest()
  const take = inbox.take(owner)
  expect(take.files).toHaveLength(MAX_PICK_FILES)
  expect(take.tooBig).toEqual(['huge.mov', `p${MAX_PICK_FILES}.png`])
  // a phone that says a small size but the copy is large: the copy counts
  const q = phone(), other = new ShareInbox(q.io)
  q.share([{ name: 'liar.bin', bytes: bytes(10), size: 1 }])
  const big = q.io.copy
  q.io.copy = async (uri, name, max) => ({ ...(await big(uri, name, max)), size: MAX_PICK_BYTES + 1 })
  await other.ingest()
  expect(other.take(owner)).toMatchObject({ files: [], tooBig: ['liar.bin'] })
  expect(q.removed).toHaveLength(1)
})

test('an address that is not a shared file (the app\'s own files) is never read; a provider that lies about the size is cut off', async () => {
  const p = phone(), inbox = new ShareInbox(p.io)
  p.share([{ name: 'Cookies', bytes: bytes(8) }, { name: 'ok.pdf', mime: 'application/pdf', bytes: bytes(4) }])
  p.refuse(0)
  await inbox.ingest()
  // not even its name is asked for
  expect(inbox.take(owner)).toMatchObject({ files: [{ name: 'ok.pdf' }], tooBig: ['file-1'] })
  // only the shared file was copied, with the room left for it
  expect(p.copies).toEqual([MAX_FILE_BYTES])
  // says 1 byte, sends more than a file may be: stopped while copying, left out, nothing kept
  const q = phone(), other = new ShareInbox(q.io)
  q.share([{ name: 'flood.bin', bytes: bytes(16), size: 1 }])
  const copy = q.io.copy
  q.io.copy = (uri, name) => copy(uri, name, 8)
  await other.ingest()
  expect(other.take(owner)).toMatchObject({ files: [], tooBig: ['flood.bin'] })
  expect(q.cache.size).toBe(0)
})

test('a fence lets the reader go but keeps the share; a chunk out of order or for another page is refused', async () => {
  const p = phone(), inbox = new ShareInbox(p.io)
  p.share([{ name: 'a.pdf', mime: 'application/pdf', bytes: bytes(5) }])
  await inbox.ingest()
  inbox.take(owner)
  await expect(inbox.chunk({ ...owner, nonce: 'b'.repeat(64), seq: 0, index: 0, offset: 0 })).rejects.toThrow('share_missing')
  await expect(inbox.chunk({ ...owner, seq: 1, index: 0, offset: 0 })).rejects.toThrow('share_sequence')
  // out of order lets go; the next page (a navigation, a sign-in) takes it again from the start
  const next = { ...owner, id: 'share-request-2', generation: 2 }
  const again = inbox.take(next)
  expect(again.files).toHaveLength(1)
  inbox.fence()
  await expect(inbox.chunk({ ...next, seq: 0, index: 0, offset: 0 })).rejects.toThrow('share_missing')
  expect(inbox.waiting).toBe(true)
  expect(p.cache.size).toBe(1)
})

test('done names its share: a newer share stays; a share nobody took goes after SHARE_KEEP_MS; a newer one replaces the copies', async () => {
  let now = 1_000_000
  const p = phone(), inbox = new ShareInbox(p.io, () => now)
  p.share([{ name: 'old.png', mime: 'image/png', bytes: bytes(3) }])
  await inbox.ingest()
  const first = inbox.take(owner).shareId!
  p.share([{ text: 'newer' }])
  await inbox.ingest()
  // the old copy went with the newer share
  expect(p.cache.size).toBe(0)
  await inbox.done(first)
  expect(inbox.waiting).toBe(true)
  expect(inbox.take(owner).text).toBe('newer')
  now += SHARE_KEEP_MS + 1
  expect(inbox.waiting).toBe(false)
  expect(inbox.take(owner)).toEqual({ files: [], tooBig: [] })
})

test('the receiver answers share messages only with the capability, for the document that asked', async () => {
  const p = phone(), inbox = new ShareInbox(p.io)
  p.share([{ name: 'a.pdf', mime: 'application/pdf', bytes: bytes(5) }, { text: 'hi' }])
  await inbox.ingest()
  const io: TransferIO = { async create() {}, async append() {}, async inspect() { return { size: 0, sha256: '' } }, async share() {}, async remove() {} }
  const config = (caps: string[]): MobileConfig => ({ protocol: 1, appVersion: '1.0.15', platform: 'android', generation: 1, nonce: owner.nonce, capabilities: [...MOBILE_CAPABILITIES, ...caps] })
  const make = (caps: string[]) => new MobileReceiver('https://team.example', config(caps), new FileTransfers(io), async () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, inbox)
  const url = 'https://team.example/'
  expect(await make([]).receive(msg({ type: 'share-take' }), url)).toMatchObject({ ok: false })
  const r = make([SHARE_IN_CAPABILITY])
  const take = await r.receive(msg({ type: 'share-take' }), url)
  expect(take).toMatchObject({ ok: true, files: [{ name: 'a.pdf', mime: 'application/pdf', size: 5 }], tooBig: [], text: 'hi' })
  // another origin hears nothing
  expect(await r.receive(msg({ type: 'share-take' }), 'https://evil.example/')).toBeNull()
  const chunk = await r.receive(msg({ type: 'share-chunk', seq: 0, index: 0, offset: 0 }), url)
  expect(Buffer.from(chunk!.b64!, 'base64').equals(bytes(5))).toBe(true)
  // a navigation fences the reader; the share waits
  await r.disable()
  expect(inbox.waiting).toBe(true)
  r.activate(config([SHARE_IN_CAPABILITY]))
  expect(await r.receive(msg({ type: 'share-done', shareId: take!.shareId }), url)).toMatchObject({ ok: true })
  await tick()
  expect(inbox.waiting).toBe(false)
  // the event that tells the page carries nothing but the nonce check
  expect(shareEventScript(owner.nonce)).toContain(`window.mycelMobile.nonce===${JSON.stringify(owner.nonce)}`)
  expect(shareEventScript(owner.nonce)).toContain("new Event('mycel:mobile-share')")
})
