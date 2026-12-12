// A free-roam demo's Settings as drawn (12-04 review of demo.trina.app): Notifications has no scheduled-task switches
// (the demo has no scheduled tasks) and Profile has no language choice (the demo team is written in one language). A
// normal server keeps both.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { DemoInfo, Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { useDemo } from '../../src/store/demo'
import SettingsPane from '../../src/pages/Settings'
import { Notifications } from '../../src/components/settings/Notifications'
import { DialogHost } from '../../src/components/ui'
import { installDom, mount, removeDom } from './dom-host'

const INFO: DemoInfo = {
  company: 'Steepling', sameQuestion: null, current: 'newHire', network: false, kind: 'freeRoam', used: 0, cap: 300_000, signupUrl: null,
  personas: [{ key: 'newHire', name: 'Mina', team: 'Marketing', intro: '', questions: [] }],
} as unknown as DemoInfo
const me = {
  user: { id: 'mina', username: 'mina', name: 'Mina', email: 'mina@steepling.example', role: 'member', locale: 'en', localeChoice: null, mustChangePassword: false, hasPassword: true, prefs: {} },
  groups: [], team: { name: 'Steepling', defaultLocale: 'en', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'self' },
} as unknown as Me
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })

const realFetch = globalThis.fetch
const localeBefore = useLocaleStore.getState().locale
const statusBefore = useSession.getState().status
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  ;(globalThis as Record<string, unknown>).matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input).split('?')[0]!.replace(/^https?:\/\/[^/]+/, '')
    if (path === '/api/notification-preferences') return json({ chatAnswers: true, scheduleSuccess: true, scheduleFailure: true, connectionReconnect: true, skillSuggestions: true })
    if (path === '/api/me') return json(me)
    if (path === '/api/me/deletion-request') return json({ state: 'none' })
    if (path === '/api/push') return json({ configured: false, enabled: false, publicKey: null, subscriptionId: null })
    return json({ error: { code: 'not_found', message: `no route ${path}` } }, 404)
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: statusBefore })
  useDemo.setState({ loaded: false, info: null })
})
beforeEach(() => useSession.setState({ status: { kind: 'signed-in', me } } as never))
const asFreeRoam = (on: boolean) => useDemo.setState({ loaded: true, info: on ? INFO : null })

describe('Settings in a free-roam demo', () => {
  test('Notifications: the scheduled-task switches are not drawn; the other work switches are', async () => {
    for (const on of [false, true]) {
      asFreeRoam(on)
      const m = await mount(<MemoryRouter><Notifications /></MemoryRouter>)
      try {
        await m.until(() => m.find('notification-pref-chatAnswers'), 'the work switches')
        expect(!!m.find('notification-pref-scheduleSuccess'), `freeRoam ${on}`).toBe(!on)
        expect(!!m.find('notification-pref-scheduleFailure'), `freeRoam ${on}`).toBe(!on)
        expect(m.find('notification-pref-connectionReconnect')).not.toBeNull()
      } finally { await m.unmount() }
    }
  })

  test('Profile: no language choice; 화면\'s theme stays', async () => {
    for (const on of [false, true]) {
      asFreeRoam(on)
      const m = await mount(<MemoryRouter><SettingsPane tab="profile" /><DialogHost /></MemoryRouter>)
      try {
        await m.until(() => m.find('profile-name'), 'the profile')
        expect(!!m.find('profile-locale'), `freeRoam ${on}`).toBe(!on)
      } finally { await m.unmount() }
      // the theme is 화면's (docs/decisions/20261211-settings-groups-appearance.md), there in a demo too
      const a = await mount(<MemoryRouter><SettingsPane tab="appearance" /><DialogHost /></MemoryRouter>)
      try {
        await a.until(() => a.find('theme-cards'), 'the theme cards')
        expect(a.html()).toContain('role="radiogroup"')
      } finally { await a.unmount() }
    }
  })
})
