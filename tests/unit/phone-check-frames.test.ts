// The frames the team app lets in for the admin step-up's text message (shared/src/phone-check-frames.ts, the desktop
// app's subframe guard; the CSP side is tests/unit/d-web.test.ts, the phone app's tests/unit/mobile-security.test.ts,
// the packaged-guard run desktop/e2e/rtc-native.spec.ts): the hosting service's page only as the team page's own frame,
// reCAPTCHA only inside that page, nothing else of those sites.
import { expect, test } from 'bun:test'
import { phoneCheckSubframe } from '../../shared/src/phone-check-frames'
import { PHONE_CHECK_ORIGIN } from '../../shared/src/service-hosts'

const team = ['https://acme.trina.app', 'http://127.0.0.1:19140']
const PAGE = 'https://account.trina.app/phone-check?for=acme.trina.app'

test('the page at the hosting service\'s origin, framed by a team page', () => {
  expect(PHONE_CHECK_ORIGIN).toBe('https://account.trina.app')
  expect(phoneCheckSubframe(PAGE, 'https://acme.trina.app/admin', team)).toBe(true)
  // a team page on this machine (development, an office address): http parent
  expect(phoneCheckSubframe(PAGE, 'http://127.0.0.1:19140/admin', team)).toBe(true)
  // another team, another page of the console, http, credentials, no parent to tell by
  expect(phoneCheckSubframe(PAGE, 'https://other.trina.app/', team)).toBe(false)
  for (const url of ['https://account.trina.app/', 'https://account.trina.app/phone-check/x', 'http://account.trina.app/phone-check', 'https://u:p@account.trina.app/phone-check'])
    expect(phoneCheckSubframe(url, 'https://acme.trina.app/', team)).toBe(false)
  expect(phoneCheckSubframe(PAGE, null, team)).toBe(false)
})

test('reCAPTCHA only inside the page (or inside reCAPTCHA), never straight in a team page', () => {
  for (const url of ['https://www.google.com/recaptcha/api2/anchor?k=x', 'https://recaptcha.google.com/recaptcha/api2/bframe', 'https://www.gstatic.com/recaptcha/releases/x'])
    expect(phoneCheckSubframe(url, PAGE, team)).toBe(true)
  expect(phoneCheckSubframe('https://www.google.com/recaptcha/api2/bframe', 'https://www.google.com/recaptcha/api2/anchor', team)).toBe(true)
  expect(phoneCheckSubframe('https://www.google.com/recaptcha/api2/anchor', 'https://acme.trina.app/', team)).toBe(false)
  expect(phoneCheckSubframe('https://www.google.com/search?q=x', PAGE, team)).toBe(false)
  expect(phoneCheckSubframe('https://evil.example/recaptcha/', PAGE, team)).toBe(false)
})

test('the desktop guard asks it with the frame\'s parent', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, '../../desktop/src/main/security.ts'), 'utf8') as string
  const guard = src.slice(src.indexOf("wc.on('will-frame-navigate'"), src.indexOf('wc.setWindowOpenHandler'))
  expect(guard).toContain('if (e.isMainFrame) return')
  expect(guard).toContain('phoneCheckSubframe(url, parentUrl, allowedOrigins())')
  expect(guard).toContain('e.frame?.parent?.url')
})
