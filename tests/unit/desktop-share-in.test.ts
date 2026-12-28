// The Mac app's share menu, the app's side (desktop/src/common/share-in.ts; docs/decisions/20261130-mac-share-extension.md):
// the extension's link names only an id; the folder it names moves out of the App Group container into the app's own
// data folder and is checked again there (the manifest, regular files only, sizes as on disk, the phone's limits, names
// made safe); one share is kept (a newer one replaces it) for 30 minutes and goes when the page is done. The page's side
// is web/test/unit/desktop-share-in.test.ts. Also: the extension's build values, the dmg's entitlements and the
// electron-builder settings agree with the app.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { macShareExtension, macShareExtensionPath, macShareGroupDir, MAC_TEAM_ID, safeShareName, ShareInbox, shareLinkId, SHARE_LIMITS } from '../../desktop/src/common/share-in'
import { DESKTOP_APP_ID } from '../../desktop/src/common/app-id'
import { MAX_FILE_BYTES, MAX_PICK_BYTES, MAX_PICK_FILES, MAX_SHARE_TEXT, safeFileName, SHARE_KEEP_MS } from '../../mobile/src/protocol'
import { PRODUCT } from '../../shared/src/product'

const ID = '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f'
const ID2 = '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9'
let root: string, group: string, data: string, now: number
const inbox = () => new ShareInbox({ groupDir: group, dataDir: data, now: () => now })

/** what the extension writes: files 0, 1, … and share.json naming them */
function extensionShare(id: string, files: { name: string; type: string; bytes: Buffer | null; size?: number }[], over: Record<string, unknown> = {}) {
  const dir = join(group, 'share-in', id)
  mkdirSync(dir, { recursive: true })
  files.forEach((f, i) => { if (f.bytes) writeFileSync(join(dir, String(i)), f.bytes) })
  writeFileSync(join(dir, 'share.json'), JSON.stringify({ v: 1, id, createdAt: now, files: files.map((f) => ({ name: f.name, type: f.type, size: f.size ?? f.bytes?.length ?? 0 })), text: null, leftOut: [], ...over }))
  return dir
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'share-in-'))
  group = join(root, 'group')
  data = join(root, 'data', 'share-in')
  now = Date.now()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the link', () => {
  test('exactly <scheme>://share-in?id=<uuid>, nothing else', () => {
    expect(shareLinkId(`trina-ax://share-in?id=${ID}`, 'trina-ax')).toBe(ID)
    expect(shareLinkId(`TRINA-AX://share-in?id=${ID}`, 'trina-ax')).toBe(ID)
    for (const bad of [`trina-ax://share-in?id=${ID}&x=1`, `trina-ax://share-in?id=../${ID}`, `trina-ax://share-in?id=${ID.toUpperCase()}`, 'trina-ax://share-in?id=', `trina-ax://open?url=${ID}`, `other://share-in?id=${ID}`, `trina-ax://share-in/?id=${ID}`, 42, null])
      expect(shareLinkId(bad, 'trina-ax')).toBeNull()
  })
})

