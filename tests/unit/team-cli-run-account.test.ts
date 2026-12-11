// Team CLI tools PR 2b scope 6 (docs/AGENTS/plan/20261211-0119-team-cli-ai.md): the run account's path. A tool run's
// and an install run's output and exit files live in the run's host folder devenv/tr/<runId>/h, which no sandbox sees
// (mycel-ctl devenv-acl gives it to the run account from the arguments file only; its Go tests: TestToolRunKinds), and
// an install written by the run account is copied, not renamed, into a folder of the server account's, checked again
// as it is copied. The real run through run-wrap: tests/linux/team-cli-run-wrap.ts.
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { catalogEntry, type Pin } from '../../server/src/devenv/team-cli/catalog'
import { binOf, checkTree, copyCheckedTree, installTool, teamToolPaths, type InstallContext } from '../../server/src/devenv/team-cli/install'
import { toolRunPaths, toolSettings } from '../../server/src/devenv/team-cli/run'
import type { SpawnSpec, SrtSystem } from '../../server/src/devenv/srt/system'

const tmpDirs: string[] = []
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-acct-')); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }) })
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')

describe('the host folder of a tool run', () => {
  test('h is only in denyRead: never readable or writable in the sandbox', () => {
    const base = '/var/lib/mycel', p = toolRunPaths(base, 'abcdefghij012345')
    expect(p.host).toBe(`${base}/devenv/tr/abcdefghij012345/h`)
    const s = toolSettings(catalogEntry('gh')!, { base, teamRoot: '/t', installDir: `${base}/devenv/team-tools/gh/1.0.0`, home: p.home, work: p.work, tmp: p.tmp, host: p.host })
    expect(s.filesystem.denyRead).toContain(p.host)
    for (const a of [...s.filesystem.allowRead, ...s.filesystem.allowWrite]) {
      expect(p.host === a || p.host.startsWith(`${a}/`) || a.startsWith(`${p.host}/`), a).toBe(false)
    }
    // what the run account writes: home, work and its TMPDIR; the installed tool only to read
    expect(s.filesystem.allowWrite.sort()).toEqual([p.home, p.tmp, p.work].sort())
    // the server's environment file outside the base folder stays hidden (the /etc read would open it)
    expect(toolSettings(catalogEntry('gh')!, { base, teamRoot: '/t', installDir: '/i', home: p.home, work: p.work, tmp: p.tmp, host: p.host, id: 'mycel' }).filesystem.denyRead).toContain('/etc/default/mycel')
  })
})

