// The admin step-up cannot be bypassed through the Google login (review of #1094, finding 1): with the password alone, an
// owner who has a step-up method cannot link their own Google account to a thief's (and then step up with its 2-Step
// Verification), replace it, or remove it (which would leave no method and reopen trust on first use). Both routes
// answer 403 step_up_required to a sign-in that has not passed the step-up, and nothing changes.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { base32Decode, stepOf, totpAt } from '../../server/src/auth/mfa'
import { googleDriveOf } from '../../server/src/integrations/google-drive/oauth'
import { harness, OWNER_PW, withOwner } from '../unit/a-lib'

setDefaultTimeout(60_000)
const codeFor = (secret: string, ms: number) => totpAt(base32Decode(secret), stepOf(ms))

describe('Google login changes need the step-up of an owner with a method', () => {
  test('POST /api/me/google/connect and DELETE /api/me/google: 403 step_up_required, nothing linked or removed', async () => {
    const h = await harness('sec-step-up-google-link', {}, { mfa: 'default' })
    try {
      const owner = await withOwner(h)
      // the server has a Google client of its own (sign-in with Google is available here); Google is never reached
      googleDriveOf(h.ctx, { config: { clientId: 'c.apps.googleusercontent.com', clientSecret: 's', redirectUri: 'http://team.localhost/api/integrations/google-drive/callback' }, fetch: (async () => new Response('no', { status: 599 })) as unknown as typeof fetch, broker: null })
      const e = await owner.call('POST', '/api/me/mfa/enrol', { password: OWNER_PW })
      await owner.call('POST', '/api/me/mfa/enrol/confirm', { code: codeFor(e.secret, h.auth.now()) })
      h.ctx.db.query("INSERT INTO login_identities (user_id, provider, subject, email, linked_at) VALUES ('olga', 'google', 'g-real', 'olga@acme.test', ?)").run(new Date(h.auth.now()).toISOString())
      const thief = h.client({ ip: '10.0.66.1' })
      await thief.login('olga', OWNER_PW)
      const link = await thief.try('POST', '/api/me/google/connect', { password: OWNER_PW })
      expect(link.status).toBe(403)
      expect(link.body.error.params).toEqual({ reason: 'step_up_required' })
      const del = await thief.try('DELETE', '/api/me/google')
      expect(del.status).toBe(403)
      expect(del.body.error.params).toEqual({ reason: 'step_up_required' })
      expect(h.ctx.db.query("SELECT subject FROM login_identities WHERE user_id = 'olga' AND provider = 'google'").get()).toEqual({ subject: 'g-real' })
      expect((await thief.call('GET', '/api/me')).session.stepUp.verified).toBe(false)
    } finally { await h.close() }
  })
})
