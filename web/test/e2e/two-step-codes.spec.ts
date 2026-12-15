// The admin step-up of owners and admins (server/src/auth/mfa.ts, docs/AGENTS/plan/20261205-0035-admin-step-up-mfa.md):
// signing in asks nothing; Admin shows "Confirm it's you" (or the first-time setup) until the sign-in is stepped up,
// with "Back to the app"; the recovery codes are shown once with Copy, Download and "I saved them"; Settings › Security
// lists the methods. The mock server has no step-up: /api/me and the step-up endpoints are answered here.
import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import type { Me } from '@mycel/shared/api'
import { DICTS } from '../../src/i18n'
import { OWNER, reset, signIn } from './helpers'

const t = DICTS.en
const CODES = ['abcde-fghjk', 'mnpqr-stuvw', 'xyz23-45678', 'abcde-22222', 'mnpqr-33333', 'xyz23-44444', 'abcde-55555', 'mnpqr-66666', 'xyz23-77777', 'abcde-88888']
const NEW = CODES.map((c) => c.replace(/^...../, 'nnnnn'))
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

type StepUp = NonNullable<Me['session']['stepUp']>
const stepUp = (o: Partial<StepUp> = {}): StepUp => ({ verified: false, methods: { totp: false, google: false }, googleLinked: false, recoveryLeft: 0, ...o })

/** /api/me with the owner's step-up as the server reports it */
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

