// Before an owner or admin without an authenticator connects Google for the whole team, one line says owners and admins
// will need two-step sign-in (web/src/components/integrations/GoogleMfaNote.tsx;
// docs/decisions/20261205-admin-mfa-team-workspace-only.md). A person's own Drive or Google app row does not show it.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'bun:test'
import type { Me } from '@mycel/shared/api'
import { googleMfaNoticeFor } from '../../src/components/integrations/GoogleMfaNote'

const me = (role: 'owner' | 'admin' | 'member', o: { policy?: 'personal' | 'team' | 'google' | 'server'; enrolled?: boolean } = {}): Me => ({
  user: { id: 'olga', username: 'olga', name: 'Olga', email: null, role, locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en' },
  session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z',
    ...(o.enrolled !== undefined ? { mfa: { enrolled: o.enrolled, verified: true, recoveryLeft: 10 } } : {}),
    ...(o.policy ? { mfaPolicy: o.policy } : {}) },
  server: { version: '0.35.0', dev: false, deployment: 'self' },
} as unknown as Me)

describe('the Google two-step notice', () => {
  test('an owner or admin without an authenticator sees it', () => {
    expect(googleMfaNoticeFor(me('owner', { policy: 'personal' }))).toBe(true)
    expect(googleMfaNoticeFor(me('admin', { policy: 'team', enrolled: false }))).toBe(true)
    // already Google-connected, a sign-in from before (asked at the next one)
    expect(googleMfaNoticeFor(me('admin', { policy: 'google' }))).toBe(true)
  })
  test('not once they have one, never a member, never where nobody is asked (a demo, an older server)', () => {
    expect(googleMfaNoticeFor(me('owner', { policy: 'google', enrolled: true }))).toBe(false)
    expect(googleMfaNoticeFor(me('member', { policy: 'personal' }))).toBe(false)
    expect(googleMfaNoticeFor(me('owner'))).toBe(false)
    expect(googleMfaNoticeFor(null)).toBe(false)
  })
  test('only the team dialogs show it: a person\'s own Drive or Google app does not turn two-step sign-in on', () => {
    const dir = path.join(import.meta.dir, '../../src/components/integrations')
    const uses = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8').includes('<GoogleMfaNote')
    expect(uses('DriveShares.tsx')).toBe(true)
    expect(uses('GoogleAppTeam.tsx')).toBe(true)
    expect(uses('DriveConnector.tsx')).toBe(false)
    expect(uses('GoogleAppConnector.tsx')).toBe(false)
  })
})
