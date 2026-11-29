// Keys on a web page (shared/src/page-keys.ts, docs/decisions/20261124-browser-key-guard.md): what the desktop app's
// browser reads from a service's key page is hidden before it reaches the AI, and the page counts as a key screen;
// ordinary pages (English and Korean text, ids, hashes, versions, token counts, documentation placeholders) stay as
// they are. Also the server's guard around one browser call (server/src/chat/browser-keys.ts) with a fake window.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { findPageKeys, keyish, revealsKey, scanPageText } from '@mycel/shared/page-keys'
import type { BrowserResult } from '@mycel/shared/api'
import { guardedBrowserCall, keyScreenNote, maskBrowserResult, pageCheckOf, scanBrowserText, type BrowserCall } from '../../server/src/chat/browser-keys'
import { redactorOf, WITHHOLDING } from '../../server/src/integrations/connections/redact'
import { HIDDEN } from '../../server/src/integrations/connections/hide'
import { CONNECT_RULE } from '../../server/src/chat/prompt'
import { CANARIES, keyPageOutline, middleOf } from '../lib/page-key-canaries'


describe('key shapes on a page', () => {
  test('every canary is hidden in a read_page outline, the page is a key screen, nothing of a value is left', () => {
    const s = scanPageText(keyPageOutline(), HIDDEN)
    expect(s.keyScreen).toBe(true)
    for (const [name, c] of Object.entries(CANARIES)) {
      expect({ name, full: s.text.includes(c.value), middle: s.text.includes(middleOf(c.value)) }).toEqual({ name, full: false, middle: false })
    }
    expect(s.hidden).toBeGreaterThanOrEqual(Object.keys(CANARIES).length)
    // the page's own words stay
    expect(s.text).toContain('- heading "API keys" level=1 [ref_1]')
    expect(s.text).toContain('Client Secret')
  })

  test('each shape on its own, in plain page text (get_page_text), as "label: value", and in a JSON body', () => {
    for (const [name, c] of Object.entries(CANARIES)) {
      for (const text of [
        `${c.label ?? 'Your key'}\n${c.value}\nCreated Nov 24, 2026`,
        `${c.label ?? 'API key'}: ${c.value}`,
        JSON.stringify({ id: 'key_01', name: 'trina', secret: c.value }),
      ]) {
        const s = scanPageText(text, HIDDEN)
        expect({ name, text: text.slice(0, 40), keyScreen: s.keyScreen, leaked: s.text.includes(c.value) || s.text.includes(middleOf(c.value)) }).toEqual({ name, text: text.slice(0, 40), keyScreen: true, leaked: false })
      }
    }
  })

  test('a value read_page cut at 60 characters ("…") is still hidden', () => {
    const v = CANARIES['Anthropic']!.value
    const s = scanPageText(`- textbox "API key" [ref_3] type=text value="${v.slice(0, 60)}…"`, HIDDEN)
    expect(s.text).toBe(`- textbox "API key" [ref_3] type=text value="${HIDDEN}…"`)
  })

  test('a page that says the key is shown only once is a key screen, and random-looking runs on it are hidden too', () => {
    const v = 'Lq8vT2nW5yH9cZ3pK7mR1xB4'
    for (const said of [
      'Make sure to copy your personal access token now. You won’t be able to see it again!',
      'Please save your secret key in a safe place since you won\'t be able to view it again.',
      'API 키는 지금 한 번만 표시돼요. 창을 닫으면 다시 볼 수 없어요.',
      'APIキーは一度しか表示されません。',
      '此密钥仅显示一次。',
      'Guarde esta clave de API: solo se mostrará una vez.',
      'Kunci API ini hanya ditampilkan sekali.',
    ]) {
      const s = scanPageText(`${said}\n- code "${v}" [ref_9]`, HIDDEN)
      expect({ said, keyScreen: s.keyScreen, leaked: s.text.includes(v) }).toEqual({ said, keyScreen: true, leaked: false })
    }
  })

  test('on a key screen a value without its label (find lists the field alone) and a UUID key are hidden too', () => {
    const uuidKey = '9b2d7a1f-4c8e-4f6a-8c5e-1b8d4f6a0c5e'
    const s = scanPageText(`- paragraph "Copy your API key now. You won't be able to see it again." [ref_2]\n- textbox [ref_3] type=text value="${uuidKey}" at (640, 300)\n- textbox [ref_4] type=text value="Xy3Kp9QwZe" at (640, 340)`, HIDDEN)
    expect(s.keyScreen).toBe(true)
    expect(s.text).not.toContain(uuidKey)
    expect(s.text).not.toContain('Xy3Kp9QwZe')
    // not on an ordinary page: a UUID there is an id
    expect(scanPageText(`Project\n${uuidKey}`, HIDDEN).text).toContain(uuidKey)
  })

  test('a key-like value in an address is hidden but makes no key screen (a sign-in return, a signed link)', () => {
    const s = scanPageText('Navigated tab t1 to https://app.example.test/callback?code=Ab3dEf9hIjK1mNoP&state=xyz — Example\n- link "Download" [ref_2] href="https://cdn.example.test/f.pdf?X-Amz-Signature=9f86d081884c7d659a2f"', HIDDEN)
    expect(s.keyScreen).toBe(false)
    expect(s.text).not.toContain('Ab3dEf9hIjK1mNoP')
    expect(s.text).toContain('&state=xyz')
    // the same key shape in the page's text is one
    expect(scanPageText(`Your token\n${CANARIES['GitHub classic']!.value}`, HIDDEN).keyScreen).toBe(true)
  })
})