describe('coming in', () => {
  test('files, text and what the extension left out arrive whole, under names the app made safe', async () => {
    const png = Buffer.from([137, 80, 78, 71, 1, 2, 3])
    const src = extensionShare(ID, [{ name: 'photo.png', type: 'image/png', bytes: png }, { name: '../../etc/pass\u0000wd', type: 'TEXT/plain', bytes: Buffer.from('hi') }, { name: 'x.bin', type: 'not a type', bytes: Buffer.from([0]) }], { text: 'https://example.com', leftOut: ['folder/'] })
    const b = inbox()
    await b.start()
    expect(await b.receive(ID)).toBe(true)
    // moved out of the group container, into the app's own folder
    expect(existsSync(src)).toBe(false)
    expect(existsSync(join(data, ID))).toBe(true)
    const t = await b.take()
    expect(t?.shareId).toBe(ID)
    expect(t?.files.map((f) => [f.name, f.type])).toEqual([['photo.png', 'image/png'], ['_.._etc_pass_wd', 'text/plain'], ['x.bin', 'application/octet-stream']])
    expect(Buffer.from(t!.files[0]!.bytes)).toEqual(png)
    expect(t?.text).toBe('https://example.com')
    expect(t?.leftOut).toEqual(['folder_'])
    // taking does not put it away: a reload or a sign-in shows it again
    expect((await b.take())?.shareId).toBe(ID)
    await b.done(ID)
    expect(await b.take()).toBeNull()
    expect(existsSync(join(data, ID))).toBe(false)
  })

  test('only regular files, at their size on disk, within the phone’s limits; the rest is named as left out', async () => {
    const big = Buffer.alloc(SHARE_LIMITS.fileBytes + 1)
    const dir = extensionShare(ID, [
      { name: 'ok.txt', type: 'text/plain', bytes: Buffer.from('ok') },
      // the manifest says small, the disk says too large
      { name: 'big.mov', type: 'video/quicktime', bytes: big, size: 10 },
      { name: 'missing.pdf', type: 'application/pdf', bytes: null },
      { name: 'link.txt', type: 'text/plain', bytes: null },
      { name: 'folder', type: 'text/plain', bytes: null },
    ])
    const secret = join(root, 'secret')
    writeFileSync(secret, 'cookies')
    symlinkSync(secret, join(dir, '3'))
    mkdirSync(join(dir, '4'))
    const b = inbox()
    expect(await b.receive(ID)).toBe(true)
    const t = await b.take()
    expect(t?.files.map((f) => f.name)).toEqual(['ok.txt'])
    expect(t?.leftOut).toEqual(['big.mov', 'missing.pdf', 'link.txt', 'folder'])
  })

  test('200 MiB together at most', async () => {
    const part = Buffer.alloc(45 * 1024 * 1024)
    extensionShare(ID, Array.from({ length: 5 }, (_, i) => ({ name: `v${i}.mov`, type: 'video/quicktime', bytes: part })))
    const b = inbox()
    expect(await b.receive(ID)).toBe(true)
    const t = await b.take()
    expect(t?.files.length).toBe(4)
    expect(t?.leftOut).toEqual(['v4.mov'])
  })

  test('a manifest that is not the extension’s is nothing: no folder, a link, another id, too many files, bad JSON', async () => {
    const b = inbox()
    expect(await b.receive(ID)).toBe(false)
    expect(await b.receive('../x')).toBe(false)
    extensionShare(ID, [{ name: 'a', type: 'text/plain', bytes: Buffer.from('a') }], { id: ID2 })
    expect(await b.receive(ID)).toBe(false)
    expect(existsSync(join(data, ID))).toBe(false)
    extensionShare(ID, Array.from({ length: SHARE_LIMITS.files + 1 }, () => ({ name: 'a', type: 'text/plain', bytes: Buffer.from('a') })))
    expect(await b.receive(ID)).toBe(false)
    const dir = extensionShare(ID, [])
    writeFileSync(join(dir, 'share.json'), '{nope')
    expect(await b.receive(ID)).toBe(false)
    // the group's share-in/<id> a link to a folder elsewhere
    mkdirSync(join(root, 'elsewhere'))
    symlinkSync(join(root, 'elsewhere'), join(group, 'share-in', ID2))
    expect(await b.receive(ID2)).toBe(false)
    expect(existsSync(join(root, 'elsewhere'))).toBe(true)
    // an empty share (no files, no text, nothing left out)
    extensionShare(ID, [], { text: '   ' })
    expect(await b.receive(ID)).toBe(false)
    expect(await b.take()).toBeNull()
  })

  test('a very long name or text is cut, never the whole share lost', async () => {
    extensionShare(ID, [{ name: '😀'.repeat(900) + '.png', type: 'image/png', bytes: Buffer.from([1]) }], { leftOut: ['x'.repeat(5000)], text: 'é'.repeat(20000) })
    const b = inbox()
    expect(await b.receive(ID)).toBe(true)
    const t = await b.take()
    expect(t?.files[0]?.name.length).toBeLessThanOrEqual(120)
    expect(t?.leftOut[0]?.length).toBe(120)
    expect(t?.text?.length).toBe(SHARE_LIMITS.textChars)
  })

  test('a take waits for a share coming in at that moment: it gets the new one, whole', async () => {
    const b = inbox()
    extensionShare(ID, [{ name: 'one.txt', type: 'text/plain', bytes: Buffer.from('1') }])
    expect(await b.receive(ID)).toBe(true)
    extensionShare(ID2, [{ name: 'two.txt', type: 'text/plain', bytes: Buffer.from('2') }])
    const coming = b.receive(ID2)
    const t = await b.take()
    await coming
    expect(t?.shareId).toBe(ID2)
    expect(t?.files.map((f) => f.name)).toEqual(['two.txt'])
    expect(t?.leftOut).toEqual([])
  })

  test('the text is cut at the phone’s length', async () => {
    extensionShare(ID, [], { text: 'a'.repeat(SHARE_LIMITS.textChars - 1) + '😀' + 'b'.repeat(50) })
    const b = inbox()
    expect(await b.receive(ID)).toBe(true)
    const t = await b.take()
    expect(t?.text?.length).toBe(SHARE_LIMITS.textChars - 1)
  })
})

