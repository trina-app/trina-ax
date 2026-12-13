import { expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fixtureResult } from './fixture-run'
const exec = promisify(execFile)

test('native frame guard covers document start and lets all worker kinds start without a second debugger', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rtc-native-'))
  try {
    const output = join(dir, 'main.cjs')
    await exec('bun', ['build', join(import.meta.dirname, 'fixtures/rtc-main.ts'), '--target=node', '--format=cjs', '--external=electron', `--outfile=${output}`])
    const electron = createRequire(import.meta.url)('electron') as string
    const result = await fixtureResult(electron, [output], { ...process.env, RTC_TEST_PROFILE: join(dir, 'profile') }, 'RTC_RESULT', 30_000)
    for (const key of ['oopif','oopif-nested','late','late-nested','blank','srcdoc','blob','data','javascript','dedicated','shared','service']) {
      expect(result.reports[key].rtc, key).toBe('undefined')
    }
    for (const key of ['oopif','oopif-nested','late','late-nested','srcdoc','blob','data','javascript']) {
      expect(result.reports[key].media, key).toBe('undefined')
      expect(result.reports[key].data, key).toBe('undefined')
    }
    expect(result.reports.top.rtc).toBe('function')
    expect(result.reports.popup.denied).toBe(true)
    expect(result.attached).toContain('iframe')
    expect(result.attached).toContain('worker')
    expect(result.attached).not.toContain('service_worker')
    expect(result.attached).not.toContain('shared_worker')
    expect(result.pageCommands.every((type: string) => type === 'page' || type === 'iframe')).toBe(true)
    const top = result.frames[0].processId
    expect(result.frames.some((frame: any) => frame.url.includes('/child?') && frame.processId !== top)).toBe(true)
    console.log('native RTC coverage:', JSON.stringify(result))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('an artifact frame opens no connection to a host name it chose (why confidential chats run scripts only here)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'names-native-'))
  try {
    const output = join(dir, 'main.cjs')
    await exec('bun', ['build', join(import.meta.dirname, 'fixtures/names-main.ts'), '--target=node', '--format=cjs', '--external=electron', `--outfile=${output}`])
    const electron = createRequire(import.meta.url)('electron') as string
    const result = await fixtureResult<Record<string, string[]>>(electron, [output], { ...process.env, NAMES_TEST_PROFILE: join(dir, 'profile') }, 'NAMES_RESULT', 60_000)
    // the proxy does see this shell's connections …
    expect(result.control).toEqual(['CONNECT control-c2vjcmv0.attacker.test:443'])
    // … and none of these (from a scripted frame, WebKit connects for the first three; full Chromium, as in Chrome and
    // Edge, for the self-navigations, the link click and the refresh)
    for (const [label, names] of Object.entries(result)) if (label !== 'control') expect(names, label).toEqual([])
    expect(Object.keys(result).length).toBe(8)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the step-up\'s phone check: the hosting service\'s page loads as the team page\'s frame, reCAPTCHA inside it, nothing else of theirs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-check-native-'))
  try {
    const output = join(dir, 'main.cjs')
    await exec('bun', ['build', join(import.meta.dirname, 'fixtures/phone-check-main.ts'), '--target=node', '--format=cjs', '--external=electron', `--outfile=${output}`])
    const electron = createRequire(import.meta.url)('electron') as string
    const result = await fixtureResult<{ reports: Record<string, string>; frames: string[] }>(electron, [output], { ...process.env, PHONE_CHECK_TEST_PROFILE: join(dir, 'profile') }, 'PHONE_CHECK_RESULT', 45_000)
    // the page at its own origin, framed by the team page; reCAPTCHA framed by the page
    expect(result.reports).toEqual({ team: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/), 'phone-check': 'https://account.trina.app', 'recaptcha-nested': 'https://www.google.com' })
    // another site, another page of the console, and reCAPTCHA straight in the team page never loaded
    for (const key of ['other-evil.example', 'account-other', 'recaptcha-direct']) expect(result.reports[key], key).toBeUndefined()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('passkeys: the team page makes and uses a platform passkey for its own host under the team rules; an artifact frame cannot use it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'passkeys-native-'))
  try {
    const output = join(dir, 'main.cjs')
    await exec('bun', ['build', join(import.meta.dirname, 'fixtures/passkeys-main.ts'), '--target=node', '--format=cjs', '--external=electron', `--outfile=${output}`])
    const electron = createRequire(import.meta.url)('electron') as string
    const result = await fixtureResult<any>(electron, [output], { ...process.env, PASSKEYS_TEST_PROFILE: join(dir, 'profile') }, 'PASSKEYS_RESULT', 45_000)
    console.log('passkeys:', JSON.stringify(result))
    // the unsigned app on a Mac: Touch ID is set up but has no keychain group, so no platform authenticator and the
    // card opens on the next way (Linux never has one; Windows: Electron 44 reports none, common/passkeys.ts)
    expect(result.uvpaaBefore).toBe(false)
    expect(result.uvpaa).toBe(true)
    expect(result.team).toEqual({ create: 'public-key:platform', origin: 'https://acme.trina.test', get: 'same', uv: true })
    expect(result.kept).toEqual(['acme.trina.test'])
    expect(['NotAllowedError', 'SecurityError']).toContain(result.artifact)
    expect(result.elsewhere).toBe(false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