describe('a key screen only where a key is confirmed on screen (spans, not pages)', () => {
  const k = (...p: string[]) => p.join('')
  const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const jwt = (claims: object) => k('ey', 'JhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', '.', b64url(claims), '.', 'Qz7wK2mN9pR4tV6xB1cD3fG5hJ8kL0aSx9Y')
  const now = Math.floor(Date.now() / 1000)

  test('a bare "key" before a path of words is a citation key, not a secret (dblp)', () => {
    const t = '- listitem "export recordBibTeXRISRDF N-Triplesdblp key:" [ref_9]\n  - generic "conf/cvpr/Fu0YBY0LW022" [ref_10]'
    expect(scanPageText(t, HIDDEN)).toEqual({ text: t, hidden: 0, keyScreen: false })
  })

  test('after a bare word a short value is only hidden; a long random one, or a credential label, makes a key screen', () => {
    const short = scanPageText('- generic "Token" [ref_1]\n- generic "Xy3Kp9QwZe" [ref_2]', HIDDEN)
    expect({ keyScreen: short.keyScreen, hidden: short.hidden }).toEqual({ keyScreen: false, hidden: 1 })
    expect(scanPageText('- generic "Token" [ref_1]\n- generic "Lq8vT2nW5yH9cZ3pK7mR1xB4dF6gJ0sA" [ref_2]', HIDDEN).keyScreen).toBe(true)
    expect(scanPageText('- generic "Client Secret" [ref_1]\n- generic "Xy3Kp9QwZe" [ref_2]', HIDDEN).keyScreen).toBe(true)
    // a sentence that goes on after the bare word is no label ("the secret. In this example, …")
    const prose = scanPageText('The final section is the secret. In this example\n- generic "d6bc768406e5c2e6958cfc399b438004" [ref_2]', HIDDEN)
    expect(prose.keyScreen).toBe(false)
  })

  test('a sample in documentation is hidden as text but makes no key screen; the same value alone does', () => {
    const google = CANARIES['Google API']!.value
    for (const t of [
      `The API key string is an encrypted string, for example, \n- generic "${google}" [ref_5]`,
      `Your key looks like ${google} (e.g. in a query string).`.replace('Your key looks like', 'such as'),
      `Access keys consist of two parts: an access key ID (for example, ${k('AK', 'IA', 'IOSFODNN7', 'EXAMPLE')})`,
    ]) {
      const s = scanPageText(t, HIDDEN)
      expect({ t: t.slice(0, 30), keyScreen: s.keyScreen }).toEqual({ t: t.slice(0, 30), keyScreen: false })
    }
    expect(scanPageText(`- textbox "API key" [ref_2] value="${google}"`, HIDDEN).keyScreen).toBe(true)
  })

  test('Slack tokens: the documentation\'s "xoxp-111-222-333-…" is no key screen; a real-shaped one is', () => {
    const docs = k('xo', 'xp-111-222-333-', 'd6bc768406e5c2e6958cfc399b438004')
    expect(scanPageText(`// A Slack token with a long secret\n${docs}`, HIDDEN).keyScreen).toBe(false)
    expect(scanPageText(CANARIES['Slack bot']!.value, HIDDEN).keyScreen).toBe(true)
  })

  test('a JWT: signed and live is a key; expired, five years old without an expiry, a sample or unsigned is not', () => {
    expect(scanPageText(`- textbox [ref_1] value="${jwt({ role: 'service_role' })}"`, HIDDEN).keyScreen).toBe(true)
    expect(scanPageText(jwt({ sub: 'u1', exp: now + 3600 }), HIDDEN).keyScreen).toBe(true)
    // read_page cut it at 60 characters: its signature is there on the page
    expect(scanPageText(`- textbox [ref_1] value="${jwt({ role: 'service_role' }).slice(0, 60)}…"`, HIDDEN).keyScreen).toBe(true)
    for (const claims of [{ sub: 'u1', exp: now - 60 }, { loggedInAs: 'admin', iat: 1422779638 }, { sub: '1234567890', name: 'John Doe', iat: now }]) {
      const s = scanPageText(`The above data and the secret creates the token:\n${jwt(claims)}`, HIDDEN)
      expect({ claims, keyScreen: s.keyScreen }).toEqual({ claims, keyScreen: false })
    }
    expect(scanPageText('Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...', HIDDEN).keyScreen).toBe(false)
  })

  test('a publishable key, a certificate and a public key block are public', () => {
    const pk = k('pk', '_live_', '51Hq', 'Qz7wK2mN9pR4tV6xB1cD3fG5hJ8kL0aS')
    expect(scanPageText(`Publishable key\n${pk}`, HIDDEN).keyScreen).toBe(false)
    const cert = '-----BEGIN CERTIFICATE-----\nMIIDdzCCAl+gAwIBAgIEAgAAuTANBgkqhkiG9w0BAQUFADBaMQswCQYDVQQGEwJJ\n-----END CERTIFICATE-----'
    expect(scanPageText(cert, HIDDEN)).toEqual({ text: cert, hidden: 0, keyScreen: false })
    expect(scanPageText(k('-----BEGIN ', 'PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7'), HIDDEN).keyScreen).toBe(true)
  })

  test('a key glued to its label in get_page_text ("Client secretGOCSPX-…") is found and hidden', () => {
    const v = CANARIES['Google client secret']!.value
    const s = scanPageText(`Client ID123-abc.apps.googleusercontent.com\nClient secret${v}content_copy`, HIDDEN)
    expect(s.keyScreen).toBe(true)
    expect(s.text).not.toContain(v.slice(0, 16))
  })

  test('"shown only once" makes a key screen only with a value on screen near it; an id in a sample response is none', () => {
    const said = 'The token secret is only shown once. Copy it to a secure place.'
    expect(scanPageText(`${said}\n- button "Copy code" [ref_3]`, HIDDEN).keyScreen).toBe(false)
    expect(scanPageText(`${said}\n- generic "\"id\"" [ref_4]\n- generic ":" [ref_5]\n- generic "\"100bf38cc8393103870917dd535e0628\"" [ref_6]`, HIDDEN).keyScreen).toBe(false)
    expect(scanPageText(`${said}\n- code "Lq8vT2nW5yH9cZ3pK7mR1xB4dF6gJ0sA2eU4iO7k" [ref_3]`, HIDDEN).keyScreen).toBe(true)
  })

  test('help text on a key page ("such as a password manager", "e.g. in a request URL") does not make its key a sample', () => {
    const ant = CANARIES['Anthropic']!.value
    expect(scanPageText(`- paragraph "Keep it somewhere safe, such as a password manager." [ref_2]\n- textbox "API key" [ref_3] value="${ant}"`, HIDDEN).keyScreen).toBe(true)
    const google = CANARIES['Google API']!.value
    expect(scanPageText(`- paragraph "Pass it with the key=API_KEY parameter, e.g. in a request URL." [ref_2]\n- textbox [ref_3] value="${google}"`, HIDDEN).keyScreen).toBe(true)
    expect(scanPageText(`예를 들어 서버에서 호출할 때 사용하세요.\nREST API 키\n7f3a9c2e1b8d4f6a0c5e9b2d7a1f4c8e`, HIDDEN).keyScreen).toBe(true)
  })

  test('a hidden field keeps only a value after a bare word (CSRF); a credential label\'s value there is hidden', () => {
    const v = 'Xy3Kp9QwZe7Lm2Rz9Wk1'
    const s = scanPageText(`- textbox "client_secret" [ref_3] type=hidden value="${v}" (hidden)`, HIDDEN)
    expect(s.text).not.toContain(v)
    // a visible field whose markup says type=hidden (a textarea) is no hidden field
    expect(scanPageText(`- textbox "Client secret" [ref_3] type=hidden value="${v}"`, HIDDEN).keyScreen).toBe(true)
  })

  test('a generated password after "password" or a database label is a key; an Entra client secret by its shape', () => {
    for (const t of ['Master username\tadmin\nMaster password\thG7kP2qL9xW4zT8m', '- generic "Password" [ref_2]\n- generic "hG7kP2qL9xW4zT8m" [ref_3]', 'Your bot password is now hG7kP2qL9xW4zT8mQ']) {
      const s = scanPageText(t, HIDDEN)
      expect({ t, keyScreen: s.keyScreen, leaked: s.text.includes('hG7kP2qL9xW4zT8m') }).toEqual({ t, keyScreen: true, leaked: false })
    }
    const azure = k('Xy3', '8Q~', 'Kp9QwZe7Lm2Rz9Wk1Yp4Hc7Nb6Xd0Fs5aB')
    expect(scanPageText(`- columnheader "Secret ID" [ref_4]\n- cell "${azure}" [ref_5]`, HIDDEN).keyScreen).toBe(true)
  })

  test('second review: same-line help text, bare-word hidden fields, an id header before a hex secret', () => {
    const ant = CANARIES['Anthropic']!.value
    for (const t of [`Keep it safe, such as in a vault. ${ant}`, `Save this key now (e.g. in 1Password):${ant}`, `Your key looks like: ${ant}`]) {
      const s = scanPageText(t, HIDDEN)
      expect({ t: t.slice(0, 24), keyScreen: s.keyScreen, leaked: s.text.includes(ant.slice(0, 20)) }).toEqual({ t: t.slice(0, 24), keyScreen: true, leaked: false })
    }
    // a hidden field keeps only a value after "token" (CSRF); after "secret" or "password" it is hidden
    for (const [label, v] of [['secret', 'Xy3Kp9QwZe7Lm2Rz9Wk1Yp4Hc7Nb6Xd0'], ['password', 'hG7kP2qL9xW4zT8mQ1']]) {
      expect(scanPageText(`- textbox "${label}" [ref_3] type=hidden value="${v}" (hidden)`, HIDDEN).text).not.toContain(v)
    }
    const hex = '9b7c2f1e8d4a6b3c5e0f9a8d7c6b5a4e'
    const s = scanPageText(`You won't be able to see this secret again.\nSecret ID\n${hex}`, HIDDEN)
    expect({ keyScreen: s.keyScreen, leaked: s.text.includes(hex) }).toEqual({ keyScreen: true, leaked: false })
    // an id on its own line in a sample response stays an id
    expect(scanPageText(`The token secret is only shown once.\n{\n\t"id": "100bf38cc8393103870917dd535e0628"\n}`, HIDDEN).keyScreen).toBe(false)
  })

  test('ordinary text full of "task-", "disk-" and "risk-" is scanned fast', () => {
    const big = '<li class="task-item task-done">Fix disk-usage risk-check</li>\n'.repeat(35_000)
    const t = performance.now()
    findPageKeys(big)
    expect(performance.now() - t).toBeLessThan(3_000)
  })

  test('a link keeps an offer or ship code; a generated token in a link is hidden (no key screen)', () => {
    const t = '- link "Auto" [ref_1] href="/personal/auto?offercode=WDXDPXXX00&shipcode=BR,CQ"'
    expect(scanPageText(t, HIDDEN)).toEqual({ text: t, hidden: 0, keyScreen: false })
    const s = scanPageText('- link "Apply" [ref_2] href="https://jobs.example.test/r?match_token=Cp8BChZvb0FDREtqbnFINjQtMW5NelRMWnFB"', HIDDEN)
    expect({ keyScreen: s.keyScreen, hidden: s.hidden }).toEqual({ keyScreen: false, hidden: 1 })
  })
})