describe('keeping one', () => {
  test('a newer share replaces the one held (its copies go); the same link twice keeps it', async () => {
    const b = inbox()
    extensionShare(ID, [{ name: 'one.txt', type: 'text/plain', bytes: Buffer.from('1') }])
    expect(await b.receive(ID)).toBe(true)
    expect(await b.receive(ID)).toBe(true)
    extensionShare(ID2, [{ name: 'two.txt', type: 'text/plain', bytes: Buffer.from('2') }])
    expect(await b.receive(ID2)).toBe(true)
    expect(existsSync(join(data, ID))).toBe(false)
    expect((await b.take())?.files[0]?.name).toBe('two.txt')
    // done for the older id does nothing to the newer one
    await b.done(ID)
    expect(b.heldId()).toBe(ID2)
  })

  test('links that come together are taken one after another, the last one held', async () => {
    const b = inbox()
    extensionShare(ID, [{ name: 'one.txt', type: 'text/plain', bytes: Buffer.from('1') }])
    extensionShare(ID2, [{ name: 'two.txt', type: 'text/plain', bytes: Buffer.from('2') }])
    const [a, c] = await Promise.all([b.receive(ID), b.receive(ID2)])
    expect([a, c]).toEqual([true, true])
    expect(b.heldId()).toBe(ID2)
    expect(existsSync(join(data, ID))).toBe(false)
  })

  test('after 30 minutes it is gone; the app’s start drops an earlier run’s copies and old group folders, not a new one', async () => {
    const b = inbox()
    extensionShare(ID, [{ name: 'one.txt', type: 'text/plain', bytes: Buffer.from('1') }])
    expect(await b.receive(ID)).toBe(true)
    now += SHARE_LIMITS.keepMs + 1
    expect(await b.take()).toBeNull()
    expect(existsSync(join(data, ID))).toBe(false)

    mkdirSync(join(data, 'left-over'), { recursive: true })
    extensionShare(ID2, [{ name: 'fresh.txt', type: 'text/plain', bytes: Buffer.from('f') }])
    mkdirSync(join(group, 'share-in', 'stale'))
    const later = inbox()
    now = Date.now()
    await later.start()
    expect(existsSync(join(data, 'left-over'))).toBe(false)
    // a share that came while the app was closed waits for its link
    expect(existsSync(join(group, 'share-in', ID2))).toBe(true)
    now = Date.now() + SHARE_LIMITS.keepMs + 1
    await inbox().start()
    expect(existsSync(join(group, 'share-in', ID2))).toBe(false)
    expect(existsSync(join(group, 'share-in', 'stale'))).toBe(false)
  })
})

