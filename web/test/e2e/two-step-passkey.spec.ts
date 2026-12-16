// Passkeys for the admin step-up (components/stepup/Passkey.tsx, lib/passkey.ts; docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 4 and "Web e2e": "Chrome virtual authenticator (CDP WebAuthn.addVirtualAuthenticator) for set-up and step-up").
// A real WebAuthn ceremony in Chromium against a virtual platform authenticator (Touch ID-like: internal, user
// verification), so the browser's own checks run: the page is at http://localhost (an address like 127.0.0.1 can't be
// a relying party). The mock server has no step-up: /api/me and the passkey endpoints are answered here as the team
// server would, and what the page sends is checked (the challenge, the origin, the ceremony type, the user handle).
// Also: signing in never asks; the card appears only at Admin; a closed OS sheet is no error but "Didn't finish";
// the card at 390 px; a passkey bound to another browser or app (a Touch ID one the desktop app made, owner QA
// 2026-12-15) never brings up the system sheet, only with "Use a passkey anyway".
import { expect, test, type CDPSession, type Page } from '@playwright/test'
import crypto from 'node:crypto'
import type { Me } from '@mycel/shared/api'
import { DICTS } from '../../src/i18n'
import { reset, signIn } from './helpers'

const t = DICTS.en
const PORT = Number(process.env.MOCK_PORT ?? 19143)
const ORIGIN = `http://localhost:${PORT}`
test.use({
  baseURL: ORIGIN,
  storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: 'mycel.joinInBrowser', value: '1' }] }] },
})

type StepUp = NonNullable<Me['session']['stepUp']>
const stepUp = (o: Partial<StepUp> = {}): StepUp => ({ verified: false, methods: { totp: false, google: false }, googleLinked: false, recoveryLeft: 0, sms: null, smsAvailable: false, ...o })
const b64u = (b: Buffer) => b.toString('base64url')
const clientData = (json: string) => JSON.parse(Buffer.from(json, 'base64url').toString('utf8')) as { type: string; challenge: string; origin: string }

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

/** a Touch ID-like authenticator in this page's browser: platform, resident keys, user verification that passes */
async function virtualAuthenticator(page: Page): Promise<{ cdp: CDPSession; id: string }> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return { cdp, id: authenticatorId }
}

const registrationOptions = (challenge: string, userHandle: string) => ({
  rp: { id: 'localhost', name: 'Acme' }, user: { id: userHandle, name: 'olga@example.com', displayName: 'Olga' }, challenge,
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], timeout: 300000, attestation: 'none',
  excludeCredentials: [], authenticatorSelection: { residentKey: 'preferred', userVerification: 'required', requireResidentKey: false }, extensions: { credProps: true },
})

