// Folder sync, PR 1a: the git runner, the tree rules, media by magic bytes and the send zip's caps
// (docs/decisions/20261202-folder-sync.md; server/src/sync/git.ts, tree.ts, media.ts, zip.ts).
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { gitEnv } from '../../server/src/devenv/srt/git-guard'
import { configureSyncGit, EMPTY_TREE, gitRunEnv, parseGitVersion, runGit, SYNC_CONFIG, syncGit } from '../../server/src/sync/git'
import { blobOid, checkEntries, GitRepo } from '../../server/src/sync/tree'
import { mediaKind, repoFile } from '../../server/src/sync/media'
import { BadZip, readSendZip } from '../../server/src/sync/zip'

let dir: string
let realGit: string
const repoAt = (name: string) => new GitRepo(path.join(dir, name), path.join(dir, 'home'), path.join(dir, 'tmp'))

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b-sync-git-'))
  fs.mkdirSync(path.join(dir, 'home'))
  configureSyncGit(undefined)
  const g = syncGit()
  if (g.state !== 'ok') throw new Error('these tests need system git 2.38 or newer')
  realGit = g.bin
})
afterAll(() => { configureSyncGit(undefined); fs.rmSync(dir, { recursive: true, force: true }) })
afterEach(() => configureSyncGit(undefined))

