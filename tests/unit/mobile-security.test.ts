import { expect, test } from 'bun:test'
import { MobileReceiver, FileTransfers, type TransferIO } from '../../mobile/src/bridge'
import { MOBILE_CAPABILITIES, MAX_CHUNK_BYTES, NAV_CAPABILITY, base64Size, type MobileConfig } from '../../mobile/src/protocol'
import { parseTeamAddress, readTeamInput } from '../../mobile/src/address'
import { accentInk, installGuide, mobileProduct, mobileService } from '../../mobile/src/product'
import { fill, inputError, stringsFor } from '../../mobile/src/strings'
const config: MobileConfig = { protocol: 1, platform: 'ios', appVersion: '0.2.2', nonce: 'a'.repeat(64), generation: 1, capabilities: MOBILE_CAPABILITIES }
function make() {
  let opened = 0, writes = 0
  const io: TransferIO = { async create() { writes++ }, async append() {}, async inspect() { return { size: 0, sha256: '' } }, async share() {}, async remove() {} }
  const receiver = new MobileReceiver('https://team.example', { ...config }, new FileTransfers(io), async () => { opened++ })
  const request = (over: object = {}) => JSON.stringify({ v: 1, nonce: config.nonce, generation: 1, id: 'request-123', type: 'external-open', purpose: 'google-oauth', url: 'https://accounts.google.com/o/oauth2/v2/auth?state=opaque', ...over })
  return { receiver, request, opened: () => opened, writes: () => writes }
}
test('native messages require the trusted origin and the current top-document nonce/generation', async () => {
  const f = make()
  for (const source of ['https://evil.example', 'data:foo', 'about:blank', 'blob:https://team.example/id']) expect(await f.receiver.receive(f.request(), source)).toBeNull()
  for (const over of [{ nonce: 'b'.repeat(64) }, { generation: 2 }, { v: 0 }]) expect(await f.receiver.receive(f.request(over), 'https://team.example/chat')).toBeNull()
  expect(f.opened()).toBe(0)
  expect((await f.receiver.receive(f.request(), 'https://team.example/chat'))?.ok).toBe(true)
  expect(f.opened()).toBe(1)
})
test('logout generation and page disable refuse late messages; reset replies carry the new generation', async () => {
  const f = make()
  const reply = await f.receiver.receive(f.request({ type: 'session-reset' }), 'https://team.example')
  expect(reply?.nextGeneration).toBe(2)
  expect(await f.receiver.receive(f.request(), 'https://team.example')).toBeNull()
  await f.receiver.disable()
  expect(await f.receiver.receive(f.request({ generation: f.receiver.config.generation }), 'https://team.example')).toBeNull()
  expect(f.opened()).toBe(0)
})
test('base64 boundary is exact and malformed or oversized chunks are rejected', () => {
  expect(base64Size(Buffer.alloc(MAX_CHUNK_BYTES).toString('base64'))).toBe(MAX_CHUNK_BYTES)
  expect(base64Size(Buffer.alloc(MAX_CHUNK_BYTES + 1).toString('base64'))).toBeNull()
  for (const s of ['', 'a', '====', 'a===', 'YQ==\n', '<script>']) expect(base64Size(s)).toBeNull()
})
test('team address keeps the page of an invite or team link, never a cut-off link; edition settings cannot add capabilities or URLs', () => {
  expect(parseTeamAddress('team.example')).toEqual({ origin: 'https://team.example', entryPath: '/' })
  expect(parseTeamAddress('https://team.example/invite/K-PTTVic_Q_pfdW4-06s4zsJJlKEInlO2rHLV9HryGk')).toEqual({ origin: 'https://team.example', entryPath: '/invite/K-PTTVic_Q_pfdW4-06s4zsJJlKEInlO2rHLV9HryGk' })
  expect(parseTeamAddress('https://team.example/join#t=0INpvAqjFG3OhdmwH4CfCuxr-mz7rx3dLOr1tEwbB7E')).toEqual({ origin: 'https://team.example', entryPath: '/join#t=0INpvAqjFG3OhdmwH4CfCuxr-mz7rx3dLOr1tEwbB7E' })
  // another page of the team (copied from a browser's address bar) opens the team's start
  for (const s of ['https://team.example/random', 'https://team.example?token=a']) expect(parseTeamAddress(s)).toEqual({ origin: 'https://team.example', entryPath: '/' })
  for (const s of ['http://team.example', 'https://user:pass@team.example', 'javascript:alert(1)', 'https://team.example/invite/x', 'https://team.example/join', 'acme']) expect(parseTeamAddress(s)).toBeNull()
  // the first-run box: a bare name is the edition's hosted address, https only on the phone
  expect(readTeamInput('acme', 'trina.app')).toMatchObject({ ok: true, origin: 'https://acme.trina.app', hosted: true })
  expect(readTeamInput('acme', null)).toEqual({ ok: false, error: 'invalid' })
  expect(readTeamInput('http://acme.localhost:19883', 'trina.app')).toEqual({ ok: false, error: 'insecure' })
  expect(mobileProduct({ name: 'Example Team', accent: '#123456', url: 'https://evil.example', capabilities: ['shell'] })).toEqual({ name: 'Example Team', accent: '#123456', userAgent: 'TeamAX-Mobile', scheme: 'teamax-mobile', bundleId: 'app.teamax.mobile.dev' })
})

