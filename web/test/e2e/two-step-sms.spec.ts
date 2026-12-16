// Text messages for the admin step-up (components/stepup/Sms.tsx, docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md
// "Web unit and e2e", docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 6): adding a number from
// Settings › Security with the country and the consent tick, the step-up by a text (started only when asked), the phone
// check in the hosting service's frame (the ticket by postMessage, never in the address; done, cancel, can't text),
// the paused state, phone width. The mock server has no step-up or SMS: /api/me and the SMS endpoints are answered
// here, as the hosting service would make the team server answer, and the phone-check page is a fake at its real
// address (fakePhoneCheck), so the app's CSP and frame rules are the real ones.
import { expect, test, type Page } from '@playwright/test'
import type { Me } from '@mycel/shared/api'
import { DICTS } from '../../src/i18n'
import { reset, signIn } from './helpers'

const t = DICTS.en
type StepUp = NonNullable<Me['session']['stepUp']>
const stepUp = (o: Partial<StepUp> = {}): StepUp => ({ verified: false, methods: { totp: false, google: false }, googleLinked: false, recoveryLeft: 0, sms: null, smsAvailable: true, smsCountries: ['KR', 'US', 'JP'], ...o })

const PAGE = 'https://account.trina.app/phone-check'
const NONCE = 'n'.repeat(30)
/** an answer of enrol or send: the frame address and a ticket whose payload names NONCE (the fake page reads it) */
const check = (nonce = NONCE) => ({ last4: '5678', frameUrl: `${PAGE}?for=acme.trina.app`, ticket: `${Buffer.from(JSON.stringify({ v: 1, nonce })).toString('base64url')}.c2ln`, nonce })

/** The hosting service's phone-check page, faked at its address: says ready, keeps the ticket it gets (its address is
 * checked to carry none), and posts done / closed when its buttons are clicked. `tickets`: the ticket strings it got. */