describe('ordinary pages are left alone', () => {
  const NORMAL: Record<string, string> = {
    'English article': 'https://news.example.test/a — News\n- heading "Q3 results beat expectations" level=1 [ref_1]\n- paragraph "Revenue rose 12% to $4.2 billion. The board meets on Nov 28, 2026 at 10:00." [ref_2]',
    'Korean text': '3분기 매출 보고서를 요약해 주세요. 비밀번호 변경은 설정 › 보안에서 할 수 있어요. 인증키 발급 안내는 아래 링크를 참고하세요.',
    'Korean address and phone': '부산광역시 해운대구 센텀중앙로 97, 1203호 · 051-123-4567 · help@example.test',
    'UUIDs and order ids': 'Order 123e4567-e89b-12d3-a456-426614174000 shipped. Request ID: 9b2d7a1f-4c8e-4f6a-8c5e-1b8d4f6a0c5e. Invoice INV-2026-11-0042.',
    'token counts and model names': 'Input tokens: 12,345 · Output tokens: 2,048 · max_tokens 4096 · gpt-4o-mini-2024-07-18 · claude-opus-4-5-20251101',
    'documentation placeholders': 'export OPENAI_API_KEY=your-api-key-here\nAuthorization: Bearer $TOKEN\nSet the API key in the X-API-Key header. Your key looks like sk-... (keep it secret).\napi_key = os.environ["API_KEY"]',
    'commit page': 'Fix API key loading in the settings page\ncommit 3f2a9c1e5b4d7a8c9e0f1a2b3c4d5e6f7a8b9c0d\n- link "3f2a9c1" [ref_4] href="/org/repo/commit/3f2a9c1e5b4d7a8c9e0f1a2b3c4d5e6f7a8b9c0d"',
    'versions and dates': 'Version v1.2.3-beta.4+build.567 released 2026-11-24T09:30:00Z (SHA256 checksum below). Key features: faster sync.',
    'database table': '- columnheader "id (Primary key)" [ref_1]\n- cell "Xk9mQ2vL7pR4tN8wB3cZ" [ref_2]\n- cell "Yh3nP8sK2mV6xQ9rT4bW" [ref_3]',
    'wallet address next to token': 'Token USDT · Contract 0xdAC17F958D2ee523a2206206994597C13D831ec7 · Holders 6,123,456',
    'a "do not show again" box': '- checkbox "Do not show this again" [ref_7]\n- link "Manage API keys" [ref_8]',
    'public key': 'Public key\nssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq8vT2nW5yH9cZ3pK7mR1xB4 dion@laptop',
    'key list with masked keys': '- row "trina-prod sk-...aB3d Created Nov 24, 2026 Never used" [ref_5]\n- button "Create new secret key" [ref_6]',
    'token name field (the AI typed it)': '- textbox "Token name" [ref_3] type=text value="trina-ax-laptop-2026"\n- textbox "Note" [ref_4] value="for Trina AX"',
  }
  for (const [name, text] of Object.entries(NORMAL)) {
    test(name, () => {
      const s = scanPageText(text, HIDDEN)
      expect({ text: s.text, keyScreen: s.keyScreen }).toEqual({ text, keyScreen: false })
    })
  }

  test('keyish: generated values yes; words, names, numbers, dates, UUIDs, wallets no', () => {
    for (const v of ['7f3a9c2e1b8d4f6a0c5e9b2d7a1f4c8e', 'Xy3Kp9QwZe', 'JBSWY3DPEHPK3PXP7Q2M', 'wJa9rXUtnF3MI/K7MDENG/bPxRfiCY4zQ2mN8kLp', 'Lq8vT2nW5yH9cZ3pK7mR1xB4']) expect({ v, keyish: keyish(v) }).toEqual({ v, keyish: true })
    for (const v of ['Authentication', 'getApiKeyFromEnvironment', 'Version2Final', '2026-11-24T09:30:00Z', '123e4567-e89b-12d3-a456-426614174000', '0xdAC17F958D2ee523a2206206994597C13D831ec7', 'your-api-key-here', 'trina-ax-laptop-2026', '12345678901234', 'v1.2.3-beta.4']) expect({ v, keyish: keyish(v) }).toEqual({ v, keyish: false })
  })

  test('a reveal sentence needs a key word near it (a banner that will not come back is not one)', () => {
    expect(revealsKey('This offer won\'t be shown again. Shop now!')).toBe(false)
    expect(revealsKey('Copy it now: you won\'t be able to see this token again.')).toBe(true)
  })

  test('2 MB of text is scanned in reasonable time', () => {
    const big = ('Lorem ipsum dolor sit amet token key secret 1234 abcdefghij ' + 'x'.repeat(40) + '\n').repeat(20_000)
    const t = performance.now()
    findPageKeys(big)
    expect(performance.now() - t).toBeLessThan(6_000)
  })
})