describe('build and signing agree with the app', () => {
  test('the phone’s limits and names', () => {
    expect(SHARE_LIMITS).toEqual({ files: MAX_PICK_FILES, fileBytes: MAX_FILE_BYTES, totalBytes: MAX_PICK_BYTES, textChars: MAX_SHARE_TEXT, keepMs: SHARE_KEEP_MS })
    for (const n of ['a/b', '..x', 'x. ', 'ok.png', '\u0007bell', 'é.txt'.normalize('NFD')]) expect(safeShareName(n)).toBe(safeFileName(n))
  })

  test('the extension’s values: team-prefixed group, the app’s id and scheme', () => {
    const e = macShareExtension()
    expect(e.group).toBe(`${MAC_TEAM_ID}.${DESKTOP_APP_ID}`)
    expect(e.bundleId).toBe(`${DESKTOP_APP_ID}.share`)
    expect(e.scheme).toBe(PRODUCT.linkScheme)
    expect(macShareGroupDir('/Users/x')).toBe(`/Users/x/Library/Group Containers/${e.group}`)
    expect(macShareExtensionPath('/Applications/Trina AX.app/Contents/MacOS/Trina AX')).toBe('/Applications/Trina AX.app/Contents/PlugIns/ShareExtension.appex')
  })

  test('the dmg build carries the extension, signed before electron-builder, with the app in the same group', () => {
    const root = join(import.meta.dir, '../../desktop')
    const ent = readFileSync(join(root, 'build-resources/entitlements.mac.plist'), 'utf8')
    expect(ent).toContain(`<string>${macShareExtension().group}</string>`)
    expect(ent).not.toContain('app-sandbox')
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    const release = pkg.scripts['dist:mac:release']!
    expect(release.indexOf('native/share-extension/build.sh')).toBeGreaterThan(0)
    expect(release.indexOf('native/share-extension/build.sh')).toBeLessThan(release.indexOf('electron-builder'))
    const cfg = readFileSync(join(root, 'electron-builder.devid.config.ts'), 'utf8')
    expect(cfg).toContain('to: `PlugIns/${SHARE_APPEX}`')
    expect(cfg).toContain('PlugIns/${SHARE_APPEX}/Contents/MacOS/*')
    // signed again after the universal merge, and the fuses' ad-hoc --deep reset does not undo it
    expect(cfg).toContain('afterPack: signShareExtension')
    expect(cfg).toContain('resetAdHocDarwinSignature: false')
    // the helpers' first signature, which the reset gave before; only the universal app is signed
    expect(cfg).toContain("execFileSync('codesign', ['--force', '--sign', '-'")
    expect(cfg).toContain("if (ctx.appOutDir.endsWith('-temp')) return")
    expect(cfg).toContain(`SHARE_EXT_IDENTITY: \`Developer ID Application: Trina Inc. (\${TEAM_ID})\``)
    const sign = readFileSync(join(root, 'native/share-extension/sign.sh'), 'utf8')
    expect(sign).toContain('com.apple.security.app-sandbox')
    expect(sign).toContain('--options runtime')
    expect(sign).toContain('--timestamp')
  })
})

describe('the Developer ID Mac build (dist:mac:release)', () => {
  test('every universal helper the app puts in Contents/MacOS is in its x64ArchFiles (else the universal merge stops)', async () => {
    // the devid config needs the notarization key's names at load time; dummy values, nothing is signed here
    const keep = { APPLE_API_KEY: process.env.APPLE_API_KEY, APPLE_API_KEY_ID: process.env.APPLE_API_KEY_ID, APPLE_API_ISSUER: process.env.APPLE_API_ISSUER }
    for (const k of Object.keys(keep)) process.env[k] ||= 'test'
    try {
      const devid = (await import('../../desktop/electron-builder.devid.config')).default
      const base = (await import('../../desktop/electron-builder.config')).default
      const helpers = base.mac.extraFiles.map((f) => f.to).filter((to) => to.startsWith('MacOS/'))
      expect(helpers).toContain('MacOS/mycel-term')
      const glob = new Bun.Glob(devid.mac.x64ArchFiles)
      for (const to of helpers) expect({ to, covered: glob.match(`Contents/${to}`) }).toEqual({ to, covered: true })
      expect(glob.match(`Contents/PlugIns/${macShareExtension().executable}.appex/Contents/MacOS/${macShareExtension().executable}`)).toBe(true)
      // the app's own program is not universal-as-is: lipo joins it
      expect(glob.match(`Contents/MacOS/${PRODUCT.displayName}`)).toBe(false)
    } finally {
      for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v
    }
  })
})

test('only the installed app opens the App Group: a copy with its own data folder leaves its shares alone', () => {
  const main = readFileSync(join(import.meta.dir, '../../desktop/src/main/main.ts'), 'utf8')
  expect(main).toContain('const otherCopy = !app.isPackaged || !!process.env.MYCEL_DESKTOP_USER_DATA')
  expect(main).toContain("!process.mas && (testShareGroup || (!otherCopy && existsSync(macShareExtensionPath(process.execPath))))")
})
