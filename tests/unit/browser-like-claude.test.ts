// The AI works on the web like Claude (docs/decisions/20261130-browser-like-claude.md): one rule in every place that
// offers browser tools, no refusal of our own, the browser the person named is the one used; and the hygiene around a
// secret the person gave: which typed values count (held-out phrasings in the app's languages, other sites), and how
// the turn's redactor hides them (short codes too, never inside a longer word or number).
import { describe, expect, test } from 'bun:test'
import { CHROME_BROWSER_RULES } from '../../server/src/chat/prompt'
import { LIKE_CLAUDE_WEB_RULE, LOCAL_APP_WEB_RULE, NAMED_BROWSER_RULE } from '../../server/src/chat/web-action-rule'
import { BROWSER_GUIDE } from '../../server/src/connectors/remote-mcp/browser'
import { givenSecrets, redactorWithTyped, secretsGiven, typedValues } from '../../server/src/chat/typed-secrets'
import { redactorOf } from '../../server/src/integrations/connections/redact'
import { BROWSER_TOOLS, browserToolJsonSchema } from '../../shared/src/browser-tools'
import type { BrowserToolName } from '../../shared/src/api/browser'

/** refusals of our own that the rule removed (any wording of them) */
const REFUSALS = [/never type passwords/i, /never sign in/i, /ask the user to (type|complete|do)/i, /password fields? (is|are) refused/i, /stop at the screen/i, /hand over/i]

describe('one rule, everywhere the AI drives a browser', () => {
  test('the Chrome rules, the MCP guide and apps on the computer carry the rule and no refusal', () => {
    for (const [where, text] of [['chrome', CHROME_BROWSER_RULES], ['mcp', BROWSER_GUIDE], ['local app', LOCAL_APP_WEB_RULE]] as const) {
      expect({ where, rule: text.includes(LIKE_CLAUDE_WEB_RULE), named: text.includes(NAMED_BROWSER_RULE) }).toEqual({ where, rule: true, named: true })
      for (const re of REFUSALS) expect({ where, re: String(re), hit: re.test(text) }).toEqual({ where, re: String(re), hit: false })
    }
    for (const [name, t] of Object.entries(BROWSER_TOOLS)) {
      const text = `${t.description} ${JSON.stringify(browserToolJsonSchema(name as BrowserToolName))}`
      for (const re of REFUSALS) expect({ name, re: String(re), hit: re.test(text) }).toEqual({ name, re: String(re), hit: false })
    }
  })
  test('the rule is general: no site, service or profile is named in it', () => {
    for (const text of [LIKE_CLAUDE_WEB_RULE, NAMED_BROWSER_RULE]) expect(text).not.toMatch(/hometax|naver|google|kakao|\.com|\.kr|\btax\b|gov/i)
    expect(LIKE_CLAUDE_WEB_RULE).toContain('signing in included')
    expect(LIKE_CLAUDE_WEB_RULE).toContain('No kind of site is an exception')
    expect(NAMED_BROWSER_RULE).toContain('never switch to another connected browser or profile on your own')
    expect(NAMED_BROWSER_RULE).toContain('say so and ask')
  })
})

describe('typed values the person gave as secrets', () => {
  test('which arguments type into a page', () => {
    expect(typedValues('computer', { action: 'type', text: 'abc' })).toEqual(['abc'])
    expect(typedValues('computer', { action: 'key', text: 'Enter' })).toEqual([])
    expect(typedValues('form_input', { ref: 'ref_1', value: 'x1' })).toEqual(['x1'])
    expect(typedValues('form_input', { ref: 'ref_1', value: true })).toEqual([])
    expect(typedValues('browser_batch', { actions: [{ name: 'computer', input: { action: 'type', text: 'a' } }, { name: 'form_input', input: { ref: 'r', value: 'b' } }, { name: 'navigate', input: { url: 'u' } }] })).toEqual(['a', 'b'])
  })

  // held-out phrasings: none of these is how the code was written against
  const cases: [string, string, boolean][] = [
    ['비번 Kx8-mint-22 로 로그인해줘', 'Kx8-mint-22', true],
    ['로그인 암호는 sunflower77 이야', 'sunflower77', true],
    ['인증번호 551203 넣어줘', '551203', true],
    ['パスワードは Riku_0912 です', 'Riku_0912', true],
    ['mi contraseña es Plaza#2025', 'Plaza#2025', true],
    ['kata sandi saya Merpati88', 'Merpati88', true],
    ['the PIN is 8841', '8841', true],
    ['密码 Lan5shan!', 'Lan5shan!', true],
    ['use this token: 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffee', '9f8e7d6c5b4a39281706f5e4d3c2b1a0ffee', true],
    // not secrets: a search, a name, an address the person typed
    ['search the site for winter coats', 'winter coats', false],
    ['fill in the name Hana Lee and the city Busan', 'Hana Lee', false],
    ['order code is shown on the receipt; search for blue lamp', 'blue lamp', false],
    ['my email is mina@example.org', 'mina@example.org', false],
  ]
  for (const [message, typed, secret] of cases) {
    test(`${secret ? 'secret' : 'not a secret'}: ${message}`, () => {
      expect(secretsGiven([typed], [message])).toEqual(secret ? [typed] : [])
    })
  }
  test('"the one I gave you": an earlier message of the person counts', () => {
    expect(secretsGiven(['Kx8-mint-22'], ['use the password I gave you', 'my password: Kx8-mint-22'])).toEqual(['Kx8-mint-22'])
  })
  test('a provider key shape is hidden even when the message names no secret', () => {
    const k = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'
    expect(secretsGiven([k], [`put ${k} in there`])).toEqual([k])
    expect(secretsGiven([k], [])).toEqual([k])
  })
  test('a value inside a longer word of the message does not count', () => {
    expect(secretsGiven(['8841'], ['the PIN is 88410'])).toEqual([])
  })
})