test('the default accent is the Trina orange, and the label on it stays readable', () => {
  expect(mobileProduct(undefined).accent).toBe('#e8521a')
  expect(accentInk('#e8521a')).toBe('#14110f') // 5.06:1; white would be 3.71:1
  expect(accentInk('#176b55')).toBe('#ffffff') // a dark accent keeps white text
})

test('edition install identity preserves a valid two-segment app id and rejects malformed ids', () => {
  expect(mobileProduct({ bundleId: 'app.example' }).bundleId).toBe('app.example')
  for (const bundleId of ['single', 'app..example', 'app.0example', 'app.example/path', 'https://example', 'app.example\n']) {
    expect(mobileProduct({ bundleId }).bundleId).toBe('app.teamax.mobile.dev')
  }
})

test('navigation blocks custom/opaque schemes and external frames while permitting same-origin child blob previews', async () => {
  const { navigationDecision } = await import('../../mobile/src/protocol')
  for (const url of ['intent://launch', 'tel:123', 'file:///secret', 'data:text/html,body', 'about:blank', 'javascript:alert(1)']) expect(navigationDecision('https://team.example', url, true)).toBe('deny')
  expect(navigationDecision('https://team.example', 'https://outside.example', false)).toBe('deny')
  expect(navigationDecision('https://team.example', 'https://outside.example', true)).toBe('external')
  expect(navigationDecision('https://team.example', 'blob:https://team.example/id', false)).toBe('internal')
  expect(navigationDecision('https://team.example', 'blob:https://team.example/id', true)).toBe('deny')
})

test('the step-up\'s phone check: the hosting service\'s page and reCAPTCHA load as child frames only, nothing else of those sites', async () => {
  const { navigationDecision } = await import('../../mobile/src/protocol')
  const host = 'account.trina.app'
  for (const url of ['https://account.trina.app/phone-check?for=acme.trina.app', 'https://www.google.com/recaptcha/api2/anchor?k=x', 'https://recaptcha.google.com/recaptcha/api2/bframe', 'https://www.gstatic.com/recaptcha/releases/x/recaptcha__en.js'])
    expect(navigationDecision('https://acme.trina.app', url, false, host)).toBe('internal')
  // a top-level visit is outside the app as before; other pages of those hosts, http, credentials, no account host: denied as frames
  expect(navigationDecision('https://acme.trina.app', 'https://account.trina.app/phone-check?for=acme.trina.app', true, host)).toBe('external')
  for (const url of ['https://account.trina.app/', 'https://account.trina.app/phone-check/x', 'http://account.trina.app/phone-check', 'https://u:p@account.trina.app/phone-check', 'https://www.google.com/search?q=recaptcha', 'https://evil.example/recaptcha/'])
    expect(navigationDecision('https://acme.trina.app', url, false, host)).toBe('deny')
  expect(navigationDecision('https://acme.trina.app', 'https://account.trina.app/phone-check?for=acme.trina.app', false, null)).toBe('deny')
})