test('signing in asks nothing; Admin shows the first-time setup, then the codes once, then the page', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp()
  await meWithStepUp(page, () => state)
  let enrolBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/enrol$/, (r) => {
    enrolBody = r.request().postDataJSON()
    if (enrolBody?.password !== OWNER.password) return r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Enter your password.', params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } } } })
    return r.fulfill({ json: { secret: SECRET, otpauthUrl: `otpauth://totp/App:olga?secret=${SECRET}` } })
  })
  let confirmBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/enrol\/confirm$/, (r) => {
    confirmBody = r.request().postDataJSON()
    state = stepUp({ verified: true, methods: { totp: true, google: false }, recoveryLeft: 10 })
    return r.fulfill({ json: { recoveryCodes: CODES } })
  })
  await signIn(page)
  // the app opens as usual: no code step
  await page.goto('/')
  await expect(page).not.toHaveURL(/\/mfa/)
  await page.goto('/admin/members')
  await expect(page.getByTestId('step-up-title')).toHaveText(t['stepUp.card.title'])
  await expect(page.getByTestId('step-up-sub')).toHaveText(t['stepUp.card.lead'])
  await expect(page.getByTestId('step-up-back')).toBeVisible()
  // the card: no passkey here and this server sends no texts, so the authenticator app is the one button; "Other ways"
  // has text messages greyed with the reason and no Google (none linked)
  await expect(page.getByTestId('step-up-card')).toHaveAttribute('data-buttons', 'app')
  await page.getByTestId('step-up-card-other-ways').click()
  await expect(page.getByTestId('step-up-setup-use-google')).toHaveCount(0)
  await expect(page.getByTestId('step-up-setup-use-app')).toHaveCount(0)
  await expect(page.getByTestId('step-up-setup-use-sms')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('step-up-setup-use-sms-desc')).toHaveText(/./)
  await page.getByTestId('step-up-card-app').click()
  // the steps, all named, the first one current; the lead line only over the card
  await expect(page.getByTestId('step-up-sub')).toHaveCount(0)
  await expect(page.getByTestId('step-up-setup-app-steps').locator('li')).toHaveText([t['stepUp.setup.step1'], t['stepUp.setup.step2'], t['stepUp.setup.step3']])
  await expect(page.getByTestId('step-up-setup-app-steps').locator('li').first()).toHaveAttribute('aria-current', 'step')
  // 1. get an app: both store links on a computer, as words
  await expect(page.getByTestId('step-up-setup-app-appStore')).toHaveText(new RegExp(t['stepUp.setup.appStore']))
  await expect(page.getByTestId('step-up-setup-app-googlePlay')).toHaveText(new RegExp(t['stepUp.setup.googlePlay']))
  // 2. the password again (trust on first use), then the QR code and the key
  await page.getByTestId('step-up-setup-app-have-app').click()
  await page.getByTestId('reauth-password').fill(OWNER.password)
  await page.getByTestId('reauth-confirm').click()
  await expect(page.getByTestId('mfa-secret')).toBeVisible()
  await expect(page.getByTestId('step-up-setup-app-steps')).toHaveAttribute('data-at', '1')
  // "Previous step" back to the app, then on again
  await page.getByTestId('step-up-setup-app-prev').click()
  await expect(page.getByTestId('step-up-setup-app-steps')).toHaveAttribute('data-at', '0')
  await page.getByTestId('step-up-setup-app-have-app').click()
  await page.getByTestId('step-up-setup-app-next').click()
  await expect(page.getByTestId('step-up-setup-app-steps')).toHaveAttribute('data-at', '2')
  await page.getByTestId('step-up-setup-app-prev').click()
  await expect(page.getByTestId('mfa-secret')).toBeVisible()
  await page.getByTestId('step-up-setup-app-next').click()
  // 3. a 5-digit code is answered here, in words, without asking the server
  await page.getByTestId('mfa-code').fill('12345')
  await page.getByTestId('mfa-submit').click()
  await expect(page.getByTestId('mfa-error')).toHaveText(t['mfa.codeSix'])
  expect(confirmBody).toBeNull()
  // "Remember this device for 30 days" is on by default; cleared, the device is not remembered
  await expect(page.getByTestId('step-up-remember-check')).toBeChecked()
  await page.getByTestId('step-up-remember-check').uncheck()
  await page.getByTestId('mfa-code').fill('123 456')
  await page.getByTestId('mfa-submit').click()
  await expect.poll(() => confirmBody).toEqual({ code: '123456', trustDevice: false })
  // 4. the codes, once, above the next read of the account: Continue waits for "I saved them"
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(10)
  await expect(page.getByTestId('mfa-recovery-done')).toBeDisabled()
  await page.getByTestId('mfa-recovery-copy').click()
  const clip = await page.evaluate(() => navigator.clipboard.readText())
  for (const c of CODES) expect(clip).toContain(`\n${c}\n`)
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('mfa-recovery-download').click()])
  expect(dl.suggestedFilename()).toMatch(/-olga-recovery-codes\.txt$/)
  for (const c of CODES) expect(fs.readFileSync((await dl.path())!, 'utf8')).toContain(c)
  await page.getByTestId('mfa-recovery-saved-check').check()
  await page.getByTestId('mfa-recovery-done').click()
  // the page that was asked for
  await expect(page.getByTestId('step-up')).toHaveCount(0)
  await expect(page.getByTestId('admin-column')).toBeVisible()
})

test('with an authenticator: a code opens Admin; "Back to the app" leaves without one', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp({ methods: { totp: true, google: false }, recoveryLeft: 10 })
  await meWithStepUp(page, () => state)
  let verifyBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/verify$/, (r) => {
    verifyBody = r.request().postDataJSON()
    state = { ...state, verified: true }
    return r.fulfill({ json: { ok: true } })
  })
  await signIn(page)
  await page.goto('/admin')
  await expect(page.getByTestId('step-up-title')).toHaveText(t['stepUp.title'])
  await expect(page.getByTestId('step-up-confirm')).toHaveAttribute('data-method', 'totp')
  // another way: a recovery code, and back
  await page.getByTestId('step-up-use-recovery').click()
  await expect(page.getByTestId('step-up-method-recovery')).toBeVisible()
  await page.getByTestId('step-up-use-totp').click()
  // out and in again
  await page.getByTestId('step-up-back').click()
  await expect(page).not.toHaveURL(/\/admin/)
  await page.goto('/admin')
  await page.getByTestId('mfa-code').fill('654321')
  await page.getByTestId('mfa-submit').click()
  await expect.poll(() => verifyBody).toEqual({ code: '654321' })
  await expect(page.getByTestId('step-up')).toHaveCount(0)
})

