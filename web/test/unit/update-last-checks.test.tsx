// Admin › System › Updates: why each automatic updater did or did not install at its last check
// (pages/admin/System.tsx LastUpdateChecks, UpdateStatus.lastChecks; plan 20261129-1812-update-skip-reason).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { formatDateTime } from '../../src/lib/format'
import { translate, useLocaleStore } from '../../src/i18n'
import { LastUpdateChecks } from '../../src/pages/admin/System'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'en' }) })
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }) })

const app = { at: '2026-11-30T01:00:00.000Z', result: 'skipped' as const, reason: 'release 0.23.0 waits for the update window 03:00-05:00 (Asia/Seoul)' }
const root = { at: '2026-11-30T01:05:00.000Z', result: 'skipped' as const, reason: 'outside the update window 03:00-05:00 Asia/Seoul' }

describe('the last checks', () => {
  test("both lines, with their time and reason; the timer's run is named as the timer's", async () => {
    const m = await mount(<LastUpdateChecks checks={{ app, root: { ...root, scheduled: true } }} />)
    try {
      expect(m.get('update-last-app').textContent).toBe(translate('en', 'system.lastCheckApp', { date: formatDateTime(app.at, 'en'), reason: app.reason }))
      expect(m.get('update-last-root').textContent).toBe(translate('en', 'system.lastCheckRootTimer', { date: formatDateTime(root.at, 'en'), reason: root.reason }))
    } finally { await m.unmount() }
  })
  test("an administrator's run is not called the timer's; nothing recorded shows nothing", async () => {
    const m = await mount(<LastUpdateChecks checks={{ app: null, root }} />)
    try {
      expect(m.find('update-last-app')).toBeNull()
      expect(m.get('update-last-root').textContent).toBe(translate('en', 'system.lastCheckRoot', { date: formatDateTime(root.at, 'en'), reason: root.reason }))
      expect(m.get('update-last-root').textContent).toContain("Root updater's last run")
    } finally { await m.unmount() }
    const none = await mount(<LastUpdateChecks checks={undefined} />)
    try { expect(none.find('update-last-app')).toBeNull(); expect(none.find('update-last-root')).toBeNull() } finally { await none.unmount() }
  })
})