test('the edition gives the team domain and the install guide; anything odd is dropped', () => {
  expect(mobileService({ teamDomain: 'trina.app' }, { repository: 'https://github.com/trina-app/trina-ax' })).toEqual({ teamDomain: 'trina.app', phoneCheckHost: null, repository: 'https://github.com/trina-app/trina-ax' })
  expect(mobileService({ teamDomain: 'trina.app', accountHost: 'account.trina.app' }, {}).phoneCheckHost).toBe('account.trina.app')
  for (const a of ['https://account.trina.app', 'account.trina.app/x', 42]) expect(mobileService({ accountHost: a }, {}).phoneCheckHost).toBeNull()
  for (const d of ['https://trina.app', 'trina', 'evil.example/x', 42, '']) expect(mobileService({ teamDomain: d }, {}).teamDomain).toBeNull()
  for (const r of ['http://github.com/a/b', 'https://evil.example/a/b', 'https://github.com/a/b?x', 'https://github.com/a/b/../c']) expect(mobileService({}, { repository: r }).repository).toBeNull()
  expect(mobileService(undefined, undefined)).toEqual({ teamDomain: null, phoneCheckHost: null, repository: null })
  // ③'s link: the repository's install guide (no signup or pricing link on it)
  expect(installGuide('https://github.com/trina-app/trina-ax', true)).toBe('https://github.com/trina-app/trina-ax/blob/main/docs/INSTALL-LINUX.md')
  expect(installGuide('https://github.com/trina-app/trina-ax', false)).toBe('https://github.com/trina-app/trina-ax/blob/main/docs/INSTALL-LINUX.en.md')
  expect(installGuide(null, true)).toBeNull()
})

test('the first-run screen speaks Korean or English; the questions name both teams and never promise notifications', () => {
  const ko = stringsFor('ko'), en = stringsFor('en')
  expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort())
  for (const v of Object.values(en)) expect(/[\uAC00-\uD7A3\u3130-\u318F]/.test(v)).toBe(false)
  expect(fill(ko.switchTitle, { old: 'acme.trina.app', new: 'beta.trina.app' })).toBe('acme.trina.app에서 나가고 beta.trina.app에 연결할까요?')
  expect(fill(ko.switchBody, { old: 'acme.trina.app' })).toBe('이 휴대폰에서 acme.trina.app 팀은 로그아웃되고 알림도 오지 않아요.')
  // QA TC-369: leaving a team signs out of it, and the question says so
  expect(fill(en.switchBody, { old: 'acme.trina.app' })).toBe("You'll be signed out of acme.trina.app on this phone, and its notifications will stop.")
  expect(fill(ko.backTo, { team: 'acme.trina.app' })).toBe('팀(acme.trina.app)으로 돌아가기')
  expect(fill(ko.teamUnknown, { name: 'acme' })).toBe("'acme' 팀을 찾지 못했어요. 철자를 확인하거나 초대 링크를 붙여 넣어 주세요.")
  // a value is never read as a pattern
  expect(fill('{a}', { a: '{b}', b: 'x' })).toBe('{b}')
  expect(inputError(ko, 'hangul')).toBe('한글로 입력됐어요. 한/영 키를 누르고 다시 입력하거나 초대 링크를 붙여 넣어 주세요.')
  expect(inputError(ko, 'email')).toBe('이메일 주소는 쓰지 않아요. 초대 링크나 팀 주소를 넣어 주세요.')
  expect(inputError(ko, 'unsupported_scheme')).toBe(ko.invalidAddress)
  expect(inputError(ko, 'short_name')).toBe(ko.shortName)
  for (const v of [ko.switchBody, ko.switchTitle, en.switchBody]) expect(v).not.toMatch(/옮겨|move/i)
})

test('the phone has no "create a team" link (App Review 3.1.1, Google Play payments) and leaves a team only after a yes', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, '../../mobile/App.tsx'), 'utf8') as string
  expect(app).not.toMatch(/signup|accountHost|noTeamCreate|account\./i)
  // leaving happens in connect(), which only the box's yes (or a first team) reaches
  expect(app.match(/leaveTeam\(/g)?.length).toBe(1)
  // the new team is saved before the old one is left: a refused save leaves the phone where it was
  const connect = app.slice(app.indexOf('  function connect(address: TeamAddress): Promise<boolean> {'), app.indexOf('  function connect(address: TeamAddress): Promise<boolean> {') + 1200)
  expect(connect.indexOf('await saveTeamUrl(address.origin)')).toBeGreaterThan(0)
  expect(connect.indexOf('if (old) await leave(old)')).toBeGreaterThan(connect.indexOf('await saveTeamUrl(address.origin)'))
  const leave = app.slice(app.indexOf('  async function leave(origin: string) {'), app.indexOf('  async function leave(origin: string) {') + 400)
  expect(leave).not.toContain('saveTeamUrl(null)')
  expect(app).toMatch(/onChangeTeam=\{\(\) => setAdding\(true\)\}/)
})

