// Two-step sign-in of owners and admins (server/src/auth/mfa.ts): the recovery codes screen has Copy and Download and
// asks before leaving without either; Settings › Security shows "Two-step sign-in" with the codes left and makes new
// codes after the password again (the mock server has no second factor: /api/me and the MFA endpoints are answered here).
import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import { DICTS } from '../../src/i18n'
import { OWNER, reset, signIn } from './helpers'

const t = DICTS.en
const CODES = ['abcde-fghjk', 'mnpqr-stuvw', 'xyz23-45678', 'abcde-22222', 'mnpqr-33333', 'xyz23-44444', 'abcde-55555', 'mnpqr-66666', 'xyz23-77777', 'abcde-88888']
const NEW = CODES.map((c) => c.replace(/^...../, 'nnnnn'))

/** /api/me with the owner's second factor as the server reports it */
async function meWithMfa(page: Page, mfa: () => { enrolled: boolean; verified: boolean; recoveryLeft: number }) {
  await page.route(/\/api\/me$/, async (r) => {
    if (r.request().method() !== 'GET') return r.fallback()
    const res = await r.fetch()
    if (!res.ok()) return r.fulfill({ response: res })
    const body = await res.json()
    body.session.mfa = mfa()
    await r.fulfill({ response: res, json: body })
  })
}

test('enrolment: Copy, Download (.txt) and a question when neither was used', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = { enrolled: false, verified: false, recoveryLeft: 0 }
  await meWithMfa(page, () => state)
  await page.route(/\/api\/me\/mfa\/enrol$/, (r) => r.fulfill({ json: { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/App:olga?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' } }))
  await page.route(/\/api\/me\/mfa\/enrol\/confirm$/, (r) => { state = { enrolled: true, verified: true, recoveryLeft: 10 }; return r.fulfill({ json: { recoveryCodes: CODES } }) })
  await signIn(page)
  // the page reads /api/me again (the sign-in's own answer has no second factor in the mock)
  await page.goto('/')
  await expect(page).toHaveURL(/\/mfa/)
  await page.getByTestId('mfa-code').fill('123456')
  await page.getByTestId('mfa-submit').click()
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(10)
  // leaving without Copy or Download first warns in place (the codes stay); Copy takes the warning away
  await page.getByTestId('mfa-recovery-done').click()
  await expect(page.getByTestId('mfa-recovery-unsaved')).toHaveText(t['mfa.recoveryUnsavedBody'])
  await expect(page.getByTestId('mfa-recovery-done')).toHaveText(t['mfa.recoveryUnsavedGo'])
  await expect(page.getByTestId('mfa-recovery-codes')).toBeVisible()
  // Copy: every code on the clipboard, one a line
  await page.getByTestId('mfa-recovery-copy').click()
  await expect(page.getByTestId('mfa-recovery-kept')).toHaveText(t['mfa.recoveryCopied'])
  const clip = await page.evaluate(() => navigator.clipboard.readText())
  for (const c of CODES) expect(clip).toContain(`\n${c}\n`)
  // Download: a .txt with the same codes
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('mfa-recovery-download').click()])
  expect(dl.suggestedFilename()).toMatch(/-olga-recovery-codes\.txt$/)
  const file = fs.readFileSync((await dl.path())!, 'utf8')
  for (const c of CODES) expect(file).toContain(c)
  await expect(page.getByTestId('mfa-recovery-kept')).toHaveText(t['mfa.recoveryDownloaded'])
  // saved: no warning, the first press goes on
  await expect(page.getByTestId('mfa-recovery-unsaved')).toHaveCount(0)
  await page.getByTestId('mfa-recovery-done').click()
  await expect(page).not.toHaveURL(/\/mfa/)
})

test('Settings › Security: two-step sign-in, codes left, new codes after the password', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state = { enrolled: true, verified: true, recoveryLeft: 2 }
  await meWithMfa(page, () => state)
  let body: Record<string, unknown> | null = null
  await page.route(/\/api\/me\/mfa\/recovery-codes$/, (r) => {
    body = r.request().postDataJSON()
    if (body?.password !== OWNER.password) return r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Wrong password.', fields: { 'body.password': 'wrong password' } } } })
    state = { ...state, recoveryLeft: 10 }
    return r.fulfill({ json: { recoveryCodes: NEW } })
  })
  await signIn(page)
  await page.goto('/settings/security')
  const section = page.getByTestId('security-two-step')
  await expect(section).toBeVisible()
  await expect(page.getByRole('heading', { name: t['settings.twoStep.title'] })).toBeVisible()
  await expect(page.getByTestId('two-step-left')).toContainText('2 codes left')
  await page.getByTestId('two-step-renew').click()
  // a wrong password stays in the dialog
  await page.getByTestId('reauth-password').fill('nope nope nope')
  await page.getByTestId('reauth-confirm').click()
  await expect(page.getByText('Wrong password.')).toBeVisible()
  await page.getByTestId('reauth-password').fill(OWNER.password)
  await page.getByTestId('reauth-confirm').click()
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(10)
  await expect(page.getByTestId('mfa-recovery-codes')).toContainText(NEW[0]!)
  await page.getByTestId('mfa-recovery-download').click()
  await page.getByTestId('mfa-recovery-done').click()
  await expect(page.getByTestId('mfa-recovery-codes')).toHaveCount(0)
  await expect(page.getByTestId('two-step-left')).toContainText('10 codes left')
})