test('signing in never asks; at Admin "Use a passkey" makes one in that tap, then the recovery codes; next time it confirms with it', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  const { cdp, id } = await virtualAuthenticator(page)
  let state = stepUp()
  await meWithStepUp(page, () => state)
  const userHandle = b64u(crypto.randomBytes(32))
  const regChallenge = b64u(crypto.randomBytes(32))
  let starts = 0
  let made: { id: string; body: any } | null = null
  await page.route(/\/api\/me\/mfa\/passkeys\/register\/start$/, async (r) => {
    starts++
    // the first passkey asks for the password again (trust on first use)
    const body = r.request().postDataJSON() ?? {}
    if (!body.password) return r.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'To add your first passkey, enter your password again.', params: { reason: 'reauth_required' }, fields: { 'body.password': 'required' } } } })
    return r.fulfill({ json: { options: registrationOptions(regChallenge, userHandle) } })
  })
  await page.route(/\/api\/me\/mfa\/passkeys\/register$/, async (r) => {
    const body = r.request().postDataJSON()
    made = { id: body.credential.id, body }
    state = stepUp({ verified: true, methods: { totp: false, google: false, passkey: true }, recoveryLeft: 10 })
    return r.fulfill({ json: { recoveryCodes: ['abcde-fghjk', 'mnpqr-stuvw'] } })
  })
  await signIn(page)
  // signed in: the app, no card, no prompt
  await expect(page.getByTestId('step-up')).toHaveCount(0)
  expect(starts).toBe(0)
  await page.goto('/admin')
  await expect(page.getByTestId('step-up-card')).toHaveAttribute('data-buttons', 'passkey')
  await expect(page.getByTestId('step-up-title')).toHaveText(t['stepUp.card.title'])
  await page.getByTestId('step-up-card-passkey').click()
  // the password first (the server asked for it), then the OS sheet (the virtual authenticator answers)
  await page.getByTestId('reauth-password').fill('correct horse battery')
  await page.getByTestId('reauth-confirm').click()
  await expect(page.getByTestId('mfa-recovery-codes').locator('li')).toHaveCount(2)
  // what the browser made: for this challenge, on this origin, a creation; the key is in the authenticator
  const sent = made!.body
  const cd = clientData(sent.credential.response.clientDataJSON)
  expect(cd).toMatchObject({ type: 'webauthn.create', challenge: regChallenge, origin: ORIGIN })
  expect(sent.credential.response.attestationObject.length).toBeGreaterThan(100)
  expect(sent.device).toMatch(/Chrome/)
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId: id })
  expect(credentials).toHaveLength(1)
  expect(credentials[0]!.rpId).toBe('localhost')
  expect(b64u(Buffer.from(credentials[0]!.userHandle!, 'base64'))).toBe(userHandle)
  await page.getByTestId('mfa-recovery-saved-check').check()
  await page.getByTestId('mfa-recovery-done').click()
  await expect(page.getByTestId('admin-column')).toBeVisible()

  // next sign-in: Admin opens on "Use a passkey"; the check answers the server's challenge
  state = stepUp({ methods: { totp: false, google: false, passkey: true }, recoveryLeft: 10 })
  const getChallenge = b64u(crypto.randomBytes(32))
  let checked: any = null
  await page.route(/\/api\/me\/mfa\/passkeys\/check\/start$/, (r) => r.fulfill({ json: { options: { challenge: getChallenge, rpId: 'localhost', timeout: 300000, userVerification: 'required', allowCredentials: [{ id: made!.id, type: 'public-key', transports: ['internal'] }] } } }))
  await page.route(/\/api\/me\/mfa\/passkeys\/check$/, (r) => {
    checked = r.request().postDataJSON()
    state = stepUp({ verified: true, methods: { totp: false, google: false, passkey: true }, recoveryLeft: 10 })
    return r.fulfill({ json: { ok: true } })
  })
  await page.goto('/admin')
  await expect(page.getByTestId('step-up-confirm')).toHaveAttribute('data-method', 'passkey')
  await page.getByTestId('step-up-passkey').click()
  await expect(page.getByTestId('step-up')).toHaveCount(0)
  expect(checked.credential.id).toBe(made!.id)
  expect(clientData(checked.credential.response.clientDataJSON)).toMatchObject({ type: 'webauthn.get', challenge: getChallenge, origin: ORIGIN })
  expect(checked.credential.response.signature.length).toBeGreaterThan(20)
  expect(checked.credential.response.userHandle).toBe(userHandle)
  const after = await cdp.send('WebAuthn.getCredentials', { authenticatorId: id })
  expect(after.credentials[0]!.signCount).toBeGreaterThan(0)
})

