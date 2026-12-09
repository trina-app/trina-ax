// file_upload of the person's own files through the local helper (docs/decisions/20261209-chrome-local-file-upload.md):
// the MCP reads only regular files by absolute path within the 25 MB cap, sends them in pieces under 1 MB, the helper
// relays only a session's own tickets, the extension puts the pieces together and gives the whole file once, and an
// older helper or extension is named instead of a call that would hang. Then the helper and the MCP end to end with a
// fake extension that reassembles the pieces the way the real one does (chrome-extension/src/local-files.ts).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { CHROME_LOCAL_ASK_MS, CHROME_LOCAL_CALL_MS, CHROME_LOCAL_FILE_CHUNK, CHROME_LOCAL_FILE_CHUNK_B64, CHROME_LOCAL_PROTOCOL, CHROME_UPLOAD_MAX_BYTES, LocalHostFrame, base64Bytes, protocolsMeet } from '@mycel/shared/chrome-local'
import { admitFromSession, FOREIGN_TICKET_TEXT, foreignTickets, runHost } from '../../chrome-extension/local/src/host'
import { LocalMcp, uploadBlocked } from '../../chrome-extension/local/src/mcp'
import { pathsFor } from '../../chrome-extension/local/src/paths'
import { frame, FrameReader } from '../../chrome-extension/local/src/native-io'
import { fileFrames, readUploadFiles, resolveUploadPath } from '../../chrome-extension/local/src/upload'
import { LOCAL_FILE_MS, LOCAL_FILES_MAX_BYTES, forgetLocalFiles, localFilesStaged, localFilesWatched, putLocalFile, sweepLocalFiles, takeLocalFile, dropLocalFiles } from '../../chrome-extension/src/local-files'
import { sameOrigin } from '../../chrome-extension/src/upload-names'

const DEV = CHROME_EXTENSION_IDS.dev
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const ticket = () => randomBytes(32).toString('base64url')

let dir: string
beforeAll(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcu-'))) })
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }) })

