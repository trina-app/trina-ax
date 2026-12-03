// Admin › System's "AI engine update" row (server/src/system/engine-update.ts, docs/decisions/20261203-engines-follow-kit.md):
// what root/engines.json and root/engines.lock.json say, in every app language; warn at most, never fail (the hosting
// service rolls updates back on a fail, and the app works with the engines it has).
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ENGINE_UPDATE_TEXT, engineUpdateDiagnostic } from '../../server/src/system/engine-update'

const LOCALES = ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const
const NOW = new Date('2026-12-03T10:00:00Z')
const LOCK = { format: 1, claude: { version: '2.1.340', 'linux-amd64': { sha256: 'b'.repeat(64) }, 'linux-arm64': { sha256: 'a'.repeat(64) } }, codex: { version: '0.172.0', 'linux-amd64': { sha256: 'c'.repeat(64) } } }

function base(o: { appLock?: boolean; rootLock?: boolean; rec?: unknown; current?: string }) {
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-eu-'))
  fs.mkdirSync(path.join(b, 'root'))
  fs.mkdirSync(path.join(b, 'app', 'versions', '0.35.0'), { recursive: true })
  fs.symlinkSync('versions/0.35.0', path.join(b, 'app', 'current'))
  if (o.appLock !== false) fs.writeFileSync(path.join(b, 'app', 'versions', '0.35.0', 'engines.lock.json'), JSON.stringify(LOCK))
  if (o.rootLock !== false) fs.writeFileSync(path.join(b, 'root', 'engines.lock.json'), JSON.stringify(LOCK))
  if (o.rec) fs.writeFileSync(path.join(b, 'root', 'engines.json'), JSON.stringify(o.rec))
  if (o.current) {
    fs.mkdirSync(path.join(b, 'app', 'engines', 'claude'), { recursive: true })
    fs.symlinkSync(o.current, path.join(b, 'app', 'engines', 'claude', 'current'))
  }
  return { rootDir: path.join(b, 'root'), appDir: path.join(b, 'app') }
}
const diag = (d: { rootDir: string; appDir: string }, running = '0.35.0', by: 'timer' | 'admin' | 'hosted' = 'timer', arch = 'x64') => engineUpdateDiagnostic({ ...d, running, now: NOW, by, arch })
const rec = (over: object = {}) => ({ format: 1, engines: { claude: { version: '2.1.340', sha12: 'b'.repeat(12), lockSha256: 'b'.repeat(64), source: 'lock' }, codex: { version: '0.172.0', sha12: 'd'.repeat(12), lockSha256: 'c'.repeat(64), source: 'lock' } }, ...over })