test('links open the app only through screen ④ (phase 2), a page link only on the team the phone is in: the hosted domain\'s links, the scheme, nothing loads before the yes', () => {
  const fs = require('node:fs') as typeof import('node:fs'), path = require('node:path') as typeof import('node:path')
  const root = path.join(import.meta.dir, '../../mobile')
  // the Trina edition declares its team domain's invite and team links; the neutral app declares none
  const appConfig = require('../../mobile/app.config.ts').default as (c: unknown) => { ios?: { associatedDomains?: string[] }; android?: { intentFilters?: unknown[] }; scheme?: string; extra?: { teamAxService?: unknown } }
  process.env.MYCEL_MOBILE_EDITION = 'trina'
  try {
    const c = appConfig({ config: {}, projectRoot: root })
    expect(c.scheme).toBe('trina-ax')
    // and the team domain's passkeys in the WebView (passkey-v1, the admin step-up: tests/unit/mobile-passkey.test.ts)
    expect(c.ios?.associatedDomains).toEqual(['applinks:*.trina.app', 'webcredentials:*.trina.app'])
    expect(c.android?.intentFilters).toEqual([{ action: 'VIEW', autoVerify: true, category: ['BROWSABLE', 'DEFAULT'], data: [
      { scheme: 'https', host: '*.trina.app', pathPrefix: '/invite/' }, { scheme: 'https', host: '*.trina.app', path: '/join' },
      // a link to one of the team's pages (shared/src/team-link.ts APP_PAGE_LINKS, #982): opens in the team the phone is in
      ...['/c/', '/rooms/', '/f/', '/projects/'].map((pathPrefix) => ({ scheme: 'https', host: '*.trina.app', pathPrefix })),
      ...['/files', '/files/view'].map((path) => ({ scheme: 'https', host: '*.trina.app', path })),
    ] }])
    expect(c.extra?.teamAxService).toEqual({ teamDomain: 'trina.app', phoneCheckHost: 'account.trina.app', repository: 'https://github.com/trina-app/trina-ax' })
    // the app reads the same answer back (App.tsx mobileService(extra.teamAxService))
    expect(mobileService(c.extra?.teamAxService, c.extra?.teamAxService).phoneCheckHost).toBe('account.trina.app')
  } finally { delete process.env.MYCEL_MOBILE_EDITION }
  const neutral = appConfig({ config: {}, projectRoot: root })
  expect(neutral.ios?.associatedDomains).toBeUndefined()
  expect(neutral.android?.intentFilters).toBeUndefined()
  // every link the OS hands over is read, then only offered to ④; LinkAsk connects only with the gate's answer. A link
  // to a page (#982) opens without ④ only on the team the phone is in; another team's page goes to the browser, and with
  // no team yet it is offered to ④ like any other link (nothing connects or loads before the yes)
  const app = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8') as string
  expect(app).toMatch(/const p = readAppLink\(url, LINKS\)\n(\s*\/\/.*\n)*\s*if \(!p\) \{ if \(\/\^https:\\\/\\\/\/i\.test\(url\)\) inBrowser\(url\); return \}\n\s*if \(!p\.ok\) \{ Alert\.alert\(product\.name, words\.current\.linkBad\); return \}\n\s*if \(isPageEntry\(p\.entryPath\)\) \{\n\s*if \(teamNow\.current === undefined\) \{ pagePending\.current = p; return \}\n\s*pageLink\(p\)\n\s*return\n\s*\}\n(\s*\/\/.*\n)*\s*pagePending\.current = null\n\s*setLink\(gate\.current\.put\(p\)\)/)
  expect(app).toMatch(/const pageLink = \(p: TeamInputOk\) => \{\n\s*if \(teamNow\.current === p\.origin\) \{ setOpened\([^\n]*\); return \}\n\s*if \(teamNow\.current\) \{ inBrowser\(p\.origin \+ p\.entryPath\); return \}\n\s*setLink\(gate\.current\.put\(p\)\)\n\s*\}/)
  // ④ reports itself on screen (the yes counts only a while after), keeps its state per link, and asks again for a rename
  expect(app).toContain('gate.shown(offer.id, Date.now())')
  expect(app).toContain('<LinkAsk key={link.id}')
  // [연결] is off until ④ has been on screen as long as the gate wants
  expect(app).toContain('const on = setTimeout(() => setReady(true), 650)')
  expect(app).toContain('disabled={busy || !ready}')
  expect(app).toMatch(/if \(r\.renamed\) \{ setMoved\(\{ origin: r\.origin, entryPath: o\.entryPath \}\); return \}/)
  // the link comes only from the gate: a fresh yes, or [다시 시도] with the link that yes confirmed (LinkGate.retry)
  expect(app).toMatch(/const o = again \? gate\.retry\(offer\.host\) : gate\.answer\(true, offer\.host, Date\.now\(\)\)\n\s*if \(!o\) return\n[\s\S]{0,160}const r = await checkTeam\(o\.origin, service\.teamDomain[,)]/)
  expect(app.match(/Linking\.(getInitialURL|addEventListener)\(/g)?.length).toBe(2)
})

test('nav-v1: only the current team document can set where Back goes, and only on an app that offers it', async () => {
  const io: TransferIO = { async create() {}, async append() {}, async inspect() { return { size: 0, sha256: '' } }, async share() {}, async remove() {} }
  const heard: unknown[] = []
  const make = (capabilities: readonly string[], nav?: (n: { canGoBack: boolean; home: boolean }) => void) =>
    new MobileReceiver('https://team.example', { ...config, capabilities }, new FileTransfers(io), async () => {}, undefined, undefined, nav)
  const message = (over: object = {}) => JSON.stringify({ v: 1, nonce: config.nonce, generation: 1, id: 'request-nav-1', type: 'nav', canGoBack: false, home: false, ...over })
  const app = make([...MOBILE_CAPABILITIES, NAV_CAPABILITY], n => heard.push(n))
  for (const source of ['https://evil.example/', 'about:blank', 'blob:https://team.example/id']) expect(await app.receive(message(), source)).toBeNull()
  for (const over of [{ nonce: 'b'.repeat(64) }, { generation: 2 }]) expect(await app.receive(message(over), 'https://team.example/rooms')).toBeNull()
  expect(heard).toEqual([])
  expect((await app.receive(message(), 'https://team.example/rooms'))?.ok).toBe(true)
  // home left out: Back leaves the app at the root, as on a page in no tab
  expect((await app.receive(message({ canGoBack: true, home: undefined }), 'https://team.example/rooms/abc'))?.ok).toBe(true)
  expect(heard).toEqual([{ canGoBack: false, home: false }, { canGoBack: true, home: true }])
  // an app config without nav-v1 (or no handler) refuses it; nothing changes
  const older = make([...MOBILE_CAPABILITIES], n => heard.push(n))
  expect((await older.receive(message(), 'https://team.example/rooms'))?.ok).toBe(false)
  expect((await make([...MOBILE_CAPABILITIES, NAV_CAPABILITY]).receive(message(), 'https://team.example/rooms'))?.ok).toBe(false)
  expect(heard).toHaveLength(2)
})

test('nav-v1 in the app: the swipe and Back follow the page, a tapped notification opens through the page, no pull-to-refresh', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, '../../mobile/App.tsx'), 'utf8') as string
  // the swipe follows the page (src/nav.ts swipeGate): on iOS through the EdgeSwipe module with the property kept on,
  // which then sets it again whenever the page says, else through the property
  expect(app).toContain('const gate = swipeGate(pageNav, nativeGate)')
  expect(app).toContain('allowsBackForwardNavigationGestures={gate.prop}')
  expect(app).toContain('edgeSwipe.setEnabled(gate.swipe)')
  expect(app).not.toMatch(/allowsBackForwardNavigationGestures[\s}]|pullToRefreshEnabled/)
  expect(app).toContain('const action = backAction(pageNav, canBack)')
  expect(app).toContain('web.current?.injectJavaScript(openScript(opened.path))')
  expect(app).not.toContain('location.assign')
  expect(app).toMatch(/APPEARANCE_CAPABILITY, NAV_CAPABILITY,/)
  // a new document forgets the old one's word, before its bridge is installed again
  expect(app).toMatch(/void clear\(\)\n\s*\/\/ a new document[^\n]*\n\s*setPageNav\(null\)/)
})

