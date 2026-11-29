// Dev environment: the parts that do not need a runner (cwd, login commands, snapshots, the step label), the purge of
// old rows, and the load order of the modules. box_shell, the queue and the tracker are tested against a fake system
// in dev-env-srt.test.ts and dev-env-queue.test.ts.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startHarness, type Harness } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { diffSnapshots, openFilePath, readInside, skipName, takeSnapshot, SnapshotStore } from '../../server/src/devenv/snapshot'
import { boxCwd, sharedUsesCredentials, usesCredentials } from '../../server/src/devenv/tool'
import { purgeOldJobs } from '../../server/src/devenv/jobs'
import { stepLabel } from '@mycel/shared'

setDefaultTimeout(40_000)

describe('pure parts', () => {
  test('cwd stays inside the project folder', () => {
    expect(boxCwd(undefined)).toBe('')
    expect(boxCwd('./src/')).toBe('src')
    expect(boxCwd('a/../../etc')).toBeNull()
    expect(boxCwd('/etc')).toBe('etc') // leading slashes are taken off: relative to /work
    expect(boxCwd('a//b')).toBeNull()
  })
  test('commands that can use a login', () => {
    for (const c of ['git push origin main', 'cd x && git pull', 'npm publish', 'ssh host', 'gh pr create', 'docker login']) expect(usesCredentials(c)).toBe(true)
    for (const c of ['git status', 'git commit -m x', 'npm install', 'npm run dev', 'echo github']) expect(usesCredentials(c)).toBe(false)
  })
  test('a shared chat clones a public repository over https; every other login command and address stays refused (audit F)', () => {
    for (const c of [
      'git clone https://github.com/anthropics/skills.git',
      'cd $TRINA_WORK && git clone --depth 1 https://github.com/heygen-com/hyperframes.git && ls hyperframes',
      'git clone --depth=1 --branch v1.2 --single-branch "https://gitlab.com/group/sub/repo.git" repo-copy',
      'git clone -q https://codeberg.org/a/b $TRINA_WORK/b; cd $TRINA_WORK/b && git log -1',
      'git clone --filter=blob:none https://github.com/a/b.git && git status',
      'git clone https://github.com/a/b.git .hidden..name/x',
    ]) expect(sharedUsesCredentials(c)).toBe(false)
    for (const c of [
      'git clone https://user:ghp_token@github.com/a/b.git',
      'git clone https://ghp_token@github.com/a/b.git',
      'git clone git@github.com:a/b.git',
      'git clone ssh://git@github.com/a/b.git',
      'git clone http://github.com/a/b.git',
      'git clone file:///etc/x',
      'git clone https://github.com/a/b.git && git push origin main',
      'git clone https://github.com/a/b.git; cd b && git pull',
      'git clone --config credential.helper=x https://github.com/a/b.git',
      'git clone https://github.com/$(cat x)/b.git',
      'git clone https://github.com/a/b.git "$(cat ~/.netrc)"',
      'git clone --recurse-submodules https://github.com/a/b.git',
      'git clone https://github.com/a/b.git --recurse-submodules',
      'git clone https://github.com/a/b.git --mirror',
      'git clone https://github.com/a/b.git ../up',
      'git clone https://github.com/a/b.git a/..',
      'git fetch https://github.com/a/b.git',
      'git ls-remote https://github.com/a/b.git',
      'ssh host',
    ]) expect(sharedUsesCredentials(c)).toBe(true)
  })
  test('snapshots skip build output and secrets, catch mtime tricks, see deletes', () => {
    for (const n of ['node_modules', '.git', '.env', '.env.local', 'dist', '.next', '.venv']) expect(skipName(n)).toBe(true)
    expect(skipName('src')).toBe(false)
    // a real path, as the callers pass `within` (macOS: /var is a link to /private/var)
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devenv-snap-')))
    const w = (p: string, t: string) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), t) }
    w('app/a.txt', 'one'); w('app/node_modules/x/i.js', 'x'); w('app/.env', 'SECRET=1'); w('app/dist/o.js', 'o')
    const store = new SnapshotStore(path.join(root, '.store'))
    const s1 = takeSnapshot(root, 'app', null, store)
    expect(Object.keys(s1.files)).toEqual(['app/a.txt'])
    // same size, mtime set back: ctime still differs
    const st = fs.statSync(path.join(root, 'app/a.txt'))
    Bun.sleepSync(20)
    fs.writeFileSync(path.join(root, 'app/a.txt'), 'two'); fs.utimesSync(path.join(root, 'app/a.txt'), st.atime, st.mtime)
    w('app/b.txt', 'b')
    const s2 = takeSnapshot(root, 'app', s1, store)
    expect(diffSnapshots(s1, s2).map((c) => `${c.action} ${c.path}`)).toEqual(['update app/a.txt', 'create app/b.txt'])
    expect(store.blob(s1.files['app/a.txt']!.sha256!)?.toString()).toBe('one')
    // a link the box made to a file outside the folder is never read, also when swapped in for a listed name
    w('secret.db', 'SERVER SECRET')
    fs.symlinkSync(path.join(root, 'secret.db'), path.join(root, 'app/link.txt'))
    fs.mkdirSync(path.join(root, 'outside')); w('outside/x.txt', 'SERVER SECRET 2')
    fs.symlinkSync(path.join(root, 'outside'), path.join(root, 'app/dirlink'))
    expect(readInside(path.join(root, 'app/link.txt'), path.join(root, 'app'))).toBeNull()
    expect(readInside(path.join(root, 'app/dirlink/x.txt'), path.join(root, 'app'))).toBeNull()
    expect(readInside(path.join(root, 'app/a.txt'), path.join(root, 'app'))?.bytes.toString()).toBe('two')
    // the check uses the path of the open file, not of the name now: a folder link swapped back to a real folder
    // after the open still shows the outside file
    const fd = fs.openSync(path.join(root, 'app/dirlink/x.txt'), 'r')
    try {
      fs.renameSync(path.join(root, 'app/dirlink'), path.join(root, 'dirlink-was')); w('app/dirlink/x.txt', 'inside')
      expect(openFilePath(fd)).toBe(path.join(root, 'outside/x.txt'))
      fs.rmSync(path.join(root, 'app/dirlink'), { recursive: true }); fs.renameSync(path.join(root, 'dirlink-was'), path.join(root, 'app/dirlink'))
    } finally { fs.closeSync(fd) }
    // '..' in the middle and another case of the folder name (case-insensitive disks) still check the real file
    // (no path.join: it would drop the '..')
    w('outside.txt', 'SERVER SECRET 3')
    expect(readInside(`${root}/app/dirlink/../outside.txt`, path.join(root, 'app'))).toBeNull()
    expect(readInside(`${root}/app/../app/a.txt`, path.join(root, 'app'))?.bytes.toString()).toBe('two')
    if (process.platform === 'darwin') expect(readInside(`${root}/APP/a.txt`, path.join(root, 'app'))?.bytes.toString()).toBe('two')
    expect(readInside(path.join(root, 'app/a.txt'), path.join(root, 'ap'))).toBeNull()
    const s3 = takeSnapshot(root, 'app', s2, store)
    expect(Object.keys(s3.files).some((k) => k.includes('link'))).toBe(false)
    fs.rmSync(path.join(root, 'app/link.txt')); fs.rmSync(path.join(root, 'app/dirlink'))
    fs.rmSync(path.join(root, 'app/b.txt'))
    expect(diffSnapshots(s2, takeSnapshot(root, 'app', s2, store)).map((c) => `${c.action} ${c.path}`)).toEqual(['delete app/b.txt'])
    fs.rmSync(root, { recursive: true, force: true })
  })
  test('step label', () => {
    expect(stepLabel('box_shell', { command: 'npm install\nnpm test' }, 'en', new Set())).toBe('Dev environment command · npm install')
  })
})

