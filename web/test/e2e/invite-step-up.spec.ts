// Invite people for an admin whose sign-in has not confirmed it's them yet (owner, 2026-12-23: the dialog showed
// "팀 설정이 바뀌는 일이라…" with only "다시 시도", refused again). The team link's read (GET /api/admin/team-link, an
// admin endpoint) is refused with step_up_required: the red line offers "본인 확인하기" in place of "다시 시도"; it
// opens "Confirm it's you" right there; once confirmed, the invite message shows without another click. Also for an
// admin with no way to confirm yet: the dialog opens on the first-time setup, and the message follows it.
// The mock server has no step-up: /api/me, the team link's refusal and the step-up endpoints are answered here.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, type Me } from '@mycel/shared/api'
import { DICTS } from '../../src/i18n'
import { reset, signIn } from './helpers'

const ko = DICTS.ko
const DANA = { username: 'dana', password: 'dana password 1' }
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
const CODES = ['abcde-fghjk', 'mnpqr-stuvw', 'xyz23-45678', 'abcde-22222', 'mnpqr-33333', 'xyz23-44444', 'abcde-55555', 'mnpqr-66666', 'xyz23-77777', 'abcde-88888']

type StepUp = NonNullable<Me['session']['stepUp']>
const stepUp = (o: Partial<StepUp> = {}): StepUp => ({ verified: false, methods: { totp: false, google: false }, googleLinked: false, recoveryLeft: 0, ...o })

/** /api/me with this step-up, and the team link refused until it is verified (as a hosted team server answers) */
async function serverAsks(page: Page, s: () => StepUp) {
  await page.route(/\/api\/me$/, async (r) => {
    if (r.request().method() !== 'GET') return r.fallback()
    const res = await r.fetch()
    if (!res.ok()) return r.fulfill({ response: res })
    const body = await res.json()
    body.session.stepUp = s()
    await r.fulfill({ response: res, json: body })
  })
  let refused = 0
  await page.route(/\/api\/admin\/team-link$/, (r) => {
    if (s().verified) return r.fallback()
    refused++
    return r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Forbidden', params: { reason: 'step_up_required' } } } })
  })
  return { refused: () => refused }
}

/** Dana (an admin) signed in, with an open team link, on the team menu's Invite people */
async function openInvite(page: Page) {
  await signIn(page, DANA)
  const made = await page.request.post('/api/admin/team-link', { headers: { [CSRF_HEADER]: '1' }, data: { groupIds: [], expiresInDays: 14 } })
  expect(made.ok(), `team link: ${made.status()}`).toBeTruthy()
  await page.getByTestId('team-menu').click()
  await page.getByTestId('team-menu-invite').click()
  await expect(page.getByRole('tab', { name: '팀원' })).toHaveAttribute('aria-selected', 'true')
}

/** the refusal on screen: its plain line and "본인 확인하기", no "다시 시도" */
async function refusalShown(page: Page) {
  const note = page.getByTestId('invite-step').getByRole('alert')
  await expect(note).toContainText(ko['stepUp.requiredHere'])
  await expect(page.getByTestId('load-error-step-up')).toHaveText(ko['stepUp.confirm'])
  await expect(note.getByRole('button', { name: ko['common.retry'] })).toHaveCount(0)
}

test('an admin with an authenticator: 본인 확인하기, the code, then the invite message', async ({ page }) => {
  await reset(page, { withAdmin: true })
  let state = stepUp({ methods: { totp: true, google: false }, recoveryLeft: 10 })
  const server = await serverAsks(page, () => state)
  let verifyBody: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/verify$/, (r) => {
    verifyBody = r.request().postDataJSON()
    state = { ...state, verified: true }
    return r.fulfill({ json: { ok: true } })
  })
  await openInvite(page)
  await refusalShown(page)
  await page.getByTestId('load-error-step-up').click()
  const dialog = page.getByTestId('step-up-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(ko['stepUp.dialog.action'])
  // closed unconfirmed: the way out stays, nothing read again
  const before = server.refused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await refusalShown(page)
  expect(server.refused()).toBe(before)
  // confirmed: the message, read again by itself
  await page.getByTestId('load-error-step-up').click()
  await page.getByTestId('mfa-code').fill('654321')
  await page.getByTestId('mfa-submit').click()
  await expect.poll(() => verifyBody).toMatchObject({ code: '654321' })
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('team-link-message')).toBeVisible()
  await expect(page.getByTestId('team-link-message')).toHaveValue(/http/)
  await expect(page.getByTestId('load-error-step-up')).toHaveCount(0)
})

test('an admin with no way to confirm yet: the first-time setup opens there, then the invite message', async ({ page }) => {
  await reset(page, { withAdmin: true })
  let state = stepUp()
  await serverAsks(page, () => state)
  await page.route(/\/api\/me\/mfa\/enrol$/, (r) => {
    const body = r.request().postDataJSON()
    if (body?.password !== DANA.password) return r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Enter your password.', params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } } } })
    return r.fulfill({ json: { secret: SECRET, otpauthUrl: `otpauth://totp/App:dana?secret=${SECRET}` } })
  })
  await page.route(/\/api\/me\/mfa\/enrol\/confirm$/, (r) => {
    state = stepUp({ verified: true, methods: { totp: true, google: false }, recoveryLeft: 10 })
    return r.fulfill({ json: { recoveryCodes: CODES } })
  })
  await openInvite(page)
  await refusalShown(page)
  await page.getByTestId('load-error-step-up').click()
  const dialog = page.getByTestId('step-up-dialog')
  await expect(dialog.getByTestId('step-up-card')).toBeVisible()
  await page.getByTestId('step-up-card-app').click()
  await page.getByTestId('step-up-setup-app-next').click()
  await page.getByTestId('reauth-password').fill(DANA.password)
  await page.getByTestId('reauth-confirm').click()
  await page.getByTestId('mfa-code').fill('123456')
  await page.getByTestId('mfa-submit').click()
  // the recovery codes, once; then the dialog closes and the place reads again
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(10)
  await page.getByTestId('mfa-recovery-saved-check').check()
  await page.getByTestId('mfa-recovery-done').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('team-link-message')).toHaveValue(/http/)
})
