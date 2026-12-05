// Text-message codes for the admin step-up (components/stepup/Sms.tsx, docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md
// "Web unit and e2e"): adding a number from Settings › Security with the consent tick, the step-up by a texted code
// (sent only when asked), "Didn't get it?" after 30 s with the Resend countdown, the paused state, phone width. The mock
// server has no step-up or SMS: /api/me and the SMS endpoints are answered here, as the hosting service would make the
// team server answer.
import { expect, test, type Page } from '@playwright/test'
import type { Me } from '@mycel/shared/api'
import { DICTS } from '../../src/i18n'
import { reset, signIn } from './helpers'

const t = DICTS.en
type StepUp = NonNullable<Me['session']['stepUp']>
const stepUp = (o: Partial<StepUp> = {}): StepUp => ({ verified: false, methods: { totp: false, google: false }, googleLinked: false, recoveryLeft: 0, sms: null, smsAvailable: true, ...o })
const CODES = Array.from({ length: 10 }, (_, i) => `abcde-${String(i).repeat(5)}`)

async function meWithStepUp(page: Page, s: () => StepUp) {
  await page.route(/\/api\/me$/, async (r) => {
    if (r.request().method() !== 'GET') return r.fallback()
    const res = await r.fetch()
    if (!res.ok()) return r.fulfill({ response: res })
    const body = await res.json()
    body.session.stepUp = s()
    await r.fulfill({ response: res, json: body })
  })
}

test('Settings › Security: add a number with the consent tick; the row shows only its last 4 digits and the safer-way line', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp({ verified: true, methods: { totp: true, google: false }, recoveryLeft: 10 })
  await meWithStepUp(page, () => state)
  let enrolBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/sms\/enrol$/, (r) => {
    enrolBody = r.request().postDataJSON()
    return r.fulfill({ json: { last4: '5678', resendAfterSec: 60 } })
  })
  let confirmBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/sms\/enrol\/confirm$/, (r) => {
    confirmBody = r.request().postDataJSON()
    state = { ...state, methods: { ...state.methods, sms: true }, sms: { last4: '5678', paused: false } }
    return r.fulfill({ json: { recoveryCodes: [] } })
  })
  await signIn(page)
  await page.goto('/settings/security')
  await expect(page.getByTestId('two-step-sms')).toContainText(t['settings.twoStep.sms'])
  await expect(page.getByTestId('two-step-sms-warning')).toHaveText(t['settings.twoStep.smsWarning'])
  await page.getByTestId('two-step-sms-add').click()
  await expect(page.getByTestId('sms-consent')).toContainText(t['sms.consent'])
  await expect(page.getByTestId('sms-privacy')).toHaveAttribute('href', /\/legal\/privacy$/)
  await page.getByTestId('sms-phone').fill('010 1234 5678')
  // without the tick nothing is sent
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('two-step-sms-setup-error')).toHaveText(t['sms.consentNeeded'])
  expect(enrolBody).toBeNull()
  await page.getByTestId('sms-consent-check').check()
  await page.getByTestId('sms-send').click()
  await expect.poll(() => enrolBody).toEqual({ phone: '+821012345678', consent: true })
  await expect(page.getByTestId('sms-sent')).toContainText('•••• 5678')
  await page.getByTestId('mfa-code').fill('123456')
  await page.getByTestId('mfa-submit').click()
  await expect.poll(() => confirmBody).toEqual({ code: '123456' })
  await expect(page.getByTestId('two-step-sms-desc')).toHaveText('•••• 5678')
  await expect(page.getByTestId('two-step-sms-remove')).toBeVisible()
  await expect(page.getByTestId('two-step-sms-change')).toBeVisible()
})

test('the step-up by text: sent only when asked; "Didn\'t get it?" after 30 s with the Resend countdown and the other ways', async ({ page }) => {
  await page.clock.install()
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp({ methods: { totp: true, google: false, sms: true }, sms: { last4: '5678', paused: false }, recoveryLeft: 10 })
  await meWithStepUp(page, () => state)
  let sends = 0
  await page.route(/\/api\/me\/mfa\/sms\/send$/, (r) => { sends++; return r.fulfill({ json: { last4: '5678', resendAfterSec: 60 } }) })
  let verifyBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/verify$/, (r) => {
    verifyBody = r.request().postDataJSON()
    state = { ...state, verified: true }
    return r.fulfill({ json: { ok: true } })
  })
  await signIn(page)
  await page.goto('/admin')
  // the authenticator first (stronger); text messages under "Try another way"
  await expect(page.getByTestId('step-up-confirm')).toHaveAttribute('data-method', 'totp')
  await page.getByTestId('step-up-use-sms').click()
  await expect(page.getByTestId('sms-step-up')).toHaveAttribute('data-step', 'ask')
  expect(sends).toBe(0)
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('sms-sent')).toContainText('•••• 5678')
  expect(sends).toBe(1)
  await expect(page.getByTestId('sms-didnt-get-it')).toHaveCount(0)
  await page.clock.fastForward(31_000)
  await expect(page.getByTestId('sms-didnt-get-it')).toBeVisible()
  await expect(page.getByTestId('sms-resend')).toBeDisabled()
  await expect(page.getByTestId('sms-didnt-get-it').getByTestId('step-up-use-totp')).toBeVisible()
  await expect(page.getByTestId('sms-didnt-get-it').getByTestId('step-up-use-recovery')).toBeVisible()
  await page.clock.fastForward(30_000)
  await expect(page.getByTestId('sms-resend')).toBeEnabled()
  await page.getByTestId('mfa-code').fill('246810')
  await page.getByTestId('mfa-submit').click()
  await expect.poll(() => verifyBody).toEqual({ code: '246810', method: 'sms' })
  await expect(page.getByTestId('step-up')).toHaveCount(0)
})

test('paused: text messages say so and nobody is locked out; phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp({ methods: { totp: false, google: false, sms: true }, sms: { last4: '5678', paused: true }, smsAvailable: false, recoveryLeft: 10 }))
  await signIn(page)
  await page.goto('/admin')
  // a paused number is never where the screen opens: the recovery code is
  await expect(page.getByTestId('step-up-confirm')).toHaveAttribute('data-method', 'recovery')
  await page.getByTestId('step-up-use-sms').click()
  await expect(page.getByTestId('sms-paused')).toHaveText(t['sms.paused'])
  await expect(page.getByTestId('sms-send')).toHaveCount(0)
  await page.goto('/settings/security')
  await expect(page.getByTestId('two-step-sms-desc')).toContainText(t['settings.twoStep.smsPaused'])
  const box = await page.getByTestId('two-step-sms').boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)
})