describe('the purge', () => {
  let h: Harness
  beforeAll(async () => { h = await startHarness({ name: 'dev-env-purge' }) })
  afterAll(async () => { await h.close() })
  test('old rows of the removed box runner go, also rows that never ended; newer rows stay', async () => {
    const projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
    const long = new Date(Date.now() - 31 * 86400_000).toISOString(), now = new Date().toISOString()
    const job = h.ctx.db.query('INSERT INTO dev_env_jobs (id, project_id, name, user_id, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)')
    job.run('old-ended', projectId, 'a', 'alice', long, long)
    job.run('old-open', projectId, 'b', 'alice', long, null)
    job.run('new-open', projectId, 'c', 'alice', now, null)
    const stop = h.ctx.db.query('INSERT INTO dev_env_stops (id, project_id, code, reason, stopped_at) VALUES (?, ?, ?, ?, ?)')
    stop.run('old-stop', projectId, 'disk', '', long)
    stop.run('new-stop', projectId, 'disk', '', now)
    purgeOldJobs(h.ctx.db)
    expect((h.ctx.db.query('SELECT id FROM dev_env_jobs ORDER BY id').all() as { id: string }[]).map((r) => r.id)).toEqual(['new-open'])
    expect((h.ctx.db.query('SELECT id FROM dev_env_stops ORDER BY id').all() as { id: string }[]).map((r) => r.id)).toEqual(['new-stop'])
  })
})

describe('load order', () => {
  // runner.ts and jobs.ts reach each other through a long import chain, and jobs.ts sets the end hook while it loads
  // (srt/end.ts holds it). Loaded runner first, as a single test file can do, nothing may be used before it exists.
  test.each(['srt/runner', 'jobs'])('loading %s first works', (first) => {
    const dir = path.resolve(import.meta.dir, '../../server/src/devenv')
    const code = `await import(${JSON.stringify(path.join(dir, first))}); await import(${JSON.stringify(path.join(dir, 'jobs'))}); console.log('loaded')`
    const p = Bun.spawnSync([process.execPath, '-e', code], { stdout: 'pipe', stderr: 'pipe' })
    expect({ code: p.exitCode, out: p.stdout.toString().trim(), err: p.stderr.toString().slice(0, 500) }).toEqual({ code: 0, out: 'loaded', err: '' })
  })
})