/** A fake git that says it is `version` and runs the real one for everything else. */
function fakeGit(version: string): string {
  const f = path.join(dir, `git-${version}`)
  fs.writeFileSync(f, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "git version ${version}"; exit 0; fi\nexec "${realGit}" "$@"\n`, { mode: 0o755 })
  return f
}

/** A commit with these files (path -> text), through the repo's own plumbing. */
async function commitFiles(repo: GitRepo, files: Record<string, string>): Promise<{ tree: string; commit: string }> {
  await repo.init()
  const entries = Object.entries(files).map(([p, t]) => ({ path: p, mode: '100644' as const, oid: blobOid(Buffer.from(t)) }))
  await repo.writeBlobs(Object.values(files).map((t) => Buffer.from(t)))
  const tree = await repo.buildTree(entries)
  return { tree, commit: await repo.commit(tree, [], { name: 'u1', email: 'u1@users.invalid' }, '1 file changed on a computer') }
}

describe('the git runner', () => {
  test('one GIT_CONFIG_COUNT: gitEnv()\'s pairs then the sync\'s, nothing from the server\'s environment', () => {
    const base = gitEnv()
    const env = gitRunEnv('/home-x')
    const n = Number(base.GIT_CONFIG_COUNT)
    expect(Number(env.GIT_CONFIG_COUNT)).toBe(n + SYNC_CONFIG.length)
    const keys = Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => env[`GIT_CONFIG_KEY_${i}`])
    expect(keys).toContain('core.hooksPath')
    expect(keys).toContain('safe.bareRepository')
    expect(keys).toContain('protocol.allow')
    expect(keys).toContain('attr.tree')
    expect(env).toMatchObject({ PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/home-x', LANG: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' })
    for (const k of Object.keys(env)) expect(['GIT_DIR', 'GIT_CONFIG_PARAMETERS', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_EXEC_PATH', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']).not.toContain(k)
    expect(() => gitRunEnv('/h', { GIT_DIR: '/x' })).toThrow()
  })

  test('an inherited GIT_DIR, GIT_CONFIG_PARAMETERS, GIT_ALTERNATE_OBJECT_DIRECTORIES or GIT_EXEC_PATH has no effect; only command-line config applies', async () => {
    const other = repoAt('other.git')
    await other.init()
    const saved = { ...process.env }
    Object.assign(process.env, {
      GIT_DIR: other.dir, GIT_CONFIG_PARAMETERS: "'protocol.allow'='always' 'core.hookspath'='/tmp'", GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(other.dir, 'objects'),
      GIT_EXEC_PATH: '/nonexistent', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'evil',
    })
    try {
      const repo = repoAt('env.git')
      const { commit } = await commitFiles(repo, { 'a.txt': 'hi\n' })
      expect(await repo.ref('refs/heads/main')).toBeNull()
      expect(await repo.casRef('refs/heads/main', commit, null)).toBe(true)
      // the commit is in this repo, not in GIT_DIR's
      expect(await repo.hasCommit(commit)).toBe(true)
      expect(await other.hasCommit(commit)).toBe(false)
      const list = (await repo.run(['config', '--list', '--show-origin'])).stdout.toString()
      expect(list).toContain('protocol.allow=never')
      expect(list).toContain('core.hookspath=/dev/null')
      expect(list).not.toContain('user.name=evil')
      expect(list).not.toContain('protocol.allow=always')
      // no system or global file: every setting comes from the command line or the repo's own config
      for (const line of list.trim().split('\n')) expect(line.startsWith('command line:') || line.startsWith(`file:${repo.dir}/config`) || line.startsWith('file:config')).toBe(true)
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
      Object.assign(process.env, saved)
    }
  })

  test('no hooks run (a planted reference-transaction hook and a repo hooksPath), no network', async () => {
    const repo = repoAt('hooks.git')
    const { commit } = await commitFiles(repo, { 'a.txt': 'x\n' })
    const marker = path.join(dir, 'hook-ran')
    fs.mkdirSync(path.join(repo.dir, 'hooks'), { recursive: true })
    for (const h of ['reference-transaction', 'post-update', 'pre-receive']) fs.writeFileSync(path.join(repo.dir, 'hooks', h), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
    fs.appendFileSync(path.join(repo.dir, 'config'), `[core]\n\thooksPath = ${path.join(repo.dir, 'hooks')}\n`)
    expect(await repo.casRef('refs/heads/main', commit, null)).toBe(true)
    expect(fs.existsSync(marker)).toBe(false)
    // no remote of any kind
    const other = repoAt('remote.git')
    await other.init()
    await expect(repo.run(['fetch', `file://${other.dir}`, 'main'])).rejects.toThrow(/not allowed|transport/)
  })

  test('a planted .gitattributes filter is not run, also on a git below 2.43; a tree with .gitattributes fails validTree', async () => {
    for (const bin of [realGit, fakeGit('2.39.5')]) {
      configureSyncGit(bin)
      const g = syncGit()
      expect(g.state).toBe('ok')
      if (g.state === 'ok') expect(g.attrTree).toBe(bin === realGit ? (parseGitVersion((await runGit({ repo: dir, home: path.join(dir, 'home'), args: ['--version'] })).stdout.toString())![1]! >= 43) : false)
      const repo = repoAt(`attr-${path.basename(bin)}.git`)
      await repo.init()
      const marker = path.join(dir, `filter-ran-${path.basename(bin)}`)
      fs.mkdirSync(path.join(repo.dir, 'info'), { recursive: true })
      fs.writeFileSync(path.join(repo.dir, 'info', 'attributes'), '* filter=evil diff=evil\n')
      fs.appendFileSync(path.join(repo.dir, 'config'), `[filter "evil"]\n\tclean = touch ${marker}\n\tsmudge = touch ${marker}\n[diff "evil"]\n\ttextconv = touch ${marker}\n`)
      const attrs = Buffer.from('* filter=evil\n')
      const a = Buffer.from('a\n'), b = Buffer.from('b\n')
      await repo.writeBlobs([attrs, a, b])
      const t1 = await repo.buildTree([{ path: '.gitattributes', mode: '100644', oid: blobOid(attrs) }, { path: 'x.txt', mode: '100644', oid: blobOid(a) }])
      const t2 = await repo.buildTree([{ path: 'x.txt', mode: '100644', oid: blobOid(b) }])
      // the sync's own calls: a diff between trees, blob reads, a listing
      await repo.diff(null, await repo.commit(t1, [], { name: 'u', email: 'u@users.invalid' }, 'm'))
      await repo.blob(blobOid(a))
      await repo.run(['diff', '--stat', t1, t2])
      expect(fs.existsSync(marker)).toBe(false)
      const v = await repo.validTree(t1, [])
      expect(v).toMatchObject({ ok: false, path: '.gitattributes' })
    }
  })

  test('git missing: sync off; Apple\'s stub (exit 69) and a git below 2.38 count as no usable git', async () => {
    configureSyncGit(null)
    expect(syncGit()).toEqual({ state: 'missing' })
    await expect(runGit({ repo: dir, home: dir, args: ['--version'] })).rejects.toThrow(/missing/)
    const stub = path.join(dir, 'stub-git')
    fs.writeFileSync(stub, '#!/bin/sh\nexit 69\n', { mode: 0o755 })
    configureSyncGit(stub)
    expect(syncGit().state).toBe('missing')
    configureSyncGit(fakeGit('2.30.1'))
    expect(syncGit()).toMatchObject({ state: 'old', version: '2.30.1' })
  })

  test('a call over its time limit is killed with its process group', async () => {
    const slow = path.join(dir, 'slow-git')
    fs.writeFileSync(slow, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "git version 2.45.0"; exit 0; fi\nsleep 30\n`, { mode: 0o755 })
    configureSyncGit(slow)
    const t = Date.now()
    await expect(runGit({ repo: dir, home: dir, args: ['status'], timeoutMs: 300 })).rejects.toThrow(/timeout/)
    expect(Date.now() - t).toBeLessThan(10_000)
  })
})

describe('validTree', () => {
  test('refuses a link (120000), a submodule (160000), an excluded name, .system at the top, a bad name and a fold collision', async () => {
    const repo = repoAt('valid.git')
    await repo.init()
    const x = Buffer.from('x\n')
    await repo.writeBlobs([x])
    const oid = blobOid(x)
    const { commit } = await commitFiles(repo, { 'k.txt': 'k\n' })
    const cases: [string, { path: string; mode: string; oid: string }[]][] = [
      ['link', [{ path: 'logo.png', mode: '120000', oid }]],
      ['submodule', [{ path: 'lib', mode: '160000', oid: commit }]],
      ['excluded (generated)', [{ path: 'node_modules/a.js', mode: '100644', oid }]],
      ['excluded (env)', [{ path: '.env', mode: '100644', oid }]],
      ['excluded (git)', [{ path: 'src/.GitModules', mode: '100644', oid }]],
      ['excluded (system)', [{ path: '.system/x', mode: '100644', oid }]],
      ['format character', [{ path: 'a‮b.txt', mode: '100644', oid }]],
      ['device name', [{ path: 'COM¹.txt', mode: '100644', oid }]],
      ['names that fold to one', [{ path: 'Logo.txt', mode: '100644', oid }, { path: 'logo.txt', mode: '100644', oid }]],
    ]
    for (const [reason, entries] of cases) {
      // the index takes any mode; the tree is built as git would store it
      const index = path.join(dir, 'tmp', `idx-${reason.replace(/\W/g, '')}`)
      fs.mkdirSync(path.dirname(index), { recursive: true })
      await repo.run(['read-tree', '--empty'], { env: { GIT_INDEX_FILE: index } })
      await repo.run(['update-index', '-z', '--index-info'], { env: { GIT_INDEX_FILE: index }, input: Buffer.concat(entries.map((e) => Buffer.from(`${e.mode} ${e.oid}\t${e.path}\0`))) })
      const tree = (await repo.run(['write-tree'], { env: { GIT_INDEX_FILE: index } })).stdout.toString().trim()
      const v = await repo.validTree(tree, [])
      expect({ reason, ok: v.ok }).toEqual({ reason, ok: false })
      if (!v.ok) expect(v.reason).toBe(reason)
    }
    // a good tree passes; the empty tree too
    expect((await repo.validTree(await repo.buildTree([{ path: 'src/a.js', mode: '100755', oid }]), [])).ok).toBe(true)
    expect((await repo.validTree(EMPTY_TREE, [])).ok).toBe(true)
    // a path under a limited subfolder
    expect(checkEntries([{ mode: '100644', path: 'finance/x.txt' }], ['finance'])).toMatchObject({ ok: false, reason: 'limited folder' })
  })
})

describe('media by magic bytes', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16])
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8)])
  test('a picture, video or audio file only when the bytes and the extension agree', () => {
    expect(mediaKind('a/logo.png', png)).toBe('picture')
    expect(mediaKind('photo.JPG', jpeg)).toBe('picture')
    expect(mediaKind('clip.mp4', mp4)).toBe('video')
    expect(mediaKind('song.mp3', Buffer.from('ID3\x04\x00'))).toBe('audio')
    // a .png holding JavaScript is code; a PNG named .js is code
    expect(mediaKind('logo.png', Buffer.from('alert(1)//'))).toBeNull()
    expect(mediaKind('logo.js', png)).toBeNull()
    // SVG, HTML and XML are code, whatever the name
    expect(mediaKind('logo.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="text:/etc/passwd"/></svg>'))).toBeNull()
    expect(mediaKind('page.html', Buffer.from('<!doctype html>'))).toBeNull()
    expect(mediaKind('data.xml', Buffer.from('<?xml version="1.0"?>'))).toBeNull()
  })
  test('the repo keeps code up to 5 MB and media up to 1 MB', () => {
    expect(repoFile(5 * 1024 * 1024, null)).toBe(true)
    expect(repoFile(5 * 1024 * 1024 + 1, null)).toBe(false)
    expect(repoFile(1024 * 1024, 'picture')).toBe(true)
    expect(repoFile(1024 * 1024 + 1, 'video')).toBe(false)
  })
})

/** A zip of stored entries, with knobs to break it. */
export function rawZip(entries: { name: string | Buffer; data: Buffer; localName?: string; mode?: number; crc?: number; size?: number; utf8?: boolean }[]): Buffer {
  const crc = (b: Buffer) => (zlib as unknown as { crc32: (d: Uint8Array) => number }).crc32(b) >>> 0
  const locals: Buffer[] = [], centrals: Buffer[] = []
  let off = 0
  for (const e of entries) {
    const name = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name)
    const lname = e.localName !== undefined ? Buffer.from(e.localName) : name
    const c = e.crc ?? crc(e.data)
    const size = e.size ?? e.data.length
    const flags = e.utf8 === false ? 0 : 0x800
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(0, 8)
    lh.writeUInt32LE(c, 14); lh.writeUInt32LE(e.data.length, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(lname.length, 26)
    locals.push(lh, lname, e.data)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8)
    ch.writeUInt32LE(c, 16); ch.writeUInt32LE(e.data.length, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28)
    ch.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42)
    centrals.push(ch, name)
    off += 30 + lname.length + e.data.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
  return Buffer.concat([...locals, cd, end])
}

describe('the send zip', () => {
  test('files, with the executable bit; a folder entry is ignored', () => {
    const z = rawZip([{ name: 'src/', data: Buffer.alloc(0), mode: 0o040755 }, { name: 'src/run.sh', data: Buffer.from('#!/bin/sh\n'), mode: 0o100755 }, { name: 'a.txt', data: Buffer.from('a') }])
    expect(readSendZip(z).map((f) => [f.path, f.exec])).toEqual([['src/run.sh', true], ['a.txt', false]])
  })
  test('caps on real bytes; duplicate names, two names per entry, not UTF-8, links and a wrong check sum are refused', () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1)
    expect(() => readSendZip(rawZip([{ name: 'big.bin', data: big }]))).toThrow(BadZip)
    // an entry that says it is small but is not: its size and check sum fail
    expect(() => readSendZip(rawZip([{ name: 'a.bin', data: Buffer.alloc(100), size: 10 }]))).toThrow(BadZip)
    // total and count (small caps here: the real ones are 45 MB and 5,000)
    expect(() => readSendZip(rawZip([{ name: 'a', data: Buffer.alloc(60) }, { name: 'b', data: Buffer.alloc(60) }]), { total: 100, entry: 100, entries: 10 })).toThrow(BadZip)
    expect(() => readSendZip(rawZip([{ name: 'a', data: Buffer.alloc(1) }, { name: 'b', data: Buffer.alloc(1) }, { name: 'c', data: Buffer.alloc(1) }]), { total: 100, entry: 100, entries: 2 })).toThrow(BadZip)
    expect(() => readSendZip(rawZip([{ name: 'a.txt', data: Buffer.from('1') }, { name: 'a.txt', data: Buffer.from('2') }]))).toThrow(/two entries/)
    expect(() => readSendZip(rawZip([{ name: 'a.txt', data: Buffer.from('1'), localName: 'b.txt' }]))).toThrow(/two names/)
    expect(() => readSendZip(rawZip([{ name: Buffer.from([0x61, 0xff, 0x62]), data: Buffer.from('1'), utf8: false }]))).toThrow(/UTF-8/)
    expect(() => readSendZip(rawZip([{ name: 'l', data: Buffer.from('/etc/passwd'), mode: 0o120777 }]))).toThrow(/link/)
    expect(() => readSendZip(rawZip([{ name: 'a.txt', data: Buffer.from('1'), crc: 1 }]))).toThrow(/check sum/)
    // a decomposed and a composed name are one name
    expect(() => readSendZip(rawZip([{ name: 'é.txt', data: Buffer.from('1') }, { name: 'é.txt', data: Buffer.from('2') }]))).toThrow(/two entries/)
  })
})