test('someone without a second factor (a member) sees no two-step section', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await page.goto('/settings/security')
  await expect(page.getByTestId('device-name').first()).toBeVisible()
  await expect(page.getByTestId('security-two-step')).toHaveCount(0)
})

test('Admin › Members lists owners and admins without two-step sign-in, with a reminder to copy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await reset(page, { teamLocale: 'en', usersFollowTeam: true, withAdmin: true })
  await page.route(/\/api\/admin\/users(\?.*)?$/, async (r) => {
    if (r.request().method() !== 'GET') return r.fallback()
    const res = await r.fetch()
    const body = await res.json()
    // the owner and one admin have none yet
    body.mfaMissing = body.items.filter((u: { role: string }) => u.role === 'owner' || u.role === 'admin').map((u: { id: string }) => u.id)
    await r.fulfill({ response: res, json: body })
  })
  await signIn(page)
  await page.goto('/admin/members')
  const card = page.getByTestId('members-mfa-missing')
  await expect(card).toBeVisible()
  const rows = card.getByTestId('mfa-missing-row')
  const n = await rows.count()
  expect(n).toBeGreaterThanOrEqual(2)
  // the signed-in owner is "you", without a reminder; the others have one
  await expect(card.getByText(t['members.mfaMissing.you'])).toBeVisible()
  const remind = card.getByRole('button', { name: t['members.mfaMissing.remind'] }).first()
  await remind.click()
  const clip = await page.evaluate(() => navigator.clipboard.readText())
  expect(clip).toContain('127.0.0.1')
  expect(clip).toContain('two-step sign-in')
})

// ---- re-QA 12-03 (docs/AGENTS/plan/20261203-0454-qa-auth-settings-1203.md) ----
const ko = DICTS.ko