test('google-signin-v1: Google in the auth session, only for the current team document, one at a time; the code back to it', async () => {
  const { GOOGLE_SIGNIN_CAPABILITY, googleSignInReturn, readGoogleSignInReturn } = await import('../../mobile/src/protocol')
  const { googlePhoneReturn } = await import('../../shared/src/api/auth')
  const { PRODUCT } = await import('../../shared/src/product')
  const { readAppLink } = await import('../../mobile/src/team-link')
  const io: TransferIO = { async create() {}, async append() {}, async inspect() { return { size: 0, sha256: '' } }, async share() {}, async remove() {} }
  const code = 'C'.repeat(43)
  let answer: Awaited<ReturnType<NonNullable<ConstructorParameters<typeof MobileReceiver>[11]>>> = { code }
  const asked: string[] = []
  let release = () => {}
  let hold: Promise<void> | null = null
  const session = async (url: string) => { asked.push(url); if (hold) await hold; return answer }
  const make = (capabilities: readonly string[]) => new MobileReceiver('https://team.example', { ...config, capabilities }, new FileTransfers(io), async () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, session)
  const google = 'https://accounts.google.com/o/oauth2/v2/auth?state=s1'
  const message = (over: object = {}) => JSON.stringify({ v: 1, nonce: config.nonce, generation: 1, id: 'request-google-1', type: 'google-signin', url: google, ...over })
  // a build without the capability refuses
  expect((await make([...MOBILE_CAPABILITIES]).receive(message(), 'https://team.example/login'))?.ok).toBe(false)
  const app = make([...MOBILE_CAPABILITIES, GOOGLE_SIGNIN_CAPABILITY])
  // another origin, another document, another address than Google's: nothing opens
  expect(await app.receive(message(), 'https://evil.example/login')).toBeNull()
  expect(await app.receive(message({ nonce: 'b'.repeat(64) }), 'https://team.example/login')).toBeNull()
  expect(await app.receive(message({ url: 'https://evil.example/o/oauth2/v2/auth' }), 'https://team.example/login')).toBeNull()
  expect(asked).toEqual([])
  expect(await app.receive(message(), 'https://team.example/login')).toMatchObject({ ok: true, googleCode: code })
  answer = { error: 'not_connected' }
  expect(await app.receive(message(), 'https://team.example/login')).toMatchObject({ ok: true, googleError: 'not_connected' })
  answer = null
  const closed = await app.receive(message(), 'https://team.example/login')
  expect(closed?.ok).toBe(true)
  expect(closed?.googleCode).toBeUndefined()
  // a code of the wrong shape never reaches the page
  answer = { code: 'short' }
  expect((await app.receive(message(), 'https://team.example/login'))?.googleCode).toBeUndefined()
  // one auth session at a time
  answer = { code }
  hold = new Promise<void>((r) => { release = r })
  const first = app.receive(message(), 'https://team.example/login')
  expect((await app.receive(message({ id: 'request-google-2' }), 'https://team.example/login'))?.ok).toBe(false)
  release(); hold = null
  expect((await first)?.googleCode).toBe(code)
  // the page that asked went away meanwhile: the code is not handed to the next one
  hold = new Promise<void>((r) => { release = r })
  const late = app.receive(message(), 'https://team.example/login')
  await app.disable()
  release(); hold = null
  expect(await late).toBeNull()

  // the return address: the server's (shared) and the app's are the same; only it, with one key, is read
  expect(googleSignInReturn('trina-ax')).toBe(googlePhoneReturn('trina-ax'))
  expect(readGoogleSignInReturn(`trina-ax://google-signin#code=${code}`, 'trina-ax')).toEqual({ code })
  expect(readGoogleSignInReturn('trina-ax://google-signin#error=account_off', 'trina-ax')).toEqual({ error: 'account_off' })
  for (const u of [`trina-ax://google-signin?code=${code}`, `trina-ax://google-signin#code=${code}&x=1`, 'trina-ax://google-signin#code=short', 'trina-ax://google-signin#error=whatever',
    `trina-ax://open#code=${code}`, `evil://google-signin#code=${code}`, `https://team.example/#code=${code}`, null])
    expect(readGoogleSignInReturn(u, 'trina-ax')).toBeNull()
  // the app's own link handler never reads it (not `open`, and a fragment)
  expect(readAppLink(`trina-ax://google-signin#code=${code}`, { teamDomain: 'trina.app', loopbackHttp: false, scheme: 'trina-ax', universal: true })).toBeNull()
  // the Trina phone app's scheme is the server's (the server redirects to PRODUCT.linkScheme)
  const fs = await import('node:fs')
  const { join } = await import('node:path')
  expect(JSON.parse(fs.readFileSync(join(import.meta.dir, '../../editions/trina/branding/mobile.json'), 'utf8')).scheme).toBe(PRODUCT.linkScheme)
  // the app offers it and waits for its own scheme's return address
  const appSource = fs.readFileSync(join(import.meta.dir, '../../mobile/App.tsx'), 'utf8')
  expect(appSource).toContain('CHANGE_TEAM_CAPABILITY, GOOGLE_SIGNIN_CAPABILITY,')
  expect(appSource).toContain('WebBrowser.openAuthSessionAsync(url, googleSignInReturn(product.scheme))')
})
