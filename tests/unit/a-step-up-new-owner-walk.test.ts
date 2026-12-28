// A new owner on a hosted server, with the defaults of docs/decisions/20261213-admin-mfa-passkey-sms.md live: sign-up
// (the team's set-up), the Welcome's reads and writes and connecting the team's first AI never answer
// step_up_required; opening Admin after the Welcome does. The 12-07 complaint (a prompt during sign-up) must not come
// back, and the one exemption (the team's AI) stays narrow (a-step-up-welcome-scope.test.ts "exempt-ai").
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { listEndpoints } from '@mycel/shared/api'
import { mfaOff, mfaOnForTests } from '../../server/src/auth/mfa'
import { setStepUpDefaultsLiveForTests } from '../../server/src/auth/step-up-off'
import { WELCOME_KEY } from '../../server/src/onboarding/welcome-open'
import { harness, withOwner, type Harness } from './a-lib'
import { setApiEnginePublicOnly } from '../../server/src/system/egress'

setDefaultTimeout(120_000)
const asked = (r: { status: number; body?: any }) => r.status === 403 && r.body?.error?.params?.reason === 'step_up_required'
const row = (h: Harness) => { const r = h.ctx.db.query('SELECT value FROM settings WHERE key = ?').get(WELCOME_KEY) as { value: string } | null; return r ? JSON.parse(r.value) : null }

describe('a new hosted owner: nothing asked until Admin', () => {
  test('sign-up, the Welcome and the first AI connection: no step_up_required; Admin after the Welcome: asked', async () => {
    const prev = process.env.MYCEL_ADMIN_STEP_UP
    process.env.MYCEL_ADMIN_STEP_UP = 'off' // ignored on a hosted server
    setStepUpDefaultsLiveForTests(true)
    const h = await harness('step-up-new-owner-walk', { deployment: 'hosted' } as never, { mfa: 'default' })
    mfaOnForTests.delete(h.ctx) // the server as it ships: hosted is enough
    try {
      expect(mfaOff(h.ctx)).toBe(false)
      const refused: string[] = []
      const note = (what: string, r: { status: number; body?: any }) => { if (asked(r)) refused.push(what) }
      // sign-up: the team and its owner
      const owner = await withOwner(h)
      expect((await owner.call('GET', '/api/me')).session.stepUp).toMatchObject({ verified: false })
      // the Welcome opens (made with the team, or at its first visit)
      note('getWelcome', await owner.try('GET', '/api/onboarding/welcome'))
      if (!row(h)) h.ctx.db.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(WELCOME_KEY, JSON.stringify({ startedAt: new Date(h.auth.now() - 60_000).toISOString(), steps: {} }))
      // every read the Welcome may make (setup, own, member-view, exempt-ai) with no path parameter
      for (const { name, ep } of listEndpoints()) {
        if (ep.method !== 'GET' || ep.path.includes(':')) continue
        if (ep.stepUp !== 'setup' && ep.stepUp !== 'own' && ep.stepUp !== 'member-view' && ep.stepUp !== 'exempt-ai') continue
        note(`${String(name)} GET ${ep.path}`, await owner.try('GET', ep.path))
      }
      // the AI step: the shared subscriptions for a subscription sign-in, then the sign-in itself (no engine here: it may
      // fail for that, never for a step-up)
      note('updateCredentialSettings', await owner.try('PATCH', '/api/admin/credential-settings', { sharedSubscriptions: true, acknowledgedSharedSubscriptionRisk: true }))
      note('startCredentialLogin', await owner.try('POST', '/api/admin/credential-logins', { kind: 'chatgpt', label: 'ChatGPT', acknowledgedPlanNotice: true }))
      // Welcome writes: the skills step's install from our catalog, the tools step's recommended tools; then its last
      // step finishes it
      note('installSkillPack', await owner.try('POST', '/api/onboarding/packs/general/install', { skills: [] }))
      note('updateSettings recommendedTools', await owner.try('PATCH', '/api/admin/settings', { recommendedTools: [] }))
      for (const id of ['profile', 'skills', 'files', 'tools', 'invite']) note(`welcome step ${id}`, await owner.try('PATCH', '/api/onboarding/welcome', { step: { id, state: 'skipped' } }))
      expect(refused).toEqual([])
      expect(row(h)?.finishedAt).toBeTruthy()
      expect((await owner.try('PATCH', '/api/onboarding/welcome', { doneShown: true })).status).toBe(200)
      // the end screen seen: opening Admin asks, its pages' reads included
      expect(asked(await owner.try('GET', '/api/admin/users'))).toBe(true)
      expect(asked(await owner.try('GET', '/api/admin/audit'))).toBe(true)
      // and the person's own things never ask
      expect(asked(await owner.try('GET', '/api/me'))).toBe(false)
    } finally {
      setStepUpDefaultsLiveForTests(null)
      if (prev === undefined) delete process.env.MYCEL_ADMIN_STEP_UP; else process.env.MYCEL_ADMIN_STEP_UP = prev
      await h.close()
      setApiEnginePublicOnly(false) // the hosted server turned the process-wide check on; later files run self-hosted
    }
  })
})

// What the Welcome's own screens call (pages/Welcome.tsx, components/onboarding/, lib/welcome*, store/welcome*, the skills
// step's PackRows.tsx), by name
// (API.x) or by address: every admin or owner endpoint among them carries a tag that answers without a step-up in the
// Welcome, so a new endpoint there cannot bring the 12-07 prompt back. Dialogs a click opens from there (the team's
// Google data, a team connection's template, Admin pages) live in other folders and ask on purpose.
describe('the Welcome names no endpoint that would ask', () => {
  test('every admin or owner endpoint its screens call is setup, own, member-view or exempt-ai', () => {
    const fs = require('node:fs') as typeof import('node:fs')
    const path = require('node:path') as typeof import('node:path')
    const web = path.join(import.meta.dir, '../../web/src')
    const files = ['pages/Welcome.tsx', ...fs.readdirSync(path.join(web, 'components/onboarding')).filter((f) => /\.tsx?$/.test(f)).map((f) => `components/onboarding/${f}`),
      ...['lib', 'store'].flatMap((d) => fs.readdirSync(path.join(web, d)).filter((f) => /^welcome.*\.tsx?$/i.test(f)).map((f) => `${d}/${f}`)),
      // what the skills step installs with (SkillsStep.tsx → installPacks)
      'components/skills/PackRows.tsx']
    const src = files.map((f) => fs.readFileSync(path.join(web, f), 'utf8')).join('\n')
    // ConnectAi.tsx reads Admin's list only from an older server without the AI access's team ways
    const KNOWN = new Set(['listCredentials'])
    const bad: string[] = []
    for (const { name, ep } of listEndpoints()) {
      const n = String(name)
      if (ep.auth === 'user' || ep.auth === 'public' || ep.stepUp || KNOWN.has(n)) continue
      const byName = new RegExp(`\\b(API|[A-Z_]+)\\.${n}\\b`).test(src)
      const byPath = !ep.path.includes(':') && src.includes(`'${ep.path}`)
      if (byName || byPath) bad.push(`${n} ${ep.method} ${ep.path}`)
    }
    expect(bad).toEqual([])
  })
})