/** the code step as the server keeps it: pending until a code is in, and nothing but the code step answers meanwhile */
async function codeStep(page: Page, enrolled: boolean) {
  let state = { enrolled, verified: false, recoveryLeft: enrolled ? 10 : 0 }
  await meWithMfa(page, () => state)
  await page.route(/\/api\/me$/, async (r) => {
    if (r.request().method() !== 'PATCH' || state.verified) return r.fallback()
    return r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Forbidden', params: { reason: 'mfa_required' } } } })
  })
  await page.route(/\/api\/me\/mfa\/enrol$/, (r) => r.fulfill({ json: { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/App:olga?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' } }))
  let sent = 0
  await page.route(/\/api\/me\/mfa\/(enrol\/confirm|verify)$/, (r) => {
    sent++
    state = { enrolled: true, verified: true, recoveryLeft: 10 }
    return r.fulfill({ json: /confirm$/.test(r.request().url()) ? { recoveryCodes: CODES } : { ok: true } })
  })
  await signIn(page)
  await page.goto('/')
  await expect(page).toHaveURL(/\/mfa/)
  return { sent: () => sent }
}

test('NEW-C-1: a 5-digit code is answered in the screen\'s language, without asking the server', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  const s = await codeStep(page, false)
  await page.getByTestId('mfa-code').fill('12345')
  await page.getByTestId('mfa-submit').click()
  await expect(page.getByTestId('mfa-error')).toHaveText(t['mfa.codeSix'])
  await expect(page.getByText(/Too small|expected string/)).toHaveCount(0)
  expect(s.sent()).toBe(0)
})

test('NEW-C-4 + NEW-C-2: the language changes at once on the code step, and a change on the codes screen keeps the codes', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await codeStep(page, false)
  await page.getByTestId('auth-locale').selectOption('ko')
  await expect(page.getByRole('heading', { name: ko['mfa.enrolTitle'] })).toBeVisible()
  await page.waitForTimeout(500)
  // not put back by a refused save
  await expect(page.getByRole('heading', { name: ko['mfa.enrolTitle'] })).toBeVisible()
  await page.getByTestId('mfa-code').fill('123 456')
  await page.getByTestId('mfa-submit').click()
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(10)
  // the account is read again with its new language (the sign-in is verified now): the codes stay
  await page.getByTestId('auth-locale').selectOption('en')
  await expect(page.getByRole('heading', { name: t['mfa.recoveryTitle'] })).toBeVisible()
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(10)
  await page.waitForTimeout(500)
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(10)
  await expect(page.getByText(t['notFound.title'])).toHaveCount(0)
  await page.getByTestId('mfa-recovery-copy').click()
  await page.getByTestId('mfa-recovery-done').click()
  await expect(page).not.toHaveURL(/\/mfa/)
  await expect(page.getByTestId('mfa-recovery-codes')).toHaveCount(0)
})

test('the code step\'s address after the code: where it was heading, never "Page not found"', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithMfa(page, () => ({ enrolled: true, verified: true, recoveryLeft: 10 }))
  await signIn(page)
  await page.goto('/mfa?next=%2Fsettings%2Fsecurity')
  await expect(page).toHaveURL(/\/settings\/security/)
})

test('NEW-C-3: an owner who has not set it up: Settings › Security says it is optional and sets it up', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  let state: { enrolled: boolean; verified: boolean; recoveryLeft: number } | null = null
  await page.route(/\/api\/me$/, async (r) => {
    if (r.request().method() !== 'GET') return r.fallback()
    const res = await r.fetch()
    if (!res.ok()) return r.fulfill({ response: res })
    const body = await res.json()
    if (state) body.session.mfa = state
    body.session.mfaPolicy = 'personal'
    await r.fulfill({ response: res, json: body })
  })
  // the server asks for the password again before an authenticator is added from Settings (round 2 of the re-audit)
  let enrolBody: { password?: string } | null = null
  await page.route(/\/api\/me\/mfa\/enrol$/, (r) => {
    enrolBody = r.request().postDataJSON() as { password?: string } | null
    if (enrolBody?.password !== OWNER.password) return r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Wrong password.', params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } } } })
    return r.fulfill({ json: { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/App:olga?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' } })
  })
  await page.route(/\/api\/me\/mfa\/enrol\/confirm$/, (r) => { state = { enrolled: true, verified: true, recoveryLeft: 10 }; return r.fulfill({ json: { recoveryCodes: CODES } }) })
  await signIn(page)
  await page.goto('/settings/security')
  const section = page.getByTestId('security-two-step')
  await expect(section).toBeVisible()
  await expect(page.getByText(t['settings.twoStep.descOff'])).toBeVisible()
  await expect(page.getByText(/can't be turned off/)).toHaveCount(0)
  await page.getByTestId('two-step-setup').click()
  await page.getByTestId('reauth-password').fill(OWNER.password)
  await page.getByTestId('reauth-confirm').click()
  await expect(page.getByTestId('mfa-secret')).toBeVisible()
  expect(enrolBody).toEqual({ password: OWNER.password })
  await page.getByTestId('mfa-code').fill('123456')
  await page.getByTestId('mfa-submit').click()
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(10)
  await page.getByTestId('mfa-recovery-download').click()
  await page.getByTestId('mfa-recovery-done').click()
  await expect(page.getByTestId('two-step-left')).toContainText('10 codes left')
  await expect(page.getByText(t['settings.twoStep.desc'])).toBeVisible()
})

test('NEW-C-3: the owner resets someone\'s two-step sign-in in Admin › Members (password again)', async ({ page }) => {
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
  // the admin's row menu has it (the owner's own row has none)
  await page.getByTestId('member-more').and(page.getByLabel(/Dana/)).first().click()
  // only on the people with it set up (eve has none)
  await expect(page.locator('[data-testid="mfa-reset-eve"]')).toHaveCount(0)
  const item = page.locator('[data-testid^="mfa-reset-"]')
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

test('the code step: a sign-in whose password check is old gets "Sign in again" instead of the QR code', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await meWithMfa(page, () => ({ enrolled: false, verified: false, recoveryLeft: 0 }))
  await page.route(/\/api\/me\/mfa\/enrol$/, (r) => r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'Sign in again.', params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } } } }))
  await signIn(page)
  await page.goto('/')
  await expect(page).toHaveURL(/\/mfa/)
  await expect(page.getByText(t['mfa.signInAgain'])).toBeVisible()
  await expect(page.getByTestId('mfa-secret')).toHaveCount(0)
  await page.getByTestId('mfa-sign-in-again').click()
  await expect(page).toHaveURL(/\/login/)
})
