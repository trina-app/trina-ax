// Component C: the file type check of every upload (server/src/uploads/file-type.ts, CASA 5.2.1,
// docs/decisions/20261202-casa-admin-mfa-uploads.md).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { extensionsOf, sniff, uploadTypeProblem } from '../../server/src/uploads/file-type'
import { harness, withOwner, type Client, type Harness } from './a-lib'

const bytes = (...xs: number[]) => new Uint8Array(xs)
const text = (s: string) => new TextEncoder().encode(s)
/** a minimal Windows PE header: MZ, e_lfanew at 0x3c -> "PE\0\0" at 0x40 */
function pe(): Uint8Array {
  const b = new Uint8Array(0x48)
  b[0] = 0x4d; b[1] = 0x5a; b[0x3c] = 0x40
  b.set([0x50, 0x45, 0, 0], 0x40)
  return b
}
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13)
const ELF = bytes(0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0)
const MACHO = bytes(0xcf, 0xfa, 0xed, 0xfe, 7, 0, 0, 1)
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04, 20, 0)
const WAV = text('RIFF\x24\x00\x00\x00WAVEfmt ')
const WEBM = bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f)
const M4A = text('\x00\x00\x00\x20ftypM4A ')

describe('the check', () => {
  test('extensions', () => {
    expect(extensionsOf('report.pdf.exe')).toEqual(['pdf', 'exe'])
    expect(extensionsOf('Setup.EXE. ')).toEqual(['exe'])
    expect(extensionsOf('C:\\x\\run.bat')).toEqual(['bat'])
    expect(extensionsOf('README')).toEqual([])
  })
  test('signatures', () => {
    expect(sniff(pe())).toBe('pe')
    expect(sniff(ELF)).toBe('elf')
    expect(sniff(MACHO)).toBe('macho')
    expect(sniff(PNG)).toBe('png')
    expect(sniff(ZIP)).toBe('zip')
    expect(sniff(WAV)).toBe('wav')
    expect(sniff(WEBM)).toBe('webm')
    expect(sniff(M4A)).toBe('mp4')
    expect(sniff(text('MZ is just text here'))).toBeNull()
    expect(sniff(text('hello'))).toBeNull()
  })
  test('denylist, native programs whatever the name, signature must match the name', () => {
    for (const n of ['setup.exe', 'run.bat', 'a.cmd', 'x.ps1', 'y.vbs', 'z.msi', 'tool.jar', 'link.lnk', 'evil.pdf.exe', 'page.hta', 'k.reg']) expect(uploadTypeProblem(n, text('x'))).toBe('blocked_extension')
    // only the last extension decides
    for (const n of ['acme.com.pdf', 'Visa.application.form.pdf', 'x.exe.txt', 'setup.msi.zip']) expect(uploadTypeProblem(n, text('x'))).toBeNull()
    // a Java class file shares CAFEBABE with a macOS universal binary: told apart by the count after it
    expect(uploadTypeProblem('Main.class', bytes(0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 0x41))).toBeNull()
    expect(uploadTypeProblem('tool', bytes(0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2))).toBe('executable_content')
    expect(uploadTypeProblem('notes.txt', pe())).toBe('executable_content')
    expect(uploadTypeProblem('photo.png', ELF)).toBe('executable_content')
    expect(uploadTypeProblem('bin', MACHO)).toBe('executable_content')
    expect(uploadTypeProblem('photo.png', text('<script>alert(1)</script>'))).toBe('type_mismatch')
    expect(uploadTypeProblem('doc.pdf', text('<html>'))).toBe('type_mismatch')
    expect(uploadTypeProblem('sheet.xlsx', text('\ufeff <?xml version="1.0"?>'))).toBe('type_mismatch')
    // not markup: kept as data (served as a download with nosniff anyway)
    expect(uploadTypeProblem('sheet.xlsx', text('not a zip'))).toBeNull()
    expect(uploadTypeProblem('photo.png', PNG)).toBeNull()
    expect(uploadTypeProblem('sheet.xlsx', ZIP)).toBeNull()
    expect(uploadTypeProblem('sheet.xlsx', bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toBeNull()
    expect(uploadTypeProblem('doc.pdf', text('\n%PDF-1.7'))).toBeNull()
    expect(uploadTypeProblem('script.sh', text('#!/bin/sh\necho hi'))).toBeNull()
    expect(uploadTypeProblem('page.html', text('<html></html>'))).toBeNull()
    expect(uploadTypeProblem('empty.png', new Uint8Array(0))).toBeNull()
  })
  test('voice input: sound and video pass, a page or a program is refused', () => {
    expect(uploadTypeProblem('memo.wav', WAV, 'audio')).toBeNull()
    expect(uploadTypeProblem('blob', WEBM, 'audio')).toBeNull()
    expect(uploadTypeProblem('memo.m4a', M4A, 'audio')).toBeNull()
    expect(uploadTypeProblem('memo.wav', text('<html><script>'), 'audio')).toBe('not_audio')
    expect(uploadTypeProblem('memo.wav', pe(), 'audio')).toBe('executable_content')
  })
})

describe('every upload surface refuses', () => {
  let h: Harness
  let owner: Client
  beforeAll(async () => { h = await harness('upload-file-type'); owner = await withOwner(h) })
  afterAll(() => h.close())

  const form = (name: string, data: Uint8Array, fields: Record<string, string> = {}) => {
    const f = new FormData()
    for (const [k, v] of Object.entries(fields)) f.set(k, v)
    f.set('file', new File([Buffer.from(data)], name))
    return f
  }
  const post = async (p: string, body: FormData) => {
    const headers: Record<string, string> = { 'x-mycel-csrf': '1' }
    if (owner.cookie) headers.cookie = owner.cookie
    const res = await h.fetch(p, { method: 'POST', headers, body })
    return { status: res.status, body: await res.json().catch(() => null) }
  }

  test('team files: a program by name or content refused, a real picture and a text file kept', async () => {
    const exe = await post('/api/files/upload', form('setup.exe', text('x'), { folder: '' }))
    expect(exe.status).toBe(400)
    expect(exe.body.error.fields['body.file']).toBe('blocked_extension')
    // the name field counts as well as the part's name
    const renamed = await post('/api/files/upload', form('fine.txt', text('x'), { folder: '', name: 'run.bat' }))
    expect(renamed.status).toBe(400)
    const elf = await post('/api/files/upload', form('notes.txt', ELF, { folder: '' }))
    expect(elf.body.error.fields['body.file']).toBe('executable_content')
    const fake = await post('/api/files/upload', form('photo.png', text('<svg onload=alert(1)>'), { folder: '' }))
    expect(fake.body.error.fields['body.file']).toBe('type_mismatch')
    const ok = await post('/api/files/upload', form('photo.png', PNG, { folder: '' }))
    expect(ok.status).toBe(201)
    const txt = await post('/api/files/upload', form('notes.txt', text('hello'), { folder: '' }))
    expect(txt.status).toBe(201)
  })

  test('chunked uploads: a program refused at the start by its name', async () => {
    const r = await owner.try('POST', '/api/upload-sessions', { target: { kind: 'path', path: 'tool.msi', onExists: 'rename' }, size: 10, sha256: 'a'.repeat(64) })
    expect(r.status).toBe(400)
    expect(r.body.error.fields['body.target']).toBe('blocked_extension')
  })

  test('a program cannot come in as text and be renamed, copied or saved under its name', async () => {
    expect((await post('/api/files/upload', form('run.txt', text('echo hi'), { folder: '' }))).status).toBe(201)
    const mv = await owner.try('POST', '/api/files/move', { from: 'run.txt', to: 'run.bat' })
    expect(mv.status).toBe(400)
    expect(mv.body.error.fields['body.to']).toBe('blocked_extension')
    expect((await owner.try('POST', '/api/files/copy', { from: 'run.txt', to: 'run.cmd' })).status).toBe(400)
    const save = await owner.try('PUT', '/api/files/content', { path: 'new.ps1', content: 'Write-Host hi', baseSha256: null })
    expect(save.status).toBe(400)
    expect(save.body.error.fields['body.path']).toBe('blocked_extension')
    // a rename that keeps a harmless extension still works
    expect((await owner.try('POST', '/api/files/move', { from: 'run.txt', to: 'renamed.txt' })).status).toBe(200)
  })
})
