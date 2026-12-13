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
  // where each text goes: behind "Learn more", one tap away
  await expect(page.getByTestId('sms-processors')).toBeHidden()
  await page.getByTestId('sms-consent-more').click()
  await expect(page.getByTestId('sms-processors')).toHaveText(t['sms.consentProcessors'])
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

test('first-time setup: text messages are a way to pick; number, code, a wrong code, then the codes', async ({ page }) => {
  await page.clock.install()
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp()
  await meWithStepUp(page, () => state)
  await page.route(/\/api\/me\/mfa\/sms\/enrol$/, (r) => r.fulfill({ json: { last4: '5678', resendAfterSec: 60 } }))
  let sends = 0
  await page.route(/\/api\/me\/mfa\/sms\/send$/, (r) => { sends++; return r.fulfill({ json: { last4: '5678', resendAfterSec: 60 } }) })
  let tries = 0
  await page.route(/\/api\/me\/mfa\/sms\/enrol\/confirm$/, (r) => {
    if (++tries === 1) return r.fulfill({ status: 400, json: { error: { code: 'validation', message: 'That code is not right.', fields: { 'body.code': 'wrong code' } } } })
    state = stepUp({ verified: true, methods: { totp: false, google: false, sms: true }, sms: { last4: '5678', paused: false }, recoveryLeft: 10 })
    return r.fulfill({ json: { recoveryCodes: ['abcde-fghjk', 'mnpqr-stuvw'] } })
  })
  await signIn(page)
  await page.goto('/admin')
  // texts are on: "Text me a code" is a button on the card, the authenticator app under "Other ways"
  await expect(page.getByTestId('step-up-card')).toHaveAttribute('data-buttons', 'sms')
  await expect(page.getByTestId('step-up-card-sms')).toHaveText(t['stepUp.card.sms'])
  await page.getByTestId('step-up-card-sms').click()
  await expect(page.getByTestId('step-up-setup-sms-steps').locator('li')).toHaveText([t['sms.stepNumber'], t['sms.stepCode']])
  // "Choose another way" goes back to the card
  await page.getByTestId('step-up-setup-back').click()
  await expect(page.getByTestId('step-up-card')).toBeVisible()
  await page.getByTestId('step-up-card-other-ways').click()
  await expect(page.getByTestId('step-up-setup-use-app')).toBeVisible()
  await page.getByTestId('step-up-card-sms').click()
  await page.getByTestId('sms-phone').fill('010 1234 5678')
  await page.getByTestId('sms-consent-check').check()
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('step-up-setup-sms-steps')).toHaveAttribute('data-at', '1')
  await expect(page.getByTestId('sms-sent')).toContainText(t['sms.codeHint'])
  // "Previous step" goes back to the number, separate from "Choose another way"
  await page.getByTestId('step-up-setup-sms-prev').click()
  await expect(page.getByTestId('step-up-setup-sms-steps')).toHaveAttribute('data-at', '0')
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('step-up-setup-sms-steps')).toHaveAttribute('data-at', '1')
  await page.getByTestId('mfa-code').fill('111111')
  await page.getByTestId('mfa-submit').click()
  await expect(page.getByTestId('mfa-error')).toHaveText('That code is not right.')
  await page.clock.fastForward(61_000)
  await page.getByTestId('sms-resend').click()
  await expect.poll(() => sends).toBe(1)
  await page.getByTestId('mfa-code').fill('222222')
  await page.getByTestId('mfa-submit').click()
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(2)
})

test('first-time setup on a hosted team whose texts are not on yet: the row under "Other ways" is greyed with "not on this team yet"', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  expect((await page.request.post('/__test/cloud', { data: { on: true } })).ok()).toBeTruthy()
  await meWithStepUp(page, () => stepUp({ smsAvailable: false, googleLinked: true }))
  await signIn(page)
  await page.goto('/admin')
  // no texts and no passkey: the authenticator app is the one button; Google and the greyed texts under "Other ways"
  await expect(page.getByTestId('step-up-card')).toHaveAttribute('data-buttons', 'app')
  await page.getByTestId('step-up-card-other-ways').click()
  await expect(page.getByTestId('step-up-setup-use-sms')).toHaveAttribute('aria-disabled', 'true')
  // greyed, still in the tab order, its reason read with it; a click does nothing
  await expect(page.getByTestId('step-up-setup-use-sms')).toHaveAccessibleDescription(t['stepUp.setup.smsNotYet'])
  await page.getByTestId('step-up-setup-use-sms').focus()
  await expect(page.getByTestId('step-up-setup-use-sms')).toBeFocused()
  await page.getByTestId('step-up-setup-use-sms').click({ force: true })
  await expect(page.getByTestId('step-up-setup-methods')).toBeVisible()
  await expect(page.getByTestId('step-up-setup-use-sms-desc')).toHaveText(t['stepUp.setup.smsNotYet'])
  await page.getByTestId('step-up-setup-use-google').click()
  await expect(page.getByTestId('step-up-google')).toBeVisible()
})

test('first-time setup: a number the hosting service will not text brings the card back with the authenticator app first, texts still under Other ways', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp())
  await page.route(/\/api\/me\/mfa\/sms\/enrol$/, (r) => r.fulfill({ status: 422, json: { error: { code: 'validation', message: 'refused', params: { reason: 'refused_number' } } } }))
  await signIn(page)
  await page.goto('/admin')
  await page.getByTestId('step-up-card-sms').click()
  await page.getByTestId('sms-phone').fill('010 1234 5678')
  await page.getByTestId('sms-consent-check').check()
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('step-up-card-cant-text')).toHaveText(t['stepUp.card.cantText'])
  await expect(page.getByTestId('step-up-card')).toHaveAttribute('data-buttons', 'app')
  await expect(page.getByTestId('step-up-card-app')).toBeFocused()
  // texts stay under "Other ways", to try another number
  await page.getByTestId('step-up-card-other-ways').click()
  await expect(page.getByTestId('step-up-setup-use-sms')).not.toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('step-up-setup-use-app')).toHaveCount(0)
  await page.getByTestId('step-up-card-app').click()
  await expect(page.getByTestId('step-up-setup-app-steps')).toBeVisible()
})