describe('engine_update diagnostics', () => {
  test('ok: the engines as the version pins them', () => {
    const r = diag(base({ rec: rec() }))
    expect(r?.status).toBe('ok')
    expect(r?.text.en).toBe('Claude Code 2.1.340, Codex 0.172.0: as version 0.35.0 pins them.')
  })
  test('needs_root: the app has pins and root has no lock (a root from before engine updates)', () => {
    for (const by of ['timer', 'admin', 'hosted'] as const) {
      const r = diag(base({ rootLock: false, rec: rec() }), '0.35.0', by)
      expect(r?.status).toBe('warn')
      expect(r?.text.en).toContain('needs_root')
    }
    expect(diag(base({ rootLock: false }), '0.35.0', 'admin')?.text.en).toContain('Automatic updates are off')
  })
  test('a failure of the last week warns with the reason and how it is tried again; an older one does not', () => {
    const failed = { claude: { at: '2026-12-03T04:10:00Z', version: '2.1.340', lockSha256: 'b'.repeat(64), step: 'verify', reason: 'sha256 does not match the lock', until: '2026-12-04T00:10:00Z' } }
    const r = diag(base({ rec: rec({ failed }) }))
    expect(r?.status).toBe('warn')
    expect(r?.text.en).toContain('Claude Code 2.1.340 was not installed (verify: sha256 does not match the lock)')
    expect(r?.text.en).toContain('sudo mycel-ctl update')
    const old = { claude: { ...failed.claude, at: '2026-11-01T00:00:00Z' } }
    expect(diag(base({ rec: rec({ failed: old }) }))?.status).toBe('ok')
    // a failure of a pin the lock no longer names is over
    const other = { claude: { ...failed.claude, lockSha256: 'e'.repeat(64) } }
    expect(diag(base({ rec: rec({ failed: other }) }))?.status).toBe('ok')
  })
  test('the failure is matched against this machine\'s pin (review of #988: it always took linux-amd64)', () => {
    const failed = { claude: { at: '2026-12-03T04:10:00Z', version: '2.1.340', lockSha256: 'a'.repeat(64), step: 'verify', reason: 'x', until: '2026-12-04T00:10:00Z' } }
    expect(diag(base({ rec: rec({ failed }) }), '0.35.0', 'timer', 'arm64')?.status).toBe('warn')
    expect(diag(base({ rec: rec({ failed }) }), '0.35.0', 'timer', 'x64')?.status).toBe('ok')
  })
  test('a failure is matched against this machine\'s pin (review of #988: it always took linux-amd64)', () => {
    const failed = { claude: { at: '2026-12-03T04:10:00Z', version: '2.1.340', lockSha256: 'a'.repeat(64), step: 'verify', reason: 'x', until: '2026-12-04T00:10:00Z' } }
    expect(diag(base({ rec: rec({ failed }) }), '0.35.0', 'timer', 'arm64')?.status).toBe('warn')
    expect(diag(base({ rec: rec({ failed }) }), '0.35.0', 'timer', 'x64')?.status).toBe('ok')
  })
  test('the person\'s own file stays and is said', () => {
    const r = diag(base({ rec: rec({ engines: { claude: { version: '2.1.300', sha12: 'f'.repeat(12), source: 'file' } } }) }))
    expect(r?.status).toBe('ok')
    expect(r?.text.en).toContain('your own file and does not follow the pin')
  })
  test('a Go back whose older engine folder was removed keeps the newer engine and warns', () => {
    const sw = { app: '0.35.0', at: 'x', done: true, result: 'ok', engines: { claude: { from: 'a'.repeat(12), fromVersion: '2.1.333', to: 'b'.repeat(12), toVersion: '2.1.340' } } }
    const r = diag(base({ rec: rec({ switch: sw }), current: 'b'.repeat(12) }), '0.34.0')
    expect(r?.status).toBe('warn')
    expect(r?.text.en).toBe('Went back to 0.34.0, but the Claude Code it ran with was removed, so Claude Code 2.1.340 stays.')
    // the bootstrap brought the older one back: nothing to warn about
    expect(diag(base({ rec: rec({ switch: sw }), current: 'a'.repeat(12) }), '0.34.0')?.status).toBe('ok')
  })
  test('nothing to say: not a Linux install, a kit without pins, no record yet', () => {
    expect(engineUpdateDiagnostic({ rootDir: null, appDir: null, running: '0.35.0', now: NOW, by: 'timer' })).toBeNull()
    expect(diag(base({ appLock: false, rec: rec() }))).toBeNull()
    expect(diag(base({}))).toBeNull()
  })
  test('every text in every app language, never fail', () => {
    const texts = [ENGINE_UPDATE_TEXT.label, ENGINE_UPDATE_TEXT.ok('Claude Code 2.1.340', '0.35.0'), ENGINE_UPDATE_TEXT.ownFile('Claude Code', '2.1.300'),
      ENGINE_UPDATE_TEXT.needsRoot('timer'), ENGINE_UPDATE_TEXT.failed('Codex', '0.172.0', 'download', 'timed out', 'hosted'), ENGINE_UPDATE_TEXT.keptNewer('Codex', '0.172.0', '0.34.0')]
    for (const t of texts) for (const l of LOCALES) expect(t[l]?.length ?? 0).toBeGreaterThan(3)
    const src = fs.readFileSync(path.join(import.meta.dir, '..', '..', 'server', 'src', 'system', 'engine-update.ts'), 'utf8')
    expect(src).not.toContain("status: 'fail'")
  })
})