test('a closed OS sheet is no error: "Didn\'t finish", the button stays; 390 px, dark', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  const { cdp, id } = await virtualAuthenticator(page)
  // the person says no at the sheet
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId: id, isUserVerified: false })
  // a passkey that can travel (a phone by QR code): this browser may be asked
  await meWithStepUp(page, () => stepUp({ methods: { totp: true, google: false, passkey: true, passkeyRoaming: true }, recoveryLeft: 10 }))
  let verifies = 0
  await page.route(/\/api\/me\/mfa\/passkeys\/check\/start$/, (r) => r.fulfill({ json: { options: { challenge: b64u(crypto.randomBytes(32)), rpId: 'localhost', timeout: 2000, userVerification: 'required', allowCredentials: [{ id: b64u(crypto.randomBytes(16)), type: 'public-key' }] } } }))
  await page.route(/\/api\/me\/mfa\/passkeys\/check$/, (r) => { verifies++; return r.fulfill({ json: { ok: true } }) })
  await signIn(page)
  await page.setViewportSize({ width: 390, height: 800 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/admin')
  await expect(page.getByTestId('step-up-confirm')).toHaveAttribute('data-method', 'passkey')
  await page.getByTestId('step-up-passkey').click()
  await expect(page.getByTestId('step-up-passkey-error')).toHaveText(t['stepUp.passkey.cancelled'], { timeout: 15_000 })
  expect(verifies).toBe(0)
  await expect(page.getByTestId('step-up-passkey')).toBeEnabled()
  // the other ways stay right under it
  await expect(page.getByTestId('step-up-use-totp')).toBeVisible()
  const box = await page.getByTestId('step-up-passkey').boundingBox()
  expect(box!.x + box!.width).toBeLessThanOrEqual(390)
})

// docs/AGENTS/plan/20261215-1303-desktop-passkey-stepup.md: the owner's case. The person's only passkey is a Touch ID one
// the desktop app made (device-bound, transports internal, not synced); in this browser, which never made or used it, the
// screen opens on the next way, and choosing the passkey says it isn't here, without the system sheet ("패스키 없음").
test('a passkey bound to another browser or app: opens on the next way; no system sheet unless "Use a passkey anyway"', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  const { cdp, id } = await virtualAuthenticator(page)
  await meWithStepUp(page, () => stepUp({ methods: { totp: true, google: false, passkey: true }, recoveryLeft: 10 }))
  let starts = 0
  let verifies = 0
  await page.route(/\/api\/me\/mfa\/passkeys\/check\/start$/, (r) => { starts++; return r.fulfill({ json: { options: { challenge: b64u(crypto.randomBytes(32)), rpId: 'localhost', timeout: 2000, userVerification: 'required', allowCredentials: [{ id: b64u(crypto.randomBytes(32)), type: 'public-key', transports: ['internal'] }] } } }) })
  await page.route(/\/api\/me\/mfa\/passkeys\/check$/, (r) => { verifies++; return r.fulfill({ json: { ok: true } }) })
  await signIn(page)
  await page.goto('/admin')
  await expect(page.getByTestId('step-up-confirm')).toHaveAttribute('data-method', 'totp')
  await expect(page.getByTestId('step-up-use-passkey')).toBeVisible()
  await page.getByTestId('step-up-use-passkey').click()
  await expect(page.getByTestId('step-up-method-passkey')).toHaveAttribute('data-here', 'false')
  await expect(page.getByTestId('step-up-passkey-not-here')).toHaveText(t['stepUp.passkey.notOnDevice'])
  // no primary "Use a passkey" that would open a sheet with nothing in it; the other ways right under it
  await expect(page.getByTestId('step-up-passkey')).toHaveCount(0)
  await expect(page.getByTestId('step-up-use-totp')).toBeVisible()
  expect(starts).toBe(0)
  // "anyway": the sheet is asked (nothing here answers; it times out as a closed sheet would), no error on top of the line
  await page.getByTestId('step-up-passkey-anyway').click()
  await expect.poll(() => starts).toBe(1)
  await expect(page.getByTestId('step-up-passkey-anyway')).toBeEnabled({ timeout: 15_000 })
  await expect(page.getByTestId('step-up-passkey-error')).toHaveCount(0)
  await expect(page.getByTestId('step-up-passkey-not-here')).toBeVisible()
  expect(verifies).toBe(0)
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId: id })
  expect(credentials).toHaveLength(0)
})