describe('which paths the MCP reads', () => {
  test('absolute, or ~ for the home; a relative path is refused', () => {
    expect(resolveUploadPath('~/Downloads/quote.pdf', '/Users/ann')).toBe('/Users/ann/Downloads/quote.pdf')
    expect(resolveUploadPath('~', '/Users/ann')).toBe('/Users/ann')
    expect(resolveUploadPath('  /tmp/a/../b.txt ', '/Users/ann')).toBe('/tmp/b.txt')
    expect(resolveUploadPath('Downloads/quote.pdf', '/Users/ann')).toBeNull()
    expect(resolveUploadPath('./quote.pdf', '/Users/ann')).toBeNull()
    expect(resolveUploadPath('~bob/x', '/Users/ann')).toBeNull()
    expect(resolveUploadPath('', '/Users/ann')).toBeNull()
    expect(resolveUploadPath('/tmp/a\0b', '/Users/ann')).toBeNull()
  })

  test('Windows forms: a drive or a share, ~\\ for the home; device paths and device names are refused before opening', () => {
    const home = 'C:\\Users\\ann'
    const w = (p: string) => resolveUploadPath(p, home, 'win32')
    expect(w('C:\\Users\\ann\\Downloads\\quote.pdf')).toBe('C:\\Users\\ann\\Downloads\\quote.pdf')
    expect(w('C:/Users/ann/quote.pdf')).toBe('C:\\Users\\ann\\quote.pdf')
    expect(w('~\\Downloads\\quote.pdf')).toBe('C:\\Users\\ann\\Downloads\\quote.pdf')
    expect(w('~/Downloads/quote.pdf')).toBe('C:\\Users\\ann\\Downloads\\quote.pdf')
    expect(w('\\\\server\\share\\quote.pdf')).toBe('\\\\server\\share\\quote.pdf')
    for (const bad of ['\\\\.\\PhysicalDrive0', '\\\\?\\C:\\x.pdf', '//./COM1', '//?/C:/x', 'C:\\Users\\ann\\NUL', 'C:\\x\\con.txt', 'C:\\x\\COM1.pdf', 'C:\\x\\lpt9', 'C:\\x\\Aux.', 'C:\\nul\\a.pdf', 'Downloads\\quote.pdf', 'C:quote.pdf', '\\quote.pdf']) expect(w(bad)).toBeNull()
    // the same names are plain files elsewhere
    expect(resolveUploadPath('/tmp/con.txt', '/Users/ann', 'darwin')).toBe('/tmp/con.txt')
    expect(resolveUploadPath('~\\x', '/Users/ann', 'darwin')).toBeNull()
  })

  test.skipIf(process.platform !== 'linux')('a file that says 0 bytes but streams on (/proc) is refused, not read to its end', async () => {
    expect(await readUploadFiles(['/proc/self/status'], dir)).toEqual({ error: expect.stringContaining('not a plain file of a known size') })
  })

  test('regular files only: a folder, a device, a pipe and a missing file are refused with a plain sentence', async () => {
    const f = path.join(dir, 'quote.pdf')
    fs.writeFileSync(f, 'PDF')
    const ok = await readUploadFiles([f, '~/quote.pdf'], dir)
    if (!('files' in ok)) throw new Error(ok.error)
    expect(ok.files.map((x) => [x.name, x.size, x.sha256])).toEqual([['quote.pdf', 3, sha(Buffer.from('PDF'))], ['quote.pdf', 3, sha(Buffer.from('PDF'))]])
    // each file its own ticket (the team ticket's format)
    expect(ok.files[0]!.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(ok.files[0]!.ticket).not.toBe(ok.files[1]!.ticket)
    expect(await readUploadFiles([dir], dir)).toEqual({ error: expect.stringContaining('is a folder') })
    expect(await readUploadFiles([path.join(dir, 'nope.pdf')], dir)).toEqual({ error: expect.stringContaining('There is no file at') })
    expect(await readUploadFiles(['quote.pdf'], dir)).toEqual({ error: expect.stringContaining('not a full path') })
    expect(await readUploadFiles([], dir)).toEqual({ error: expect.stringContaining('needs `paths`') })
    expect(await readUploadFiles('quote.pdf', dir)).toEqual({ error: expect.stringContaining('needs `paths`') })
    expect(await readUploadFiles(Array(21).fill(f), dir)).toEqual({ error: expect.stringContaining('At most 20 files') })
    if (process.platform !== 'win32') {
      expect(await readUploadFiles(['/dev/null'], dir)).toEqual({ error: expect.stringContaining('not a regular file') })
      const fifo = path.join(dir, 'pipe')
      spawnSync('mkfifo', [fifo])
      // never waits for a writer
      const t = Date.now()
      expect(await readUploadFiles([fifo], dir)).toEqual({ error: expect.stringContaining('not a regular file') })
      expect(Date.now() - t).toBeLessThan(2000)
    }
  })

  test('the 25 MB cap counts all the files of the call', async () => {
    expect(CHROME_UPLOAD_MAX_BYTES).toBe(25 * 1024 * 1024)
    const a = path.join(dir, 'a.bin')
    const b = path.join(dir, 'b.bin')
    fs.writeFileSync(a, Buffer.alloc(600))
    fs.writeFileSync(b, Buffer.alloc(600))
    expect('files' in (await readUploadFiles([a], dir, 1000))).toBe(true)
    const r = await readUploadFiles([a, b], dir, 1000)
    expect('error' in r && r.error).toContain('at most')
    // a real file just over 25 MB (sparse: no disk used)
    const big = path.join(dir, 'big.bin')
    fs.writeFileSync(big, '')
    fs.truncateSync(big, CHROME_UPLOAD_MAX_BYTES + 1)
    expect(await readUploadFiles([big], dir)).toEqual({ error: expect.stringContaining('at most 25 MB') })
  })
})

describe('pieces and putting them together', () => {
  test('each piece fits in one native message; the extension gets the exact bytes back once', () => {
    expect(CHROME_LOCAL_FILE_CHUNK % 3).toBe(0)
    const bytes = randomBytes(2_500_000)
    const t = ticket()
    const frames = fileFrames({ ticket: t, bytes })
    expect(frames.length).toBe(Math.ceil(bytes.length / CHROME_LOCAL_FILE_CHUNK))
    expect(frames.length).toBeGreaterThanOrEqual(4)
    for (const f of frames) {
      expect(f.data.length).toBeLessThanOrEqual(CHROME_LOCAL_FILE_CHUNK_B64)
      // what Chrome takes from a helper (the frame itself, with its JSON)
      expect(frame(f)).not.toBeNull()
      expect(LocalHostFrame.safeParse(f).success).toBe(true)
    }
    expect(frames.reduce((n, f) => n + base64Bytes(f.data), 0)).toBe(bytes.length)
    for (const f of frames) putLocalFile(f)
    const got = takeLocalFile(t)!
    expect(sha(got)).toBe(sha(bytes))
    // once only
    expect(takeLocalFile(t)).toBeNull()
  })

  test('an empty file is one piece', () => {
    const t = ticket()
    const frames = fileFrames({ ticket: t, bytes: Buffer.alloc(0) })
    expect(frames).toEqual([{ type: 'local.file', ticket: t, size: 0, offset: 0, data: '' }])
    putLocalFile(frames[0]!)
    expect(takeLocalFile(t)?.length).toBe(0)
  })

  test('a missing, out-of-order or overlong piece drops the file; a part is never given', () => {
    const bytes = randomBytes(CHROME_LOCAL_FILE_CHUNK * 2 + 10)
    const t1 = ticket()
    const f1 = fileFrames({ ticket: t1, bytes })
    putLocalFile(f1[0]!)
    putLocalFile(f1[2]!)
    expect(takeLocalFile(t1)).toBeNull()
    const t2 = ticket()
    const f2 = fileFrames({ ticket: t2, bytes })
    putLocalFile(f2[0]!)
    putLocalFile(f2[1]!)
    expect(takeLocalFile(t2)).toBeNull()
    const t3 = ticket()
    putLocalFile({ ticket: t3, size: 2, offset: 0, data: Buffer.from('abc').toString('base64') })
    expect(takeLocalFile(t3)).toBeNull()
    // a piece of a ticket that never started
    putLocalFile({ ticket: ticket(), size: 10, offset: 5, data: 'AAAA' })
    expect(localFilesStaged()).toBe(0)
  })

  test('staged files go after a while, when the helper goes, and the oldest first past the memory cap', () => {
    const t = ticket()
    putLocalFile({ ticket: t, size: 3, offset: 0, data: Buffer.from('abc').toString('base64') }, 1000)
    expect(takeLocalFile(t, 1000 + LOCAL_FILE_MS + 1)).toBeNull()
    const a = ticket()
    putLocalFile({ ticket: a, size: 1, offset: 0, data: 'YQ==' })
    dropLocalFiles()
    expect(takeLocalFile(a)).toBeNull()
    const first = ticket()
    const second = ticket()
    const third = ticket()
    putLocalFile({ ticket: first, size: CHROME_UPLOAD_MAX_BYTES, offset: 0, data: '' })
    putLocalFile({ ticket: second, size: CHROME_UPLOAD_MAX_BYTES, offset: 0, data: '' })
    expect(localFilesStaged()).toBe(2)
    expect(LOCAL_FILES_MAX_BYTES).toBe(2 * CHROME_UPLOAD_MAX_BYTES)
    // one more byte would pass the cap: the oldest goes, not the new one
    putLocalFile({ ticket: third, size: 1, offset: 0, data: 'YQ==' })
    expect(localFilesStaged()).toBe(2)
    expect(takeLocalFile(third)?.length).toBe(1)
    // a file over 25 MB is never staged
    putLocalFile({ ticket: ticket(), size: CHROME_UPLOAD_MAX_BYTES + 1, offset: 0, data: '' })
    expect(localFilesStaged()).toBe(1)
    dropLocalFiles()
  })
})

describe('how long staged files stay', () => {
  test('longer than the whole call, which may wait for several site questions', () => {
    expect(CHROME_LOCAL_CALL_MS).toBeGreaterThan(CHROME_LOCAL_ASK_MS)
    expect(LOCAL_FILE_MS).toBeGreaterThanOrEqual(CHROME_LOCAL_CALL_MS + 60_000)
    // the extension's site question and the MCP's call time are these constants, not numbers of their own
    expect(fs.readFileSync(path.join(import.meta.dir, '../../chrome-extension/src/local.ts'), 'utf8')).toContain('export const ASK_MS = CHROME_LOCAL_ASK_MS')
    expect(fs.readFileSync(path.join(import.meta.dir, '../../chrome-extension/local/src/mcp.ts'), 'utf8')).toContain('this.d.callMs ?? CHROME_LOCAL_CALL_MS')
  })
  test('a sweep runs only while something is staged; abandoned and dropped tickets go without a next upload', () => {
    dropLocalFiles()
    expect(localFilesWatched()).toBe(false)
    const t = ticket()
    putLocalFile({ ticket: t, size: 6, offset: 0, data: Buffer.from('abc').toString('base64') }, 1000)
    expect(localFilesWatched()).toBe(true)
    sweepLocalFiles(1000 + LOCAL_FILE_MS - 1)
    expect(localFilesStaged()).toBe(1)
    sweepLocalFiles(1000 + LOCAL_FILE_MS + 1)
    expect(localFilesStaged()).toBe(0)
    expect(localFilesWatched()).toBe(false)
    const a = ticket()
    const b = ticket()
    putLocalFile({ ticket: a, size: 1, offset: 0, data: 'YQ==' })
    putLocalFile({ ticket: b, size: 1, offset: 0, data: 'Yg==' })
    forgetLocalFiles([a])
    expect(takeLocalFile(a)).toBeNull()
    expect(takeLocalFile(b)?.length).toBe(1)
    expect(localFilesWatched()).toBe(false)
  })
})

describe('the page must stay the same origin', () => {
  test('scheme, host and port', () => {
    expect(sameOrigin('https://mail.example.com/compose', 'https://mail.example.com/other?x')).toBe(true)
    expect(sameOrigin('https://mail.example.com/', 'http://mail.example.com/')).toBe(false)
    expect(sameOrigin('https://mail.example.com/', 'https://mail.example.com:8443/')).toBe(false)
    expect(sameOrigin('https://mail.example.com/', 'https://evil.example/')).toBe(false)
    expect(sameOrigin('https://mail.example.com/', 'not a url')).toBe(false)
  })
})

describe('the helper relays pieces of a session\'s own tickets only', () => {
  const t = ticket()
  const mine = { calls: new Set<string>(), runs: new Set<string>(), histories: new Set<string>(), files: new Set<string>() }
  const theirs = { calls: new Set<string>(), runs: new Set<string>(), histories: new Set<string>(), files: new Set<string>() }
  test('the shape the extension takes, nothing more', () => {
    const owners = { calls: new Map(), files: new Map<string, unknown>() }
    expect(admitFromSession({ type: 'local.file', ticket: t, size: 3, offset: 0, data: 'YWJj', extra: 1 }, mine, owners)).toEqual({ type: 'local.file', ticket: t, size: 3, offset: 0, data: 'YWJj' })
    expect(admitFromSession({ type: 'local.file', ticket: 'short', size: 3, offset: 0, data: 'YWJj' }, mine, owners)).toBeNull()
    expect(admitFromSession({ type: 'local.file', ticket: t, size: CHROME_UPLOAD_MAX_BYTES + 1, offset: 0, data: '' }, mine, owners)).toBeNull()
    expect(admitFromSession({ type: 'local.file', ticket: t, size: 3, offset: 4, data: '' }, mine, owners)).toBeNull()
    expect(admitFromSession({ type: 'local.file', ticket: t, size: 3, offset: 0, data: 'A'.repeat(CHROME_LOCAL_FILE_CHUNK_B64 + 4) }, mine, owners)).toBeNull()
  })
  test('another session\'s ticket is dropped', () => {
    const owners = { calls: new Map(), files: new Map<string, unknown>([[t, mine]]) }
    expect(admitFromSession({ type: 'local.file', ticket: t, size: 3, offset: 0, data: 'YWJj' }, mine, owners)).not.toBeNull()
    expect(admitFromSession({ type: 'local.file', ticket: t, size: 3, offset: 0, data: 'YWJj' }, theirs, owners)).toBeNull()
  })
  test('a file_upload call may name only tickets its session sent', () => {
    const owners = { calls: new Map(), files: new Map<string, unknown>([[t, mine]]) }
    const call = (tickets: string[]) => ({ type: 'browser.call', call: { callId: 'c9', tool: 'file_upload', args: { ref: 'ref_1', files: tickets.map((x) => ({ ticket: x, name: 'a', size: 3, sha256: '0'.repeat(64) })) }, run: { id: 'mcp:local:x', title: 'Claude Code' } } })
    expect(admitFromSession(call([t]), mine, owners)).not.toBeNull()
    expect(foreignTickets(call([t]).call, theirs, owners.files)).toEqual([t])
    expect(admitFromSession(call([t]), theirs, owners)).toBeNull()
    // one never sent at all
    const unknown = ticket()
    expect(admitFromSession(call([t, unknown]), mine, owners)).toBeNull()
    // other tools carry no tickets
    expect(foreignTickets({ tool: 'navigate', args: { files: [{ ticket: unknown }] } }, mine, owners.files)).toEqual([])
  })
})

describe('older sides are named, never left waiting', () => {
  test('protocol 2 meets 1 for everything else', () => {
    expect(CHROME_LOCAL_PROTOCOL).toBe(2)
    expect(protocolsMeet({ protocol: 2, minProtocol: 1 }, { protocol: 1, minProtocol: 1 })).toBe(true)
  })
  test('an older helper still running, or an older extension', () => {
    expect(uploadBlocked({ protocol: 2, extProtocol: 2 })).toBeNull()
    expect(uploadBlocked({ protocol: 1, extVersion: '0.14.2' })).toContain('quit and reopen that browser')
    expect(uploadBlocked({ protocol: 2, extProtocol: 1, extVersion: '0.14.2' })).toContain('extension in this browser profile (version 0.14.2) is too old')
    expect(uploadBlocked({ protocol: 2 })).toContain('too old')
  })
})

/** a helper in this process with a fake extension of `protocol` on its stdin/stdout */
async function helperWithExtension(protocol: number, off = false) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcu-h-')))
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'tcu-ud-'))
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
  const p = pathsFor(home)
  fs.mkdirSync(p.base, { recursive: true, mode: 0o700 })
  fs.writeFileSync(p.devFlag, 'x')
  const store = path.join(ud, 'Default', 'Local Extension Settings', DEV)
  fs.mkdirSync(store, { recursive: true })
  fs.writeFileSync(path.join(store, '000003.log'), `...localMark${'U'.repeat(43)}...`)
  process.env.MYCEL_CHROME_DATA_DIRS = `chrome=${ud}`
  const ext = { stdin: new PassThrough(), stdout: new PassThrough() }
  const fromHost: Record<string, any>[] = []
  const reader = new FrameReader((m) => fromHost.push(m as Record<string, any>), () => {})
  ext.stdout.on('data', (c: Buffer) => reader.push(c))
  runHost({ paths: p, origin: `chrome-extension://${DEV}/`, stdin: ext.stdin, stdout: ext.stdout, exit: () => {} })
  ext.stdin.write(frame({ type: 'local.hello', protocol, minProtocol: 1, version: protocol >= 2 ? '0.15.0' : '0.14.2', mark: 'U'.repeat(43), ...(off ? { off: true } : {}) }))
  for (let i = 0; i < 100 && !fromHost.some((m) => m.type === 'local.ready' && m.profile); i++) await Bun.sleep(20)
  const mcp = new LocalMcp({ paths: p, env: { platform: 'darwin', home, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}` }, overrides: true }, ids: [DEV], callMs: 20_000 })
  await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } })
  /** a raw session on the helper's socket (as another AI app would be) */
  const session = async () => {
    const sock = net.connect(path.join(p.run, fs.readdirSync(p.run).find((f) => f.endsWith('.sock'))!))
    const lines: Record<string, any>[] = []
    let buf = ''
    sock.on('data', (c) => {
      buf += c.toString()
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1) }
    })
    for (let i = 0; i < 100 && !lines.length; i++) await Bun.sleep(10)
    return { lines, send: (m: unknown) => sock.write(`${JSON.stringify(m)}\n`), close: () => sock.destroy() }
  }
  return {
    ext, fromHost, mcp, session,
    close: () => { mcp.close(); ext.stdin.end(); delete process.env.MYCEL_CHROME_DATA_DIRS; for (const d of [home, ud]) fs.rmSync(d, { recursive: true, force: true }) },
  }
}

describe('helper and MCP server together (a fake extension)', () => {
  test('a 2.5 MB file arrives in pieces before the call, and the call names it by ticket, size and sha256', async () => {
    const h = await helperWithExtension(CHROME_LOCAL_PROTOCOL)
    try {
      const bytes = randomBytes(2_500_000)
      const f = path.join(dir, 'quote.pdf')
      fs.writeFileSync(f, bytes)
      const answer = h.mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'file_upload', arguments: { paths: [f], ref: 'ref_7', profile: 'Work' } } })
      let call: any
      for (let i = 0; i < 300 && !call; i++) { call = h.fromHost.find((m) => m.type === 'browser.call'); await Bun.sleep(20) }
      expect(call.call.tool).toBe('file_upload')
      expect(call.call.args.paths).toBeUndefined()
      expect(call.call.args.ref).toBe('ref_7')
      const [named] = call.call.args.files
      expect(named).toEqual({ ticket: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), name: 'quote.pdf', size: bytes.length, sha256: sha(bytes) })
      // the pieces came first, in order, each one a message Chrome takes; the extension's store gives the exact file
      const pieces = h.fromHost.filter((m) => m.type === 'local.file')
      expect(pieces.length).toBe(Math.ceil(bytes.length / CHROME_LOCAL_FILE_CHUNK))
      expect(h.fromHost.indexOf(pieces.at(-1)!)).toBeLessThan(h.fromHost.indexOf(call))
      for (const piece of pieces) {
        const parsed = LocalHostFrame.safeParse(piece)
        expect(parsed.success).toBe(true)
        if (parsed.success && parsed.data.type === 'local.file') putLocalFile(parsed.data)
      }
      expect(sha(takeLocalFile(named.ticket)!)).toBe(sha(bytes))
      h.ext.stdin.write(frame({ type: 'browser.result', result: { callId: call.call.callId, ok: true, content: [{ type: 'text', text: 'Attached 1 file to example.com (quote.pdf)' }] } }))
      const r = (await answer) as any
      expect(r.result.content[0].text).toContain('quote.pdf')
      // a path that is not a file: nothing goes to the browser
      const before = h.fromHost.length
      const bad = (await h.mcp.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'file_upload', arguments: { paths: [dir], ref: 'ref_7' } } })) as any
      expect(bad.result.isError).toBe(true)
      expect(bad.result.content[0].text).toContain('is a folder')
      expect(h.fromHost.length).toBe(before)
    } finally {
      h.close()
    }
  })

  test('an extension of protocol 1: the AI hears it is too old, nothing is sent', async () => {
    const h = await helperWithExtension(1)
    try {
      expect(h.fromHost.find((m) => m.type === 'local.ready')).toBeDefined()
      const f = path.join(dir, 'small.txt')
      fs.writeFileSync(f, 'hi')
      const r = (await h.mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'file_upload', arguments: { paths: [f], ref: 'ref_1' } } })) as any
      expect(r.result.isError).toBe(true)
      expect(r.result.content[0].text).toContain('(version 0.14.2) is too old to attach files')
      expect(h.fromHost.some((m) => m.type === 'local.file' || m.type === 'browser.call')).toBe(false)
    } finally {
      h.close()
    }
  })

  test('a session that closes with files no call took: the helper tells the extension to drop them', async () => {
    const h = await helperWithExtension(CHROME_LOCAL_PROTOCOL)
    try {
      const a = await h.session()
      const t1 = ticket()
      a.send({ type: 'local.file', ticket: t1, size: 3, offset: 0, data: 'YWJj' })
      for (let i = 0; i < 100 && !h.fromHost.some((m) => m.type === 'local.file'); i++) await Bun.sleep(10)
      a.close()
      let drop: any
      for (let i = 0; i < 100 && !drop; i++) { drop = h.fromHost.find((m) => m.type === 'local.fileDrop'); await Bun.sleep(10) }
      expect(drop).toEqual({ type: 'local.fileDrop', tickets: [t1] })
      expect(LocalHostFrame.safeParse(drop).success).toBe(true)
    } finally {
      h.close()
    }
  })

  test('a call naming another session\'s ticket is refused at once and never reaches the extension', async () => {
    const h = await helperWithExtension(CHROME_LOCAL_PROTOCOL)
    try {
      const a = await h.session()
      const b = await h.session()
      const t1 = ticket()
      const files = [{ ticket: t1, name: 'a.txt', size: 3, sha256: sha(Buffer.from('abc')) }]
      a.send({ type: 'local.file', ticket: t1, size: 3, offset: 0, data: 'YWJj' })
      await Bun.sleep(100)
      b.send({ type: 'browser.call', call: { callId: 'cb1', turnId: 't', chatId: 'c', tool: 'file_upload', args: { ref: 'ref_1', files }, deadline: Date.now() + 60_000, run: { id: 'mcp:local:bb', title: 'Other' } } })
      for (let i = 0; i < 100 && !b.lines.some((m) => m.type === 'browser.result'); i++) await Bun.sleep(10)
      const r = b.lines.find((m) => m.type === 'browser.result')!
      expect(r.result.callId).toBe('cb1')
      expect(r.result.content[0].text).toBe(FOREIGN_TICKET_TEXT)
      expect(h.fromHost.some((m) => m.type === 'browser.call')).toBe(false)
      // its own session may: the call passes and the ticket is the call's now (no drop when the session closes)
      a.send({ type: 'browser.call', call: { callId: 'ca1', turnId: 't', chatId: 'c', tool: 'file_upload', args: { ref: 'ref_1', files }, deadline: Date.now() + 60_000, run: { id: 'mcp:local:aa', title: 'Claude Code' } } })
      for (let i = 0; i < 100 && !h.fromHost.some((m) => m.type === 'browser.call'); i++) await Bun.sleep(10)
      expect(h.fromHost.find((m) => m.type === 'browser.call')!.call.callId).toBe('ca1')
      a.close()
      b.close()
      await Bun.sleep(150)
      expect(h.fromHost.some((m) => m.type === 'local.fileDrop')).toBe(false)
    } finally {
      h.close()
    }
  })

  test('a profile its person turned off: the helper passes on no file pieces', async () => {
    const h = await helperWithExtension(CHROME_LOCAL_PROTOCOL, true)
    try {
      const a = await h.session()
      a.send({ type: 'local.file', ticket: ticket(), size: 3, offset: 0, data: 'YWJj' })
      await Bun.sleep(150)
      a.close()
      await Bun.sleep(100)
      expect(h.fromHost.some((m) => m.type === 'local.file' || m.type === 'local.fileDrop')).toBe(false)
    } finally {
      h.close()
    }
  })
})
