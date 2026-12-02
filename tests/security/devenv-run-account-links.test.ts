// The dev environment's run account (docs/decisions/20261202-devenv-run-account.md) owns a preview helper's folder
// (devenv/rt/<id>) while the helper runs. A run of that account that escapes srt may put links there: in place of the
// helper's output file (the server shows its first characters as the preview's error) or of its socket (the preview
// gateway sends the viewer's requests to it). The server must never follow them to a secret or to a socket of its own
// (review of #951, HIGH 1). The same probes as the run account itself are P13 in tests/linux/srt-axrun.ts (Docker).
// Its other finding (HIGH 2, a group's skills/ swapped by a rename) is the ACL policy: native/cmd/mycel-ctl
// devenvacl_test.go TestTeamRule, and P12 in tests/linux/srt-axrun.ts.
import { afterAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { heldSocket, readOwnText } from '../../server/src/devenv/srt/held'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'held-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const SECRET = 'SECRET-held-7a1c'
const secret = path.join(dir, 'master.key')
fs.writeFileSync(secret, SECRET)

describe('a preview helper\'s output file', () => {
  test('a link in its place is not followed', () => {
    fs.symlinkSync(secret, path.join(dir, 'out-link'))
    expect(readOwnText(path.join(dir, 'out-link'), 4096)).toBe('')
  })
  test('a second name of another file (a hard link) is not read', () => {
    fs.linkSync(secret, path.join(dir, 'out-hard'))
    expect(readOwnText(path.join(dir, 'out-hard'), 4096)).toBe('')
  })
  test('a fifo does not hang the server', () => {
    const f = path.join(dir, 'out-fifo')
    if (Bun.spawnSync(['mkfifo', f]).exitCode !== 0) return
    expect(readOwnText(f, 4096)).toBe('')
  })
  test('the helper\'s own file is read, at most max bytes', () => {
    fs.writeFileSync(path.join(dir, 'out'), 'ready\nmore')
    expect(readOwnText(path.join(dir, 'out'), 6)).toBe('ready\n')
  })
})

describe('a preview helper\'s socket', () => {
  test('elsewhere than Linux the path is used as it is', () => {
    expect(heldSocket('/x/p.sock', 'darwin')?.path).toBe('/x/p.sock')
  })
  test.skipIf(process.platform !== 'linux')('a link in its place is refused; a plain file too', () => {
    fs.symlinkSync('/run/dbus/system_bus_socket', path.join(dir, 'p.sock'))
    expect(heldSocket(path.join(dir, 'p.sock'))).toBeNull()
    fs.writeFileSync(path.join(dir, 'file.sock'), '')
    expect(heldSocket(path.join(dir, 'file.sock'))).toBeNull()
    expect(heldSocket(path.join(dir, 'none.sock'))).toBeNull()
  })
  test.skipIf(process.platform !== 'linux')('the real socket is reached through its held descriptor, a new connection each time', async () => {
    const sock = path.join(dir, 'real.sock')
    let n = 0
    const srv = Bun.serve({ unix: sock, fetch: () => new Response(`ok-${++n}`) })
    try {
      for (const want of ['ok-1', 'ok-2']) {
        const h = heldSocket(sock)!
        expect(h.path).toMatch(/^\/proc\/self\/fd\/\d+$/)
        try { expect(await (await fetch('http://localhost/', { unix: h.path, keepalive: false } as RequestInit)).text()).toBe(want) } finally { h.close() }
      }
    } finally { srv.stop(true) }
  })
})

describe('the server uses them', () => {
  const read = (rel: string) => fs.readFileSync(path.join(import.meta.dir, '..', '..', rel), 'utf8')
  test('the preview gateway connects through heldSocket, never by the path; no connection kept', () => {
    const p = read('server/src/devenv/preview.ts')
    expect(p).toContain('heldSocket(socket)')
    expect(p).toContain('unix: h.path, keepalive: false')
    expect(p).not.toMatch(/unix: socket\b/)
  })
  test('the helper\'s output and the self test\'s exit file are read by readOwnText', () => {
    const s = read('server/src/devenv/srt/system.ts')
    expect(s).toContain('readOwnText(out, ')
    expect(s).toContain('readOwnText(exitFile, ')
    expect(s).not.toMatch(/readFileSync\((out|exitFile)\b/)
  })
})