describe('secrets the person gave in their messages (hidden in later answers of the chat too)', () => {
  const given: [string, string[]][] = [
    ['로그인 비밀번호: Hana!2024 쓰면 돼', ['Hana!2024']],
    ['my PIN 8841', ['8841']],
    ['otp: 123456', ['123456']],
    ['the verification code is 66-1209', ['66-1209']],
    ['kode OTP 909112 ya', ['909112']],
    ['密码 Lan5shan!', ['Lan5shan!']],
    // never: a path, an error code, token counts, a date, a plain word, an address, an e-mail
    ['the code is in src/app.ts', []],
    ['error code E1234 again', []],
    ['Input tokens: 12,345', []],
    ['the key date is 2026-11-30', []],
    ['the password is in the shared vault', []],
    ['the password page is accounts.example.org', []],
    ['send the password reset to mina@example.org', []],
  ]
  for (const [m, want] of given) test(m, () => expect(givenSecrets([m])).toEqual(want))
  // the merge queue's catch: "2fa" inside a UUID ("…-42fa-a6e1-…") once took the rest of it for a code
  // The finder takes "eyJ…" even without dots ("a JWT, or the start of one", shared/src/secrets.ts): a half pasted token
  // must be hidden. So the generator below must never produce a start the finder reads as a key.
  test('a bare eyJ… start is a find, with or without dots', () => {
    expect(givenSecrets(['eyJhbGciOiJIUzI1NiJ9abc'])).not.toEqual([])
  })
  // every prefix the finder (secrets.ts, page-keys.ts) treats as a key, at the start or after a "-" or "_" in the run
  // ("nzujX-eyJ…" is a find too); the sample never holds one
  const KEY_PREFIX = /(?<![A-Za-z0-9])(?:sk-|sk_|rk_|pk_|gh[pousr]_|github_pat_|glpat-|xox[abposr]-|AKIA|ASIA|AIza|aipm_|npm_|hf_|eyJ|Bearer|Basic|-----BEGIN)/i
  // a secret word set off by "_" or "-" inside a generated run ("Otp_y3j…") makes the finder take the rest as its value,
  // which is right for "otp-482913" typed by a person: so the generator never draws one (the finder's STRONG_WORD list)
  const SECRET_WORD_IN = /(?<![A-Za-z0-9])(?:passwords?|passwd|passcodes?|pwd|pins?|otp|2fa|mfa)(?![A-Za-z0-9])/i
  const clean = (v: string) => !KEY_PREFIX.test(v) && !SECRET_WORD_IN.test(v)
  // a seeded generator (mulberry32): a failure prints the seed, SECRET_SAMPLE_SEED=<seed> replays it
  const mulberry = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  test('ids, hashes and generated runs without a secret word are never taken (random sample)', () => {
    const given = Number(process.env.SECRET_SAMPLE_SEED)
    const seed = Number.isFinite(given) && process.env.SECRET_SAMPLE_SEED ? given : Math.floor(Math.random() * 2 ** 32)
    const rnd = mulberry(seed)
    const bytes = (n: number) => Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256))
    const hex = (n: number) => Array.from(bytes(n), (b) => b.toString(16).padStart(2, '0')).join('')
    const uuid = () => {
      const h = hex(16)
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
    }
    const b64 = () => {
      for (;;) {
        const v = Buffer.from(bytes(18)).toString('base64url')
        if (clean(v)) return v
      }
    }
    for (let i = 0; i < 2000; i++) {
      const m = `forget ${uuid()} and ${hex(20)} then ${b64()}`
      const got = givenSecrets([m])
      // the seed is in the message itself: the diff of a failed toEqual can leave it out
      if (got.length) throw new Error(`SECRET_SAMPLE_SEED=${seed} (draw ${i}): ${JSON.stringify({ m, got })}`)
    }
    expect(givenSecrets(['id 2f494bb9-b2d7-42fa-a6e1-1f5fe4b7f0ed'])).toEqual([])
    // the merge queue's second catch: a base64url run with "_Pin-" inside it
    expect(givenSecrets(['then DYC9H_Pin-P2MfuKY7KXD4ww'])).toEqual([])
    expect(givenSecrets(['x a_otp_b and k-2fa_z'])).toEqual([])
  })
})

describe('the turn redactor with typed secrets', () => {
  test('a long value in every form, a short code as written, never inside a longer number', () => {
    const r = redactorWithTyped(redactorOf([]), ['Kx8-mint-22', '551203'])
    expect(r.hide('signed in with Kx8-mint-22 and code 551203')).toBe('signed in with [hidden key] and code [hidden key]')
    expect(r.hide('order 5512030 and 1551203')).toBe('order 5512030 and 1551203')
  })
  test('the stored keys stay hidden too', () => {
    const r = redactorWithTyped(redactorOf(['stored-value-QA123456']), ['482913'])
    expect(r.hide('stored-value-QA123456 482913')).toBe('[hidden key] [hidden key]')
  })
})
