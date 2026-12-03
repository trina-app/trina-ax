// Windows' Explorer Send to › <app> (desktop/src/common/share-in.ts sendToPaths, ShareInbox.receiveFiles;
// docs/decisions/20261203-send-to-windows.md): the files after the shortcut's marker come into the same inbox as the
// Mac's share menu, with the same checks and limits.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SEND_TO_MARKER, sendToPaths, ShareInbox, SHARE_LIMITS, typeOfName } from '../../desktop/src/common/share-in'
import { PRODUCT } from '../../shared/src/product'

describe('sendToPaths', () => {
  const exe = 'C:\\Users\\a\\AppData\\Local\\Programs\\Trina AX\\Trina AX.exe'
  test('no marker: not a Send to start', () => {
    expect(sendToPaths([exe])).toBeNull()
    expect(sendToPaths([exe, 'C:\\x.pdf'])).toBeNull()
  })
  test('drive and network-share paths after the marker; nothing else', () => {
    expect(sendToPaths([exe, SEND_TO_MARKER, 'C:\\Users\\a\\Documents\\q.pdf', '\\\\nas\\share\\r.xlsx'])).toEqual(['C:\\Users\\a\\Documents\\q.pdf', '\\\\nas\\share\\r.xlsx'])
    expect(sendToPaths([exe, SEND_TO_MARKER, '\\\\?\\C:\\x.pdf', '\\\\.\\PhysicalDrive0', 'x.pdf', 'C:x.pdf', '\\x.pdf', '--inspect', '/etc/passwd', 'C:\\a\nb'])).toEqual([])
  })
  test('a command line that also carries a link of the app is refused whole', () => {
    expect(sendToPaths([exe, SEND_TO_MARKER, 'C:\\x.pdf', `${PRODUCT.linkScheme}://open?url=https://x`])).toEqual([])
    expect(sendToPaths([exe, `${PRODUCT.linkScheme.toUpperCase()}:x`, SEND_TO_MARKER, 'C:\\x.pdf'])).toEqual([])
  })
  test('the uninstaller removes the shortcut by the product name', () => {
    const nsh = readFileSync(join(import.meta.dir, '../../desktop/build-resources/installer.nsh'), 'utf8')
    expect(nsh).toContain(`!define MYCEL_SENDTO_NAME "${PRODUCT.displayName}"`)
    expect(nsh).toContain('Delete "$APPDATA\\Microsoft\\Windows\\SendTo\\${MYCEL_SENDTO_NAME}.lnk"')
  })
  test('types by the ending', () => {
    expect(typeOfName('a.PDF')).toBe('application/pdf')
    expect(typeOfName('보고서.hwp')).toBe('application/x-hwp')
    expect(typeOfName('noext')).toBe('application/octet-stream')
  })
})

describe('receiveFiles', () => {
  let root: string, data: string, src: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'send-to-'))
    data = join(root, 'data', 'share-in')
    src = join(root, 'src')
    mkdirSync(src)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('regular files are copied in and taken whole; links, shortcuts, folders and missing files are left out', async () => {
    writeFileSync(join(src, 'q.pdf'), 'PDF')
    writeFileSync(join(src, 'r.txt'), 'hello')
    writeFileSync(join(src, 'x.lnk'), 'lnk')
    symlinkSync(join(src, 'q.pdf'), join(src, 'link.pdf'))
    mkdirSync(join(src, 'folder'))
    const inbox = new ShareInbox({ groupDir: null, dataDir: data })
    await inbox.start()
    expect(await inbox.receiveFiles([join(src, 'q.pdf'), join(src, 'r.txt'), join(src, 'x.lnk'), join(src, 'link.pdf'), join(src, 'folder'), join(src, 'gone.pdf')])).toBe(true)
    const t = await inbox.take()
    expect(t!.files.map((f) => [f.name, f.type, Buffer.from(f.bytes).toString()])).toEqual([['q.pdf', 'application/pdf', 'PDF'], ['r.txt', 'text/plain', 'hello']])
    expect(t!.leftOut.sort()).toEqual(['folder', 'gone.pdf', 'link.pdf', 'x.lnk'])
    expect(t!.text).toBeNull()
    await inbox.done(t!.shareId)
    expect(await inbox.take()).toBeNull()
  })

  test('the phone limits: a file over the size and files over the count are left out', async () => {
    const paths: string[] = []
    for (let i = 0; i < SHARE_LIMITS.files + 2; i++) { const p = join(src, `f${i}.txt`); writeFileSync(p, String(i)); paths.push(p) }
    const inbox = new ShareInbox({ groupDir: null, dataDir: data })
    expect(await inbox.receiveFiles(paths)).toBe(true)
    const t = await inbox.take()
    expect(t!.files.length).toBe(SHARE_LIMITS.files)
    expect(t!.leftOut.length).toBe(2)
  })

  test('nothing named: nothing held; a newer Send to replaces the one before', async () => {
    const inbox = new ShareInbox({ groupDir: null, dataDir: data })
    expect(await inbox.receiveFiles([])).toBe(false)
    writeFileSync(join(src, 'a.txt'), 'a')
    writeFileSync(join(src, 'b.txt'), 'b')
    await inbox.receiveFiles([join(src, 'a.txt')])
    await inbox.receiveFiles([join(src, 'b.txt')])
    expect((await inbox.take())!.files.map((f) => f.name)).toEqual(['b.txt'])
  })

  test('without a group folder (Windows) a share link names nothing', async () => {
    const inbox = new ShareInbox({ groupDir: null, dataDir: data })
    expect(await inbox.receive('3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f')).toBe(false)
  })
})
