// Text messages in the web app (components/stepup/Sms.tsx, lib/stepUp.ts; docs/AGENTS/plan/20261205-1319-admin-step-up-sms.md
// "Web unit", docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 6): where text messages sit among the ways
// (after the authenticator and Google, never where a paused one opens), the consent line word for word, the number as
// last 4 digits, the country the picker starts on and how a typed number becomes E.164.
import { describe, expect, test } from 'bun:test'
import { firstStepUpView, hasStepUpMethod, stepUpMethods, type StepUpState } from '../../src/lib/stepUp'
import { defaultCountry, masked, SMS_PRIVACY_URL } from '../../src/components/stepup/Sms'
import { callingCodeOf, onlyCountryOf, phoneE164, PHONE_COUNTRY_CODES } from '@mycel/shared/phone-countries'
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
    // Google sends and checks the code now (Firebase); no code passes through anyone else
    expect(DICTS.en!['sms.consentProcessors']).toBe("For each check, the number goes to our hosting service and to Google (Firebase Authentication), which sends the text and checks the code. Google's copy is deleted within a day.")
    expect(DICTS.ko!['sms.consent']).toBe('휴대전화번호는 2단계 인증번호 문자를 보낼 때만 쓰고, 이 방법을 지울 때까지 팀 서버에 암호화해서 보관해요. 번호를 등록하지 않아도 인증 앱이나 Google 2단계 인증으로 똑같이 쓸 수 있어요.')
    expect(DICTS.ko!['sms.consentProcessors']).toBe('확인할 때마다 번호가 호스팅 서비스와 Google(Firebase Authentication)로 가요. Google이 문자를 보내고 인증번호를 확인하며, Google에 남은 번호는 하루 안에 지워요.')
    for (const d of Object.values(DICTS)) {
      expect(d!['sms.consentProcessors']).toContain('Firebase')
      expect(d!['sms.consentProcessors']).not.toContain('Plivo')
    }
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
  test('only the last 4 digits are shown', () => {
    expect(masked('5678')).toBe('•••• 5678')
  })
})

describe('the country and the number', () => {
  test('the picker starts on the browser\'s region, else the language\'s usual one, only where texts go', () => {
    expect(defaultCountry(['KR', 'US', 'JP'], 'ko', ['ko-KR'])).toBe('KR')
    expect(defaultCountry(['KR', 'US', 'JP'], 'en', ['en-GB', 'ja-JP'])).toBe('JP')
    expect(defaultCountry(['KR', 'US'], 'en', ['en'])).toBe('US')
    // the region is not on the list (China until a real test delivers), and neither is the language's: none picked
    expect(defaultCountry(['KR', 'US'], 'zh', ['zh-CN'])).toBe('')
    expect(defaultCountry([], 'ko', ['ko-KR'])).toBe('')
  })
  test('a typed number becomes E.164 for the picked country; the trunk 0 goes, but not in Italy', () => {
    for (const raw of ['010 1234 5678', '010-1234-5678', '01012345678', '10 1234 5678', '+82 10 1234 5678', '+82 010 1234 5678', '0082 10 1234 5678'])
      expect(phoneE164(raw, 'KR')).toBe('+821012345678')
    expect(phoneE164('(415) 555-0100', 'US')).toBe('+14155550100')
    expect(phoneE164('+1 416 555 0100', 'CA')).toBe('+14165550100')
    expect(phoneE164('090 1234 5678', 'JP')).toBe('+819012345678')
    expect(phoneE164('0812 3456 7890', 'ID')).toBe('+6281234567890')
    expect(phoneE164('07700 900123', 'GB')).toBe('+447700900123')
    expect(phoneE164('06 1234 5678', 'IT')).toBe('+390612345678')
    // another country's code, letters, too short, an unknown country
    for (const [raw, c] of [['+1 415 555 0100', 'KR'], ['010 abcd 5678', 'KR'], ['123', 'KR'], ['010 1234 5678', 'ZZ']] as const) expect(phoneE164(raw, c)).toBeNull()
  })
  test('calling codes: one country per code where only one has it; shared codes need the pick', () => {
    expect(callingCodeOf('KR')).toBe('82')
    expect(callingCodeOf('CN')).toBe('86')
    expect(Object.keys(PHONE_COUNTRY_CODES).length).toBeGreaterThan(240)
    expect(onlyCountryOf('+821012345678')).toBe('KR')
    expect(onlyCountryOf('+819012345678')).toBe('JP')
    expect(onlyCountryOf('+14155550100')).toBeNull()
    expect(onlyCountryOf('+447700900123')).toBeNull()
  })
})