test('a locked step-up says until when, and the rest of the app works', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp({ methods: { totp: true, google: false }, recoveryLeft: 10, lockedUntil: new Date(Date.now() + 15 * 60_000).toISOString() }))
  await signIn(page)
  await page.goto('/admin')
  await expect(page.getByTestId('step-up-locked')).toBeVisible()
  await expect(page.getByTestId('mfa-code')).toHaveCount(0)
})

test('Settings › Security: the methods, codes left, new codes in a stepped-up sign-in', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = stepUp({ verified: true, methods: { totp: true, google: false }, recoveryLeft: 2 })
  await meWithStepUp(page, () => state)
  await page.route(/\/api\/me\/mfa\/recovery-codes$/, (r) => {
    state = { ...state, recoveryLeft: 10 }
    return r.fulfill({ json: { recoveryCodes: NEW } })
  })
  await signIn(page)
  await page.goto('/settings/security')
  await expect(page.getByTestId('security-two-step')).toBeVisible()
  await expect(page.getByRole('heading', { name: t['settings.twoStep.title'] })).toBeVisible()
  await expect(page.getByTestId('two-step-google')).toHaveCount(0)
  await expect(page.getByTestId('two-step-remove')).toBeVisible()
  await expect(page.getByTestId('two-step-left')).toContainText('2 codes left')
  await page.getByTestId('two-step-renew').click()
  await expect(page.getByTestId('mfa-recovery-codes')).toContainText(NEW[0]!)
  await page.getByTestId('mfa-recovery-download').click()
  await page.getByTestId('mfa-recovery-done').click()
  await expect(page.getByTestId('two-step-left')).toContainText('10 codes left')
})

test('Settings › Security: a change before the step-up asks to confirm it first', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithStepUp(page, () => stepUp({ googleLinked: true, methods: { totp: true, google: true }, recoveryLeft: 10 }))
  await signIn(page)
  await page.goto('/settings/security')
  await expect(page.getByTestId('two-step-google')).toContainText(t['settings.twoStep.googleDesc'])
  await page.getByTestId('two-step-renew').click()
  await expect(page.getByTestId('step-up')).toBeVisible()
  await expect(page.getByTestId('step-up-google')).toBeVisible()
})

test('someone without the step-up (a member) sees no two-step section', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await page.goto('/settings/security')
  await expect(page.getByTestId('device-name').first()).toBeVisible()
  await expect(page.getByTestId('security-two-step')).toHaveCount(0)
})

test('the owner resets someone\'s two-step verification in Admin › Members (password again)', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true, withAdmin: true })
  let adminId = ''
  await page.route(/\/api\/admin\/users(\?.*)?$/, async (r) => {
    if (r.request().method() !== 'GET') return r.fallback()
    const res = await r.fetch()
    const body = await res.json()
    adminId = 'dana'
    body.mfaOn = ['dana']
    await r.fulfill({ response: res, json: body })
  })
  let reset_: Record<string, unknown> | null = null
  await page.route(/\/api\/admin\/users\/[^/]+\/mfa-reset$/, (r) => {
    const body = r.request().postDataJSON()
    if (body?.password !== OWNER.password) return r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Wrong password.', fields: { 'body.password': 'wrong password' } } } })
    reset_ = { url: r.request().url(), ...body }
    return r.fulfill({ json: { ok: true } })
  })
  await signIn(page)
  await page.goto('/admin/members')
  await page.getByTestId('member-more').and(page.getByLabel(/Dana/)).first().click()
  await expect(page.locator('[data-testid="mfa-reset-eve"]')).toHaveCount(0)
  const item = page.locator('[data-testid^="mfa-reset-"]')
  await expect(item.first()).toHaveText(new RegExp(t['members.mfaReset']))
  await item.first().click()
  await page.getByTestId('reauth-password').fill(OWNER.password)
  await page.getByTestId('reauth-confirm').click()
  await expect.poll(() => reset_).not.toBeNull()
  expect(String(reset_!.url)).toContain(adminId)
})

test('#44: the sign-in card says which team address this is', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await page.goto('/login')
  await expect(page.getByTestId('login-team-host')).toContainText('127.0.0.1')
})