test('a passkey made here and removed since: at the press the server lists another one only, so no system sheet', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await virtualAuthenticator(page)
  await meWithStepUp(page, () => stepUp({ methods: { totp: true, google: false, passkey: true }, recoveryLeft: 10 }))
  let gets = 0
  await page.exposeFunction('__countGet', () => { gets++ })
  await page.addInitScript(() => {
    const real = navigator.credentials.get.bind(navigator.credentials)
    navigator.credentials.get = (o?: CredentialRequestOptions) => { (window as unknown as { __countGet: () => void }).__countGet(); return real(o) }
  })
  await page.route(/\/api\/me\/mfa\/passkeys\/check\/start$/, (r) => r.fulfill({ json: { options: { challenge: b64u(crypto.randomBytes(32)), rpId: 'localhost', timeout: 2000, userVerification: 'required', allowCredentials: [{ id: 'still-mine', type: 'public-key', transports: ['internal'] }] } } }))
  await signIn(page)
  const me = await page.evaluate(async () => (await (await fetch('/api/me')).json()).user.id as string)
  await page.evaluate((u) => localStorage.setItem(`mycel.passkeys.here.${u}`, JSON.stringify(['removed-one'])), me)
  await page.goto('/admin')
  await expect(page.getByTestId('step-up-confirm')).toHaveAttribute('data-method', 'passkey')
  await page.getByTestId('step-up-passkey').click()
  await expect(page.getByTestId('step-up-passkey-not-here')).toBeVisible()
  expect(gets).toBe(0)
})

// review of #1516: the passkey is the person's only way (besides recovery codes) and none is known here: the screen
// stays on the passkey with "Use a passkey anyway" as its main button, the recovery code only under it
test('a passkey that is the only way, not known here: opens on it with "Use a passkey anyway" first, never on a recovery code', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await virtualAuthenticator(page)
  await meWithStepUp(page, () => stepUp({ methods: { totp: false, google: false, passkey: true }, recoveryLeft: 10 }))
  let starts = 0
  await page.route(/\/api\/me\/mfa\/passkeys\/check\/start$/, (r) => { starts++; return r.fulfill({ status: 500, json: {} }) })
  await signIn(page)
  await page.goto('/admin')
  await expect(page.getByTestId('step-up-confirm')).toHaveAttribute('data-method', 'passkey')
  await expect(page.getByTestId('step-up-method-passkey')).toHaveAttribute('data-here', 'false')
  await expect(page.getByTestId('step-up-passkey-anyway')).toHaveClass(/bg-accent/)
  await expect(page.getByTestId('step-up-use-recovery')).toBeVisible()
  await expect(page.getByTestId('step-up-recovery')).toHaveCount(0)
  expect(starts).toBe(0)
})

test('Settings › Security: adding a passkey on a device that has one says only that, calmly, until the next press; a failure is an error', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await virtualAuthenticator(page)
  await meWithStepUp(page, () => stepUp({ verified: true, methods: { totp: false, google: false, passkey: true }, recoveryLeft: 10 }))
  await page.route(/\/api\/me\/mfa\/passkeys$/, (r) => r.fulfill({ json: { items: [] } }))
  await page.route(/\/api\/me\/mfa\/passkeys\/register\/start$/, (r) => r.fulfill({ json: { options: registrationOptions(b64u(crypto.randomBytes(32)), b64u(crypto.randomBytes(32))) } }))
  await page.addInitScript(() => {
    const names = ['InvalidStateError', 'UnknownError']
    navigator.credentials.create = async () => { throw new DOMException('x', names.shift()) }
  })
  await signIn(page)
  await page.goto('/settings/security')
  const line = page.getByTestId('two-step-passkey-error')
  // the live region is there, empty, before the note comes: a screen reader says what is put in it
  const region = page.getByTestId('two-step-passkeys').getByRole('status')
  await expect(region).toHaveText('')
  await expect(region).toBeAttached()
  await page.getByTestId('two-step-passkey-add').click()
  await expect(line).toHaveText(t['settings.twoStep.passkeyExists'])
  await expect(region).toHaveText(t['settings.twoStep.passkeyExists'])
  await page.getByTestId('two-step-add').click()
  await expect(line).toHaveCount(0)
  await page.getByTestId('flow-cancel').click()
  await page.getByTestId('two-step-passkey-add').click()
  await expect(line).toHaveText(t['stepUp.passkey.failed'])
  await expect(line).toHaveAttribute('role', 'alert')
})
