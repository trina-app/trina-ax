// Update failures and roll-backs as error reports (server/src/system/update-reports.ts, docs/decisions/20261203-engines-follow-kit.md):
// once each, nothing old after the first look, and only fixed text and codes: the records' reasons, versions, URLs,
// paths and planted secrets never reach a report body. A fake fetch only: nothing reaches Sentry.
import { afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ERROR_REPORT_ENV, errorReportsFrom, setErrorReports } from '../../server/src/system/error-reports'
import { sendUpdateReports, UPDATE_REPORTS_FILE } from '../../server/src/system/update-reports'
import type { ErrorInput } from '../../shared/src/sentry-report'

const DSN = 'https://0123abcd@o1.ingest.example.test/42'
const PLANTED = ['sk-ant-planted', 'tok3n', 's3cret', '2.1.340', '0.35.0', '/var/lib/mycel', 'downloads.claude.ai', 'ENGINE-STDERR']

function fakeFetch() {
  const posts: string[] = []
  const fetch = (_url: string, init: RequestInit): Promise<Response> => { posts.push(String(init.body)); return Promise.resolve(new Response(null, { status: 200 })) }
  return { posts, fetch, events: () => posts.map((p) => JSON.parse(p.split('\n')[2]!) as Record<string, any>) }
}

function install() {
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-ur-'))
  for (const d of ['root', 'app', 'data']) fs.mkdirSync(path.join(b, d))
  return { rootDir: path.join(b, 'root'), appDir: path.join(b, 'app'), dataDir: path.join(b, 'data') }
}
const w = (p: string, v: unknown) => fs.writeFileSync(p, JSON.stringify(v))

afterEach(() => setErrorReports(null))

describe('update failures as error reports', () => {
  test('the first look records, later failures are sent once each, with fixed text and codes only', async () => {
    const f = fakeFetch()
    const s = errorReportsFrom({ [ERROR_REPORT_ENV]: DSN }, { version: '0.6.1', environment: 'hosted', fetch: f.fetch, now: () => Date.UTC(2026, 11, 3) })
    setErrorReports(s.reports)
    const capture = (i: ErrorInput) => s.reports!.reporter.capture(i)
    const x = install()
    // what was there before this server version: recorded, not sent
    w(path.join(x.rootDir, 'update-last.json'), { at: '2026-12-01T00:00:00Z', result: 'failed', code: 'rolled_back', reason: 'old' })
    w(path.join(x.appDir, 'state.json'), { history: [{ at: '2026-12-01T00:00:00Z', result: 'rolled_back', from: '0.35.0', to: '0.34.0' }] })
    expect(sendUpdateReports(x, capture)).toBe(0)
    expect(fs.existsSync(path.join(x.dataDir, UPDATE_REPORTS_FILE))).toBe(true)
    // new failures, with secrets, versions, URLs and paths in every free field
    const why = 'download https://admin:s3cret@downloads.claude.ai/x?token=tok3n failed: ENGINE-STDERR sk-ant-planted 2.1.340 /var/lib/mycel/app 0.35.0'
    w(path.join(x.rootDir, 'update-last.json'), { at: '2026-12-03T01:00:00Z', result: 'failed', code: 'verify_failed', from: '0.34.0', to: '0.35.0', reason: why })
    w(path.join(x.dataDir, 'update-auto-check.json'), { at: '2026-12-03T01:05:00Z', result: 'failed', code: why, reason: why })
    w(path.join(x.appDir, 'state.json'), { history: [{ at: '2026-12-01T00:00:00Z', result: 'rolled_back' }, { at: '2026-12-03T01:10:00Z', result: 'rolled_back', from: '0.35.0', to: '0.34.0', detail: why }] })
    w(path.join(x.rootDir, 'engines.json'), { format: 1, engines: {}, failed: { claude: { at: '2026-12-03T01:20:00Z', version: '2.1.340', step: 'verify', reason: why }, 'evil/../x': { at: '2026-12-03T01:20:00Z', step: why } } })
    expect(sendUpdateReports(x, capture)).toBe(4)
    await s.reports!.reporter.flush(1000)
    const ev = f.events()
    expect(ev.map((e) => e.message?.formatted ?? e.message).sort()).toEqual(['engine update failed: claude verify', 'update failed: app other', 'update failed: bootstrap rolled_back', 'update failed: root verify_failed'])
    const all = f.posts.join('\n')
    for (const p of PLANTED) expect(all).not.toContain(p)
    // the same look again: nothing new
    expect(sendUpdateReports(x, capture)).toBe(0)
  })
})
