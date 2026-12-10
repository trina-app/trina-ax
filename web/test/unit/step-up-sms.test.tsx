// Text-message codes in the web app (components/stepup/Sms.tsx, lib/stepUp.ts; docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md
// "Web unit"): where text messages sit among the ways (after the authenticator and Google, never where a paused one
// opens), the consent line word for word, the number as last 4 digits, the "Didn't get it?" delay and the phone check.
import { describe, expect, test } from 'bun:test'
import { firstStepUpView, hasStepUpMethod, stepUpMethods, type StepUpState } from '../../src/lib/stepUp'
import { DIDNT_GET_IT_SEC, masked, phoneLooksRight, SMS_PRIVACY_URL } from '../../src/components/stepup/Sms'
import { DICTS } from '../../src/i18n'

const state = (o: Partial<StepUpState> = {}): StepUpState => ({
  verified: false, methods: { totp: false, google: false }, googleLinked: false, recoveryLeft: 0, ...o,
})
const sms = (paused = false) => ({ last4: '5678', paused })

describe('text messages among the ways', () => {
  test('a number is a method, paused or not; offered after Google and the authenticator, recovery codes with it', () => {
    expect(hasStepUpMethod(state({ sms: sms(true) }))).toBe(true)
    expect(stepUpMethods(state({ sms: sms(), recoveryLeft: 0 }))).toEqual(['sms', 'recovery'])
    expect(stepUpMethods(state({ googleLinked: true, methods: { totp: true, google: true }, sms: sms(), recoveryLeft: 3 }))).toEqual(['google', 'totp', 'sms', 'recovery'])
  })
  test('the screen opens on text messages when used last, never on a paused one', () => {
    const s = state({ methods: { totp: true, google: false }, sms: sms(), recoveryLeft: 10 })
    expect(firstStepUpView(s, 'sms')).toBe('sms')
    expect(firstStepUpView(s, null)).toBe('totp')
    expect(firstStepUpView(state({ methods: { totp: true, google: false }, sms: sms(true), recoveryLeft: 10 }), 'sms')).toBe('totp')
    // only a paused number: recovery codes
    expect(firstStepUpView(state({ sms: sms(true), recoveryLeft: 10 }), 'sms')).toBe('recovery')
    expect(firstStepUpView(state({ sms: sms(), recoveryLeft: 10 }), null)).toBe('sms')
    // a number that no longer opens on this server: like a paused one
    expect(firstStepUpView(state({ sms: { last4: '5678', paused: false, broken: true }, recoveryLeft: 10 }), 'sms')).toBe('recovery')
  })
})

describe('the words', () => {
  test('the consent line is the plan\'s text, word for word (en, ko), with the privacy policy link', () => {
    // the plan's privacy-reviewed text (docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md), same meaning in the app's
    // plain tone (review of #1160): purpose, keeping and choice on the tick; the processors one tap away
    expect(DICTS.en!['sms.consent']).toBe("Your mobile number is used only to text you two-step verification codes, and is kept encrypted on your team's server until you remove this method. You don't have to add one: an authenticator app or Google 2-Step Verification works the same.")
    expect(DICTS.en!['sms.consentProcessors']).toBe('For each text, the number and code are sent to Amazon Web Services (Seoul) and, only if that fails, Plivo (USA).')
    expect(DICTS.ko!['sms.consent']).toBe('휴대전화번호는 2단계 인증번호 문자를 보낼 때만 쓰고, 이 방법을 지울 때까지 팀 서버에 암호화해서 보관해요. 번호를 등록하지 않아도 인증 앱이나 Google 2단계 인증으로 똑같이 쓸 수 있어요.')
    expect(DICTS.ko!['sms.consentProcessors']).toBe('문자를 보낼 때마다 번호와 인증번호를 Amazon Web Services(서울)로, 보내기에 실패했을 때만 Plivo(미국)로 보내요.')
    for (const d of Object.values(DICTS)) expect(d!['sms.consentProcessors']).toContain('Plivo')
    expect(DICTS.en!['sms.privacy']).toBe('Privacy policy')
    expect(DICTS.ko!['sms.privacy']).toBe('개인정보 처리방침')
    expect(SMS_PRIVACY_URL).toMatch(/^https:\/\/[^/]+\/legal\/privacy$/)
    expect(DICTS.en!['settings.twoStep.smsWarning']).toBe('Text messages can be intercepted. An authenticator app or Google 2-Step Verification is safer.')
  })
  test('every language has the SMS words, and none says MFA, 2FA or OTP', () => {
    const keys = Object.keys(DICTS.en!).filter((k) => k.startsWith('sms.') || k.startsWith('settings.twoStep.sms'))
    expect(keys.length).toBeGreaterThan(20)
    for (const d of Object.values(DICTS)) {
      if (!d) continue
      for (const k of keys) {
        expect(d[k as keyof typeof d]).toBeTruthy()
        expect(String(d[k as keyof typeof d])).not.toMatch(/\b(MFA|2FA|OTP)\b/)
      }
    }
  })
  test('only the last 4 digits are shown; "Didn\'t get it?" after 30 s; Korean mobile numbers only', () => {
    expect(masked('5678')).toBe('•••• 5678')
    expect(DIDNT_GET_IT_SEC).toBe(30)
    for (const ok of ['010 1234 5678', '010-1234-5678', '01012345678', '10 1234 5678']) expect(phoneLooksRight(ok)).toBe(true)
    for (const bad of ['02 123 4567', '011 123 4567', '+1 415 555 0100', '010 1234 567']) expect(phoneLooksRight(bad)).toBe(false)
  })
})
