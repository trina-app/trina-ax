// The admin step-up, second review's findings (docs/decisions/20261205-admin-step-up-mfa.md; server/src/auth/mfa.ts,
// auth/manage-context.ts, policy/access.ts loadPrincipal, routes/auth.ts):
//   - every principal carries `manage` from ONE place (loadPrincipal): an owner who stepped up, or a server where the
//     step-up is off, is a project manager of every team project; one who has not is not;
//   - an owner's or admin's password change needs a stepped-up sign-in (a leaked password alone cannot sign the real
//     owner out); the forced change of a temporary password and members are unchanged;
//   - the per-person lock counts only wrong codes from untrusted devices; a recovery code still works while locked.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { base32Decode, sessionCanManage, stepOf, STEP_UP_PERSON_TRIES, totpAt } from '../../server/src/auth/mfa'
import { runManaging } from '../../server/src/auth/manage-context'
import { loadPrincipal } from '../../server/src/policy/access'
import { mayManageProject } from '../../server/src/chat/projects'
import { addMember, harness, OWNER_PW, withOwner, type Client, type Harness } from './a-lib'

setDefaultTimeout(60_000)
const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))
const wrongCode = (secret: string, ms: number, n = 0) => {
  const ok = new Set([-1, 0, 1].map((d) => totpAt(base32Decode(secret), stepOf(ms) + d)))
  for (let i = n; ; i++) { const c = String(i % 1_000_000).padStart(6, '0'); if (!ok.has(c)) return c }
}
const idOf = (h: Harness, username: string) => (h.ctx.db.query('SELECT id FROM users WHERE username = ?').get(username) as { id: string }).id
const sessionOf = async (c: Client) => (await c.call('GET', '/api/me')).session.id as string
/** a team project someone else made (only its row matters to mayManageProject) */
const othersProject = { folder_path: 'projects/heron', trashed_with: null, created_by: 'someone-else' }

describe('principals carry manage from one place', () => {
  test('an owner who stepped up manages every team project; one who has not does not; outside any request neither', async () => {
    const h = await harness('step-up-review-principal', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const id = idOf(h, 'olga')
      const sid = await sessionOf(owner)
      const asSession = () => runManaging({ userId: id, manage: sessionCanManage(h.ctx, id, sid) }, () => mayManageProject(h.ctx.files, loadPrincipal(h.ctx.db, id)!, othersProject))
      expect(asSession()).toBe(false)
      // outside any request or turn (a scheduled run): never, where the step-up is on
      expect(loadPrincipal(h.ctx.db, id)!.manage).toBe(false)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      expect(asSession()).toBe(true)
      expect(loadPrincipal(h.ctx.db, id)!.manage).toBe(false)
      // members carry no manage at all
      const m = await addMember(h, owner, { username: 'mia' })
      expect(loadPrincipal(h.ctx.db, m.id)!.manage).toBeUndefined()
    } finally { await h.close() }
  })

  test('where the step-up is off (a harness without it, as a self-hosted server with it off), an owner manages', async () => {
    const h = await harness('step-up-review-principal-off')
    try {
      await withOwner(h)
      const id = idOf(h, 'olga')
      expect(loadPrincipal(h.ctx.db, id)!.manage).toBe(true)
      expect(mayManageProject(h.ctx.files, loadPrincipal(h.ctx.db, id)!, othersProject)).toBe(true)
    } finally { await h.close() }
  })
})

describe('an owner\'s or admin\'s password change needs a stepped-up sign-in', () => {
  test('refused from a sign-in without a step-up; done after one; members unchanged', async () => {
    const h = await harness('step-up-review-password', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const r = await owner.try('POST', '/api/auth/password', { currentPassword: OWNER_PW, newPassword: 'new owner horse 43' })
      expect(r.status).toBe(403)
      expect(r.body.error.params).toEqual({ reason: 'step_up_required' })
      // the password is unchanged: it still signs in
      await h.client({ ip: '10.0.9.2' }).login('olga', OWNER_PW)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const m = await addMember(h, owner, { username: 'mia', password: 'mia river stone 7' })
      expect((await owner.try('POST', '/api/auth/password', { currentPassword: OWNER_PW, newPassword: 'new owner horse 43' })).status).toBe(200)
      expect((await m.client.try('POST', '/api/auth/password', { currentPassword: 'mia river stone 7', newPassword: 'mia river stone 8' })).status).toBe(200)
    } finally { await h.close() }
  })
})

describe('locks cannot keep the real person out', () => {
  test('wrong codes from a trusted device never lock the person; a recovery code works while locked', async () => {
    const h = await harness('step-up-review-locks', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      const r = await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      const recovery = r.recoveryCodes as string[]
      expect(owner.device).toBeTruthy()
      const personLock = () => (h.ctx.db.query("SELECT step_up_locked_until FROM users WHERE username = 'olga'").get() as { step_up_locked_until: string | null }).step_up_locked_until
      // the person's own trusted device: a run of typos there never locks the person
      for (let i = 0; i < STEP_UP_PERSON_TRIES; i++) {
        h.advance(31_000)
        await owner.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, h.auth.now(), i) })
      }
      expect(personLock()).toBeNull()
      // from devices the person never trusted: the person is locked
      for (let i = 0; i < STEP_UP_PERSON_TRIES; i++) {
        const c = h.client({ ip: `10.0.8.${i + 1}` })
        await c.login('olga', OWNER_PW)
        h.advance(31_000)
        await c.try('POST', '/api/me/mfa/verify', { code: wrongCode(e.secret, h.auth.now(), 100 + i) })
      }
      expect(personLock()).toBeTruthy()
      const late = h.client({ ip: '10.0.8.200' })
      await late.login('olga', OWNER_PW)
      h.advance(31_000)
      const locked = await late.try('POST', '/api/me/mfa/verify', { code: codeFor(e.secret, h.auth.now()) })
      expect(locked.status).toBe(429)
      expect(locked.body.error.params.reason).toBe('step_up_locked')
      // another factor: a recovery code still works
      expect((await late.try('POST', '/api/me/mfa/verify', { code: recovery[0] })).status).toBe(200)
      expect((await late.try('GET', '/api/admin/audit')).status).toBe(200)
    } finally { await h.close() }
  })
})