describe('install on the run account path', () => {
  test('copyCheckedTree: modes of its own, links inside kept, links out, setuid bits, odd files and size refused', () => {
    const src = tmp()
    fs.mkdirSync(path.join(src, 'pkg', 'bin'), { recursive: true })
    fs.writeFileSync(path.join(src, 'pkg', 'bin', 'tool'), 'x'.repeat(100), { mode: 0o775 })
    fs.writeFileSync(path.join(src, 'pkg', 'README'), 'r', { mode: 0o666 })
    fs.symlinkSync('bin/tool', path.join(src, 'pkg', 'tool-link'))
    const dst = path.join(tmp(), 'copy')
    expect(copyCheckedTree(src, dst)).toBe(101)
    expect(fs.statSync(path.join(dst, 'pkg', 'bin', 'tool')).mode & 0o7777).toBe(0o755)
    expect(fs.statSync(path.join(dst, 'pkg', 'README')).mode & 0o7777).toBe(0o644)
    expect(fs.statSync(path.join(dst, 'pkg')).mode & 0o7777).toBe(0o755)
    expect(fs.readlinkSync(path.join(dst, 'pkg', 'tool-link'))).toBe('bin/tool')
    // a new inode: nothing the other account still holds is the installed file
    expect(fs.statSync(path.join(dst, 'pkg', 'bin', 'tool')).ino).not.toBe(fs.statSync(path.join(src, 'pkg', 'bin', 'tool')).ino)
    expect(checkTree(dst).problems).toEqual([])

    const out = path.join(tmp(), 'c2')
    fs.symlinkSync('../../../etc/passwd', path.join(src, 'pkg', 'out'))
    expect(() => copyCheckedTree(src, out)).toThrow(/a link out of the tree/)
    expect(fs.existsSync(out)).toBe(false)
    fs.rmSync(path.join(src, 'pkg', 'out'))
    expect(() => copyCheckedTree(src, path.join(tmp(), 'c3'), 50)).toThrow(/over 0 MB/)
    execFileSync('mkfifo', [path.join(src, 'pkg', 'fifo')])
    expect(() => copyCheckedTree(src, path.join(tmp(), 'c4'))).toThrow(/not a file, folder or link/)
    fs.rmSync(path.join(src, 'pkg', 'fifo'))
    fs.writeFileSync(path.join(src, 'suid'), 'y')
    execFileSync('chmod', ['4755', path.join(src, 'suid')])
    if (fs.statSync(path.join(src, 'suid')).mode & 0o4000) expect(() => copyCheckedTree(src, path.join(tmp(), 'c5'))).toThrow(/setuid/)
  })

  test('installTool with copyStage: the output and exit files in devenv/tr/<run>/h, the stage copied into place, nothing left', async () => {
    const base = tmp(), teamRoot = tmp()
    const gh = catalogEntry('gh')!
    const src = tmp()
    const binRel = gh.source.type === 'binary' ? gh.source.bin('9.9.9', 'linux-x64') : ''
    fs.mkdirSync(path.join(src, path.dirname(binRel)), { recursive: true })
    fs.writeFileSync(path.join(src, binRel), '#!/bin/sh\necho gh version 9.9.9\n', { mode: 0o755 })
    const archive = path.join(tmp(), 'a.tar.gz')
    execFileSync('tar', ['-czf', archive, '-C', src, binRel.split('/')[0]!])
    const pin: Pin = { version: '9.9.9', assets: { 'linux-x64': { url: 'https://github.com/cli/cli/releases/download/v9.9.9/x.tar.gz', sha256: sha256(fs.readFileSync(archive)) } } }
    const runs: SpawnSpec[] = []
    const stageInodes: number[] = []
    let n = 0
    const system = {
      spawn(s: SpawnSpec) {
        runs.push(s)
        const host = path.dirname(s.exitFile)
        // the run's host folder is this run's, outside every sandbox
        expect(host).toBe(path.join(base, 'devenv', 'tr', s.runId, 'h'))
        expect(path.dirname(s.stdoutFile)).toBe(host)
        const settings = JSON.parse(fs.readFileSync(s.settingsFile, 'utf8')) as { filesystem: { allowRead: string[]; allowWrite: string[]; denyRead: string[] } }
        for (const a of [...settings.filesystem.allowRead, ...settings.filesystem.allowWrite]) expect(host.startsWith(a)).toBe(false)
        if (++n === 1) {
          const stage = s.env.TRINA_STAGE!
          fs.copyFileSync(archive, path.join(stage, 'archive.tar.gz'))
          fs.mkdirSync(path.join(stage, 'pkg'))
          execFileSync('tar', ['-xzf', archive, '-C', path.join(stage, 'pkg')])
          stageInodes.push(fs.statSync(path.join(stage, 'pkg', binRel)).ino)
        } else fs.writeFileSync(s.stdoutFile, 'gh version 9.9.9\n')
        fs.writeFileSync(s.exitFile, '0\n')
        return { pid: 1, exited: Promise.resolve({ code: 0, signal: null }) }
      },
      stop: async () => {}, unit: async () => ({ state: '', result: '', memoryBytes: null }), units: async () => [], forget: async () => {},
      oomKills: () => null, cpuUsec: () => null, procs: () => [], selfTest: async () => '',
    } as SrtSystem
    let id = 0
    const ctx: InstallContext = { base, id: 'mycel', teamRoot, system, platform: 'linux-x64', copyStage: true, runId: () => `run${String(++id).padStart(13, '0')}` }
    const r = await installTool(ctx, gh, pin)
    expect(r.version).toBe('9.9.9')
    expect(runs.length).toBe(2)
    const dest = teamToolPaths(base).version('gh', '9.9.9')
    const bin = path.join(dest, binOf(gh, pin, 'linux-x64'))
    expect(fs.readFileSync(bin, 'utf8')).toContain('9.9.9')
    expect(fs.statSync(bin).ino).not.toBe(stageInodes[0])
    expect(fs.statSync(bin).mode & 0o777).toBe(0o755)
    expect(fs.statSync(dest).mode & 0o777).toBe(0o755)
    expect(fs.existsSync(path.join(dest, 'archive.tar.gz'))).toBe(false)
    expect(fs.readlinkSync(teamToolPaths(base).current('gh'))).toBe('9.9.9')
    // no staging, no copy beside the version, no run folder, no run file left
    expect(fs.readdirSync(teamToolPaths(base).staging)).toEqual([])
    expect(fs.readdirSync(teamToolPaths(base).tool('gh')).sort()).toEqual(['9.9.9', 'current'])
    expect(fs.readdirSync(path.join(base, 'devenv', 'tr'))).toEqual([])
    expect(fs.readdirSync(path.join(base, 'devenv', 'run'))).toEqual([])
  })
})
