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