const PUBLIC = path.join(import.meta.dir, '..', 'fixtures', 'public-pages')
const outlineOf = (name: string) => fs.readFileSync(path.join(PUBLIC, `${name}.outline.txt`), 'utf8')

describe('public pages are no key screen (the 2026-11-29 benchmark regression set)', () => {
  // read_page outlines of saved public pages (tests/fixtures/public-pages: Cookpad search results, StubHub home): a
  // form's CSRF token in a hidden field made the whole page a key screen, so its screenshot was refused
  for (const [name, field, words] of [
    ['cookpad-search', 'authenticity_token', ['Eggplant mushroom', 'AirFryer Eggplant with Veggies']],
    ['stubhub-home', 'x-csrf-token', ['Buy sports, concert and theater tickets on StubHub!', 'Popular events']],
  ] as const) {
    test(`${name}: the page passes unchanged (its hidden ${field} too), no key screen`, () => {
      const text = outlineOf(name)
      expect(text).toMatch(new RegExp(`"${field}" \\[ref_\\d+\\] type=hidden value="`))
      const s = scanPageText(text, HIDDEN)
      expect(s).toEqual({ text, hidden: 0, keyScreen: false })
      for (const w of words) expect(s.text).toContain(w)
    })
  }

  test('a hidden form field never makes a key screen and keeps its value; the same value in a visible field is a key', () => {
    const v = 'MPlFlPtJ9vBsDr_1ceieM0xBNU_3CrSMN0kUYmy3j0H27goyLCgsNqNgXjz7'
    const form = `- textbox "authenticity_token" [ref_2] type=hidden value="${v}…" (hidden)\n- heading "Recipes" [ref_3]`
    expect(scanPageText(form, HIDDEN)).toEqual({ text: form, hidden: 0, keyScreen: false })
    // the outline the Playwright-style read writes ([ref=e2], type="hidden") is the same field
    const pw = `- textbox "csrf_token" [ref=e2] type="hidden" value="${v}"\n- heading "Recipes" [ref=e3]`
    expect(scanPageText(pw, HIDDEN)).toEqual({ text: pw, hidden: 0, keyScreen: false })
    expect(scanPageText(`- textbox "API token" [ref_2] type=text value="${v}"`, HIDDEN).keyScreen).toBe(true)
    // a provider-shaped key in a hidden field (a copy button's full key) is still a key screen, and so is a line that
    // only says "type=hidden" in its text
    const gh = CANARIES['GitHub classic']!.value
    expect(scanPageText(`- textbox "copy" [ref_2] type=hidden value="${gh}" (hidden)`, HIDDEN).keyScreen).toBe(true)
    expect(scanPageText(`- paragraph "token type=hidden ${v}" [ref_4]`, HIDDEN).keyScreen).toBe(true)
    // a provider-shaped key outside a hidden field is still a key screen on the same page
    const page = `${outlineOf('stubhub-home')}\n- code "${CANARIES['GitHub classic']!.value}" [ref_99]`
    expect(scanPageText(page, HIDDEN).keyScreen).toBe(true)
  })

  test('a screenshot of the saved public pages goes through the guard (checked first, not refused)', async () => {
    for (const name of ['cookpad-search', 'stubhub-home']) {
      const calls: string[] = []
      const call: BrowserCall = async (tool) => { calls.push(tool); return tool === 'read_page' ? { callId: 'c', ok: true, content: [{ type: 'text', text: outlineOf(name) }] } : { callId: 'c', ok: true, content: [{ type: 'image', mime: 'image/jpeg', data: 'AAAA' }] } }
      const g = await guardedBrowserCall('computer', { action: 'screenshot' }, call, 'en')
      expect({ name, refused: g.refused, keyScreen: !g.refused && g.keyScreen, images: !g.refused ? g.result.content.filter((c) => c.type === 'image').length : 0 }).toEqual({ name, refused: false, keyScreen: false, images: 1 })
      expect(calls).toEqual(['read_page', 'computer'])
    }
  })
})