async function fakePhoneCheck(page: Page, o: { silent?: boolean } = {}) {
  const seen = { urls: [] as string[], tickets: [] as string[] }
  await page.exposeFunction('__phoneCheckTicket', (ticket: string) => { seen.tickets.push(ticket) })
  await page.route(`${PAGE}?**`, (r) => {
    seen.urls.push(r.request().url())
    // a page that never says ready (blocked, offline)
    if (o.silent) return r.fulfill({ contentType: 'text/html', body: '<!doctype html><body>Loading</body>' })
    return r.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="font:14px sans-serif">
      <p>Fake phone check</p><button id="done">Verify</button> <button id="cancel">Close</button> <button id="cant">Can't text</button> <button id="limit">Limit</button> <button id="limitOld">Limit (old)</button>
      <script>
        let nonce = null
        // as the real page: to the team page's origin only (the frame is opened with referrerPolicy origin), and a
        // ticket only from that window at that origin
        const team = new URL(document.referrer).origin
        const say = (m) => parent.postMessage(Object.assign({ type: 'trina-phone-check', v: 1 }, m), team)
        addEventListener('message', (e) => {
          if (e.source !== parent || e.origin !== team || !e.data || e.data.event !== 'ticket') return
          const p = e.data.ticket.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')
          nonce = JSON.parse(atob(p)).nonce
          document.body.dataset.ticket = 'yes'
          if (window.__phoneCheckTicket) window.__phoneCheckTicket(e.data.ticket)
        })
        say({ event: 'ready' })
        say({ event: 'height', px: 220 })
        document.getElementById('done').onclick = () => say({ event: 'done', nonce })
        document.getElementById('cancel').onclick = () => say({ event: 'closed', nonce, reason: 'cancel' })
        document.getElementById('cant').onclick = () => say({ event: 'closed', nonce, reason: 'cant_text' })
        // as the newer page: the time first, then the plain close for older team pages
        document.getElementById('limit').onclick = () => { say({ event: 'closed', nonce, reason: 'rate_limited', retryAfterSec: 3600 }); say({ event: 'closed', nonce, reason: 'rate_limited' }) }
        document.getElementById('limitOld').onclick = () => say({ event: 'closed', nonce, reason: 'rate_limited' })
      </script></body>` })
  })
  return seen
}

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

test('Settings › Security: add a number with the country and the consent tick, checked in the frame; the row shows only its last 4 digits and the safer-way line', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp({ verified: true, methods: { totp: true, google: false }, recoveryLeft: 10 })
  await meWithStepUp(page, () => state)
  const frame = await fakePhoneCheck(page)
  let enrolBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/sms\/enrol$/, (r) => {
    enrolBody = r.request().postDataJSON()
    return r.fulfill({ json: check() })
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
  // one consent line with the privacy policy link; no step bar, no hint, no "Learn more" (docs/decisions/20261215-sms-check-lean.md)
  await expect(page.getByTestId('sms-consent')).toHaveText(`${t['sms.consent']} · ${t['sms.privacy']}`)
  await expect(page.getByTestId('sms-privacy')).toHaveAttribute('href', /\/legal\/privacy$/)
  await expect(page.getByTestId('two-step-sms-setup-steps')).toHaveCount(0)
  await expect(page.getByTestId('sms-send')).toHaveText(t['sms.sendCode'])
  // the countries texts go to, by name with their code, and "Other country", in a picker inside the number field that
  // shows only the code; a number from another country is refused here
  await page.getByTestId('sms-country').selectOption('KR')
  await expect(page.getByTestId('sms-country-code')).toHaveText('+82')
  await expect(page.getByRole('combobox', { name: t['sms.country'] })).toBeVisible()
  await expect(page.getByRole('textbox', { name: t['sms.number'] })).toBeVisible()
  await expect(page.getByTestId('sms-country').locator('option')).toHaveText(['Japan (+81)', 'South Korea (+82)', 'United States (+1)', t['sms.otherCountry']])
  await page.getByTestId('sms-phone').fill('+1 415 555 0100')
  await page.getByTestId('sms-consent-check').check()
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('two-step-sms-setup-error')).toHaveText(t['sms.numberProblem'])
  await page.getByTestId('sms-phone').fill('010 1234 5678')
  // without the tick nothing is sent
  await page.getByTestId('sms-consent-check').uncheck()
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('two-step-sms-setup-error')).toHaveText(t['sms.consentNeeded'])
  expect(enrolBody).toBeNull()
  await page.getByTestId('sms-consent-check').check()
  await page.getByTestId('sms-send').click()
  await expect.poll(() => enrolBody).toEqual({ phone: '010 1234 5678', country: 'KR', consent: true })
  await expect(page.getByTestId('two-step-sms-setup')).toHaveAttribute('data-last4', '5678')
  // the frame at the page's address with only `for`; the ticket came by postMessage once the page said ready
  await expect(page.getByTestId('two-step-sms-setup-check')).toHaveAttribute('data-ready', 'true')
  await expect.poll(() => frame.tickets).toEqual([check().ticket])
  expect(frame.urls).toEqual([`${PAGE}?for=acme.trina.app`])
  await page.frameLocator('[data-testid="two-step-sms-setup-check-frame"]').locator('#done').click()
  await expect.poll(() => confirmBody).toEqual({ nonce: NONCE })
  await expect(page.getByTestId('two-step-sms-desc')).toHaveText('•••• 5678')
  await expect(page.getByTestId('two-step-sms-remove')).toBeVisible()
  await expect(page.getByTestId('two-step-sms-change')).toBeVisible()
})

test('the step-up by text: started only when asked, checked in the frame; Close goes back; the other ways stay under it', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp({ methods: { totp: true, google: false, sms: true }, sms: { last4: '5678', paused: false }, recoveryLeft: 10 })
  await meWithStepUp(page, () => state)
  await fakePhoneCheck(page)
  let sends = 0
  await page.route(/\/api\/me\/mfa\/sms\/send$/, (r) => { sends++; return r.fulfill({ json: check() }) })
  let verifyBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/sms\/verify$/, (r) => {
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
  // one button that names the number
  await expect(page.getByTestId('sms-send')).toHaveText(t['stepUp.useSms'].replace('{number}', '•••• 5678'))
  expect(sends).toBe(0)
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('sms-step-up')).toHaveAttribute('data-last4', '5678')
  expect(sends).toBe(1)
  await expect(page.getByTestId('step-up-other-ways').getByTestId('step-up-use-totp')).toBeVisible()
  // the page's Close: back to "Send code", nothing said
  await page.frameLocator('[data-testid="step-up-sms-check-frame"]').locator('#cancel').click()
  await expect(page.getByTestId('sms-step-up')).toHaveAttribute('data-step', 'ask')
  await expect(page.getByTestId('sms-error')).toHaveCount(0)
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('step-up-sms-check')).toHaveAttribute('data-ready', 'true')
  // a "done" from anywhere but the frame (here the team page's own window, same origin) is ignored
  await page.evaluate((nonce) => window.postMessage({ type: 'trina-phone-check', v: 1, event: 'done', nonce }, '*'), NONCE)
  await page.waitForTimeout(300)
  expect(verifyBody).toBeNull()
  await page.frameLocator('[data-testid="step-up-sms-check-frame"]').locator('#done').click()
  await expect.poll(() => verifyBody).toEqual({ nonce: NONCE })
  await expect(page.getByTestId('step-up')).toHaveCount(0)
})

test('the step-up by text: a check this server refuses says so and starts again from Send code', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp({ methods: { totp: false, google: false, sms: true }, sms: { last4: '5678', paused: false }, recoveryLeft: 10 }))
  await fakePhoneCheck(page)
  await page.route(/\/api\/me\/mfa\/sms\/send$/, (r) => r.fulfill({ json: check() }))
  await page.route(/\/api\/me\/mfa\/sms\/verify$/, (r) => r.fulfill({ status: 400, json: { error: { code: 'validation', message: 'x', params: { reason: 'sms_check_failed' } } } }))
  await signIn(page)
  await page.goto('/admin')
  await page.getByTestId('sms-send').click()
  await page.frameLocator('[data-testid="step-up-sms-check-frame"]').locator('#done').click()
  await expect(page.getByTestId('sms-error')).toHaveText(t['sms.checkFailed'])
  await expect(page.getByTestId('sms-step-up')).toHaveAttribute('data-step', 'ask')
})

test('the step-up by text: a page that never opens says so after a while, back at Send code, the other ways still there', async ({ page }) => {
  await page.clock.install()
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp({ methods: { totp: true, google: false, sms: true }, sms: { last4: '5678', paused: false }, recoveryLeft: 10 }))
  await fakePhoneCheck(page, { silent: true })
  await page.route(/\/api\/me\/mfa\/sms\/send$/, (r) => r.fulfill({ json: check() }))
  await signIn(page)
  await page.goto('/admin')
  await page.getByTestId('step-up-use-sms').click()
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('step-up-sms-check-loading')).toHaveText(t['sms.frameLoading'])
  await page.clock.runFor(21_000)
  await expect(page.getByTestId('sms-error')).toHaveText(t['sms.frameTimeout'])
  await expect(page.getByTestId('sms-step-up')).toHaveAttribute('data-step', 'ask')
  await expect(page.getByTestId('step-up-other-ways').getByTestId('step-up-use-totp')).toBeVisible()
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

test('first-time setup: text messages are a way to pick; number, the check, the page\'s Cancel back to the number, then the codes', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp()
  await meWithStepUp(page, () => state)
  await fakePhoneCheck(page)
  await page.route(/\/api\/me\/mfa\/sms\/enrol$/, (r) => r.fulfill({ json: check() }))
  await page.route(/\/api\/me\/mfa\/sms\/enrol\/confirm$/, (r) => {
    state = stepUp({ verified: true, methods: { totp: false, google: false, sms: true }, sms: { last4: '5678', paused: false }, recoveryLeft: 10 })
    return r.fulfill({ json: { recoveryCodes: ['abcde-fghjk', 'mnpqr-stuvw'] } })
  })
  await signIn(page)
  await page.goto('/admin')
  // texts are on: "Text me a code" is a button on the card, the authenticator app under "Other ways"
  await expect(page.getByTestId('step-up-card')).toHaveAttribute('data-buttons', 'sms')
  await expect(page.getByTestId('step-up-card-sms')).toHaveText(t['stepUp.card.sms'])
  await page.getByTestId('step-up-card-sms').click()
  await expect(page.getByTestId('step-up-setup-sms')).toHaveAttribute('data-step', 'number')
  await expect(page.getByTestId('step-up-setup-sms-steps')).toHaveCount(0)
  // "Choose another way" goes back to the card
  await page.getByTestId('step-up-setup-back').click()
  await expect(page.getByTestId('step-up-card')).toBeVisible()
  await page.getByTestId('step-up-card-other-ways').click()
  await expect(page.getByTestId('step-up-setup-use-app')).toBeVisible()
  await page.getByTestId('step-up-card-sms').click()
  await page.getByTestId('sms-country').selectOption('KR')
  await page.getByTestId('sms-phone').fill('010 1234 5678')
  await page.getByTestId('sms-consent-check').check()
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('step-up-setup-sms')).toHaveAttribute('data-step', 'code')
  // no "Previous step" of its own: the page's Cancel goes back to the number, separate from "Choose another way"
  await expect(page.getByTestId('step-up-setup-sms-prev')).toHaveCount(0)
  await page.frameLocator('[data-testid="step-up-setup-sms-check-frame"]').locator('#cancel').click()
  await expect(page.getByTestId('step-up-setup-sms')).toHaveAttribute('data-step', 'number')
  await expect(page.getByTestId('sms-phone')).toHaveValue('010 1234 5678')
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('step-up-setup-sms')).toHaveAttribute('data-step', 'code')
  await page.frameLocator('[data-testid="step-up-setup-sms-check-frame"]').locator('#done').click()
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(2)
})

test('first-time setup: "Other country" says at once that we cannot text there, with the authenticator app first', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp())
  let enrols = 0
  await page.route(/\/api\/me\/mfa\/sms\/enrol$/, (r) => { enrols++; return r.fulfill({ json: check() }) })
  await signIn(page)
  await page.goto('/admin')
  await page.getByTestId('step-up-card-sms').click()
  await page.getByTestId('sms-country').selectOption('other')
  await expect(page.getByTestId('step-up-card-cant-text')).toHaveText(t['stepUp.card.cantText'])
  await expect(page.getByTestId('step-up-card')).toHaveAttribute('data-buttons', 'app')
  expect(enrols).toBe(0)
})

test('first-time setup: the page says it cannot text the number: the card with the authenticator app first', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp())
  await fakePhoneCheck(page)
  await page.route(/\/api\/me\/mfa\/sms\/enrol$/, (r) => r.fulfill({ json: check() }))
  await signIn(page)
  await page.goto('/admin')
  await page.getByTestId('step-up-card-sms').click()
  await page.getByTestId('sms-country').selectOption('US')
  await page.getByTestId('sms-phone').fill('415 555 0100')
  await page.getByTestId('sms-consent-check').check()
  await page.getByTestId('sms-send').click()
  await page.frameLocator('[data-testid="step-up-setup-sms-check-frame"]').locator('#cant').click()
  await expect(page.getByTestId('step-up-card-cant-text')).toHaveText(t['stepUp.card.cantText'])
  await expect(page.getByTestId('step-up-card')).toHaveAttribute('data-buttons', 'app')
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
  await page.getByTestId('sms-country').selectOption('KR')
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
  await expect(page.getByTestId('step-up-setup-app')).toBeVisible()
})

test('in a dialog too: a number that cannot be texted brings the card back with the focus on the authenticator app, in the footer', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp())
  await page.route(/\/api\/me\/mfa\/sms\/enrol$/, (r) => r.fulfill({ status: 422, json: { error: { code: 'validation', message: 'refused', params: { reason: 'refused_number' } } } }))
  await signIn(page)
  await page.goto('/settings/security')
  await page.getByTestId('two-step-add').click()
  await page.getByTestId('step-up-card-sms').click()
  await page.getByTestId('sms-country').selectOption('KR')
  await page.getByTestId('sms-phone').fill('010 1234 5678')
  await page.getByTestId('sms-consent-check').check()
  await page.getByTestId('sms-send').click()
  await expect(page.getByTestId('step-up-card-cant-text')).toBeVisible()
  await expect(page.getByTestId('modal-footer').getByTestId('step-up-card-app')).toBeFocused()
})

test('the step-up by text: the limit says when it lifts (retryAfterSec); an older page without it gets the short line', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp({ methods: { totp: false, google: false, sms: true }, sms: { last4: '5678', paused: false }, recoveryLeft: 10 }))
  await fakePhoneCheck(page)
  await page.route(/\/api\/me\/mfa\/sms\/send$/, (r) => r.fulfill({ json: check() }))
  await signIn(page)
  await page.goto('/admin')
  await page.getByTestId('sms-send').click()
  await page.frameLocator('[data-testid="step-up-sms-check-frame"]').locator('#limit').click()
  // an hour away: "Too many tries. You can try again at 3:20 PM." (after 11 PM: tomorrow's daily wording), this browser's zone
  await expect(page.getByTestId('sms-error')).toHaveText(/^(Too many tries\. You can try again at|You've used up today's text checks\. You can try again tomorrow at) \d{1,2}:\d{2}\s?[AP]M\.$/)
  await page.getByTestId('sms-send').click()
  await page.frameLocator('[data-testid="step-up-sms-check-frame"]').locator('#limitOld').click()
  await expect(page.getByTestId('sms-error')).toHaveText(t['sms.tooManyLater'])
})
