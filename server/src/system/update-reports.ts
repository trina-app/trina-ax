// Update failures and roll-backs as error reports (docs/decisions/20261203-engines-follow-kit.md, owner 2026-12-03):
// before this they reached no alert. Only where reports are on (MYCEL_ERROR_REPORT_URL, the hosting service's team
// servers; error-reports.ts). Each failure is sent once: the time of the newest one sent per source is kept in
// data/update-reports.json, and the first look only records what is there (nothing old is sent after an update).
//
// What leaves is fixed text and fixed tags only: which updater (root, app, bootstrap, engine), a result code from a
// fixed list, an engine name and a step from fixed lists. Never a version, a URL, a path, a reason or engine output.
import fs from 'node:fs'
import path from 'node:path'
import type { ErrorInput } from '@mycel/shared/sentry-report'

export const UPDATE_REPORTS_FILE = 'update-reports.json'

const CODES = new Set(['rolled_back', 'verify_failed', 'error'])
const ENGINES = new Set(['claude', 'codex'])
const STEPS = new Set(['decide', 'download', 'verify', 'version', 'place', 'switch', 'check', 'rolled_back'])

interface Seen { root?: string; app?: string; history?: string; engines?: Record<string, string> }

export interface UpdateFacts {
  rootDir: string | null
  appDir: string | null
  dataDir: string
}

function readJson<X>(p: string | null, max = 256 << 10): X | null {
  if (!p) return null
  try {
    const st = fs.lstatSync(p)
    if (!st.isFile() || st.size > max) return null
    return JSON.parse(fs.readFileSync(p, 'utf8')) as X
  } catch { return null }
}

const iso = (s: unknown) => (typeof s === 'string' && !Number.isNaN(Date.parse(s)) ? s : '')
const newer = (a: string, b?: string) => !!a && (!b || Date.parse(a) > Date.parse(b))

function report(updater: string, code: string, extra: Record<string, string> = {}): ErrorInput {
  const what = updater === 'engine' ? `engine update failed: ${extra.engine} ${extra.step}` : `update failed: ${updater} ${code}`
  return {
    type: updater === 'engine' ? 'EngineUpdateFailed' : 'UpdateFailed',
    kind: 'message',
    level: 'error',
    message: what,
    fingerprint: ['update', updater, ...(updater === 'engine' ? [extra.engine!, extra.step!] : [code])],
    tags: { updater, ...(updater === 'engine' ? {} : { code }), ...extra },
  }
}

/** The reports of failures newer than the last look, and the new look. With no earlier look (seen null), nothing is
 *  reported: what is there now is only recorded. */
export function updateReports(f: UpdateFacts, seen: Seen | null): { inputs: ErrorInput[]; seen: Seen } {
  const next: Seen = { ...(seen ?? {}), engines: { ...(seen?.engines ?? {}) } }
  const inputs: ErrorInput[] = []
  // root's run (mycel-ctl update: the update timer, an administrator, the hosting service)
  const root = readJson<{ at?: unknown; result?: unknown; code?: unknown }>(f.rootDir ? path.join(f.rootDir, 'update-last.json') : null, 16 << 10)
  const rootAt = iso(root?.at)
  if (root?.result === 'failed' && newer(rootAt, seen?.root)) {
    if (seen) inputs.push(report('root', CODES.has(String(root.code)) ? String(root.code) : 'other'))
    next.root = rootAt
  }
  // the app's own hourly update of app-only releases
  const app = readJson<{ at?: unknown; result?: unknown; code?: unknown }>(path.join(f.dataDir, 'update-auto-check.json'), 16 << 10)
  const appAt = iso(app?.at)
  if (app?.result === 'failed' && newer(appAt, seen?.app)) {
    if (seen) inputs.push(report('app', CODES.has(String(app.code)) ? String(app.code) : 'other'))
    next.app = appAt
  }
  // the bootstrap's roll-backs (app/state.json history)
  const st = readJson<{ history?: { at?: unknown; result?: unknown }[] }>(f.appDir ? path.join(f.appDir, 'state.json') : null)
  let newest = seen?.history
  for (const h of st?.history ?? []) {
    const at = iso(h.at)
    if (!at) continue
    if (h.result === 'rolled_back' && newer(at, seen?.history) && seen && inputs.length < 8) inputs.push(report('bootstrap', 'rolled_back'))
    if (newer(at, newest)) newest = at
  }
  if (newest) next.history = newest
  // the AI engines (root/engines.json failed: mycel-ctl engines.go)
  const rec = readJson<{ failed?: Record<string, { at?: unknown; step?: unknown }> }>(f.rootDir ? path.join(f.rootDir, 'engines.json') : null, 64 << 10)
  for (const [n, fl] of Object.entries(rec?.failed ?? {})) {
    const at = iso(fl?.at)
    if (!ENGINES.has(n) || !newer(at, seen?.engines?.[n])) continue
    if (seen) inputs.push(report('engine', '', { engine: n, step: STEPS.has(String(fl.step)) ? String(fl.step) : 'other' }))
    next.engines![n] = at
  }
  return { inputs, seen: next }
}

/** One look: read data/update-reports.json, send what is new, write the look back. Never throws. */
export function sendUpdateReports(f: UpdateFacts, capture: (i: ErrorInput) => void): number {
  try {
    const file = path.join(f.dataDir, UPDATE_REPORTS_FILE)
    const seen = readJson<Seen>(file, 16 << 10)
    const r = updateReports(f, seen)
    for (const i of r.inputs) capture(i)
    if (!seen || JSON.stringify(seen) !== JSON.stringify(r.seen)) {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(r.seen), { mode: 0o600 })
      fs.renameSync(`${file}.tmp`, file)
    }
    return r.inputs.length
  } catch { return 0 }
}