describe('the server guard around one browser call', () => {
  const ok = (text: string, image = false): BrowserResult => ({ callId: 'c', ok: true, content: [{ type: 'text', text }, ...(image ? [{ type: 'image' as const, mime: 'image/jpeg' as const, data: 'AAAA' }] : [])] })
  /** a window whose page is `page()`; records the calls it got */
  const windowOf = (page: () => string, answer?: (tool: string, args: Record<string, unknown>) => BrowserResult | null) => {
    const calls: { tool: string; args: Record<string, unknown> }[] = []
    const call: BrowserCall = async (tool, args) => {
      calls.push({ tool, args })
      const own = answer?.(tool, args)
      if (own) return own
      if (tool === 'read_page' || tool === 'get_page_text' || tool === 'find') return ok(page())
      return ok(`${tool} done`, tool === 'computer' && (args.action === 'screenshot' || args.action === 'zoom'))
    }
    return { call, calls }
  }

  test('which calls are checked against the page', () => {
    expect(pageCheckOf('computer', { action: 'screenshot', tabId: 't2' })).toEqual({ tabs: ['t2'], after: false, script: false })
    expect(pageCheckOf('computer', { action: 'left_click', ref: 'ref_1' })).toBeNull()
    expect(pageCheckOf('javascript_tool', { action: 'javascript_exec', text: '1' })).toEqual({ tabs: [undefined], after: true, script: true })
    expect(pageCheckOf('browser_batch', { actions: [{ name: 'computer', input: { action: 'left_click', ref: 'ref_1' } }, { name: 'computer', input: { action: 'zoom', region: [0, 0, 9, 9], tabId: 3 } }] })).toEqual({ tabs: [undefined, '3'], after: true, script: false })
    expect(pageCheckOf('browser_batch', { actions: [{ name: 'read_page', input: {} }] })).toBeNull()
    expect(pageCheckOf('read_page', {})).toBeNull()
  })

  test('a screenshot of a key page is refused before the window takes it; the AI is told to hand over', async () => {
    const w = windowOf(keyPageOutline)
    const g = await guardedBrowserCall('computer', { action: 'screenshot' }, w.call, 'ko')
    expect(g.refused).toBe(true)
    expect(w.calls.map((c) => c.tool)).toEqual(['read_page'])
    expect(w.calls[0]!.args).toMatchObject({ filter: 'all', depth: 100 })
    if (g.refused) {
      expect(g.text).toContain('Not run: the page shows a key')
      expect(g.text).toContain('여기서부터는 직접 해 주세요. 키를 복사해서 연결 카드에 붙여 넣으면 돼요.')
      expect(g.summary).toBe('computer -> refused: the page shows a key (handed over)')
    }
  })

  test('a script on a key page is not run either', async () => {
    const w = windowOf(keyPageOutline)
    const g = await guardedBrowserCall('javascript_tool', { action: 'javascript_exec', text: 'document.querySelector("input").value.split("").reverse().join("")' }, w.call, 'en')
    expect(g.refused).toBe(true)
    expect(w.calls.map((c) => c.tool)).toEqual(['read_page'])
  })

  test('a screenshot of an ordinary page goes through, checked first', async () => {
    const w = windowOf(() => 'https://example.test — Example\n- heading "Hello" [ref_1]')
    const g = await guardedBrowserCall('computer', { action: 'screenshot' }, w.call, 'en')
    expect(g.refused).toBe(false)
    if (!g.refused) expect(g.result.content.filter((c) => c.type === 'image')).toHaveLength(1)
    expect(w.calls.map((c) => c.tool)).toEqual(['read_page', 'computer'])
  })

  test('a batch that opens the key screen and photographs it: the pictures are left out, its texts stay masked', async () => {
    let page = 'https://console.example.test — Console\n- button "Create key" [ref_1]'
    const w = windowOf(() => page, (tool) => {
      if (tool !== 'browser_batch') return null
      page = keyPageOutline()
      return ok('[1/2] computer:\nleft click on "Create key"\n[2/2] computer:\nScreenshot · viewport 1280x800', true)
    })
    const g = await guardedBrowserCall('browser_batch', { actions: [{ name: 'computer', input: { action: 'left_click', ref: 'ref_1' } }, { name: 'computer', input: { action: 'screenshot' } }] }, w.call, 'en')
    expect(g.refused).toBe(false)
    if (!g.refused) {
      expect(g.withheld).toBe(true)
      expect(g.keyScreen).toBe(true)
      // never the whole answer: the batch's own texts stay (masked as a key screen's), only the picture goes
      expect(g.result.content.filter((c) => c.type === 'image')).toEqual([])
      expect(g.result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')).toContain('left click on "Create key"')
      expect(g.notes.join('\n')).toContain('its screenshots were left out')
      expect(g.notes.join('\n')).toContain('Please take it from here. Copy the key and paste it into the connection card.')
    }
    expect(w.calls.map((c) => c.tool)).toEqual(['read_page', 'browser_batch', 'read_page'])
  })

  test('a single screenshot whose page cannot be read first is not taken (fails closed); a batch goes on and is checked after', async () => {
    const closed = (tool: string): BrowserResult | null => (tool === 'read_page' ? { callId: 'c', ok: false, content: [{ type: 'text', text: "The browser pane isn't open." }], error: "The browser pane isn't open." } : null)
    const single = windowOf(() => '', closed)
    const g = await guardedBrowserCall('computer', { action: 'screenshot' }, single.call, 'en')
    expect(g.refused).toBe(true)
    if (g.refused) expect(g.text).toContain("that read failed (The browser pane isn't open.)")
    expect(single.calls.map((c) => c.tool)).toEqual(['read_page'])
    let open = false
    const batch = windowOf(() => 'https://example.test — Example', (tool) => (tool === 'browser_batch' ? ((open = true), ok('navigated; Screenshot', true)) : !open ? closed(tool) : null))
    const b = await guardedBrowserCall('browser_batch', { actions: [{ name: 'navigate', input: { url: 'https://example.test' } }, { name: 'computer', input: { action: 'screenshot' } }] }, batch.call, 'en')
    expect(b.refused).toBe(false)
    if (!b.refused) expect(b.result.content.filter((c) => c.type === 'image')).toHaveLength(1)
    expect(batch.calls.map((c) => c.tool)).toEqual(['read_page', 'browser_batch', 'read_page'])
  })

  test('maskBrowserResult hides the error too and drops pictures only on a key screen', () => {
    const v = CANARIES['GitHub classic']!.value
    const m = maskBrowserResult({ callId: 'c', ok: false, content: [{ type: 'text', text: `Your token\n${v}` }, { type: 'image', mime: 'image/png', data: 'AAAA' }], error: `Your token\n${v}` })
    expect(m.keyScreen).toBe(true)
    expect(JSON.stringify(m.result)).not.toContain(v)
    expect(m.result.content.map((c) => c.type)).toEqual(['text'])
    const plain = maskBrowserResult(ok('hello', true))
    expect(plain).toEqual({ result: ok('hello', true), hidden: 0, keyScreen: false })
  })

  test('the person\'s stored keys are hidden in every form the turn\'s redactor knows (base64 too), and make a key screen', () => {
    // a stored value of no known shape, written on the page in base64 (a service echoing a Basic header)
    const stored = 'plain-stored-value-QAcanary'
    const page = `Request headers\nAuthorization: Basic ${Buffer.from('me:' + stored).toString('base64')}\nX-Note: ${stored}`
    const s1 = scanBrowserText(page, redactorOf([stored]))
    expect(s1.keyScreen).toBe(true)
    expect(s1.text).not.toContain(stored)
    expect(s1.text).not.toContain(Buffer.from('me:' + stored).toString('base64').slice(4, 20))
    // stored keys that cannot be read now: not used here (the browser keeps working), the shape layer still runs
    const s2 = scanBrowserText('Hello, world', WITHHOLDING)
    expect(s2).toEqual({ text: 'Hello, world', hidden: 0, keyScreen: false })
  })

  test('the hand-over sentence in every app language, and the connect rule for the web and the phone', () => {
    expect(keyScreenNote('en')).toContain('"Please take it from here. Copy the key and paste it into the connection card."')
    for (const l of ['ko', 'id', 'ja', 'es', 'zh'] as const) expect(keyScreenNote(l)).not.toContain('Please take it from here')
    expect(keyScreenNote('id')).toContain('Silakan lanjutkan sendiri dari sini.')
    expect(CONNECT_RULE).toContain('find the page on the service\'s own site where the person makes or copies it')
  })
})
