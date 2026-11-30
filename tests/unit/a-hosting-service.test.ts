// The hosting service's console as a team server reaches it for Sign in with Google (server/src/auth/hosting-service.ts):
// where the console is (MYCEL_GOOGLE_DRIVE_BROKER_URL, a hosted server's default, a self-installed server's default and
// its own address to register), the contract's origin rule, the shared protocol's start body (still the control plane's),
// and `admin.js google-broker-key` (the relay public key and the address, never the private key). Google Drive and the
// Google apps never use the console (docs/decisions/20261130-google-broker-removed.md): c-google-own-app.test.ts.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { makeCApp, type CApp } from '../lib/c-app'
import { brokerOrigin, googleBrokerKey, isBrokerToken, registerAtConsole, selfInstalledDefault } from '../../server/src/auth/hosting-service'
import { loadOrCreateKey } from '../../server/src/relay-client/registration'
import { DRIVE_BROKER_LOCALES, DRIVE_BROKER_PATHS, brokerSelfOrigin, parseDriveBrokerAuthorization, parseDriveBrokerRegister, parseDriveBrokerStart } from '../../shared/src/cloud-protocol/drive-broker'
import { SERVICE_HOSTS } from '../../shared/src/service-hosts'

let a: CApp, i = 0
beforeEach(async () => { a = await makeCApp('hosting-service-' + ++i) })
afterEach(async () => { await a?.close() })
const selfInstalled = () => {
  ;(a.ctx.config as any).deployment = 'self'
  ;(a.ctx.config as any).tunnel = { host: 'office.example.test', allowFrom: [], countries: [] }
}

test('the console: the variable, or on a hosted server the edition\'s console; off when empty or "off"; https or this machine only', () => {
  expect(brokerOrigin({}, true)).toBe(`https://${SERVICE_HOSTS.accountHost}`)
  expect(brokerOrigin({ NODE_ENV: 'test' }, true)).toBeNull() // a test app never calls the real hosting service
  expect(brokerOrigin({}, false)).toBeNull()
  for (const v of ['', ' ', 'off']) expect(brokerOrigin({ MYCEL_GOOGLE_DRIVE_BROKER_URL: v }, true)).toBeNull()
  expect(brokerOrigin({ MYCEL_GOOGLE_DRIVE_BROKER_URL: 'https://account.trina.app' })).toBe('https://account.trina.app')
  expect(brokerOrigin({ MYCEL_GOOGLE_DRIVE_BROKER_URL: 'http://127.0.0.1:47900' })).toBe('http://127.0.0.1:47900')
  for (const bad of ['http://evil.test', 'https://u:p@cp.test', 'https://cp.test/x', 'https://cp.test/?a=1', 'ftp://cp.test', 'not a url'])
    expect(brokerOrigin({ MYCEL_GOOGLE_DRIVE_BROKER_URL: bad })).toBeNull()
  // a sealed token of the retired data broker is recognized (and never sent to Google)
  expect(isBrokerToken('ev1.k.abc')).toBe(true)
  expect(isBrokerToken('1//google-refresh')).toBe(false)
})

test('a self-installed server with a public address defaults to the hosting service and registers itself (no variable)', () => {
  const console_ = `https://${SERVICE_HOSTS.accountHost}`
  selfInstalled(); (a.ctx.config as any).mode = 'production'
  expect(selfInstalledDefault(a.ctx, {})).toEqual({ origin: console_, selfOrigin: 'https://office.example.test' })
  // an operator's variable wins (no self-registration then), also empty or "off"
  for (const v of ['', ' ', 'off', 'https://account.console.test']) expect(selfInstalledDefault(a.ctx, { MYCEL_GOOGLE_DRIVE_BROKER_URL: v })).toBeNull()
  // never under NODE_ENV=test, in dev, without a public address, or with an address that is not a DNS name on 443
  expect(selfInstalledDefault(a.ctx, { NODE_ENV: 'test' })).toBeNull()
  ;(a.ctx.config as any).mode = 'dev'
  expect(selfInstalledDefault(a.ctx, {})).toBeNull()
  ;(a.ctx.config as any).mode = 'production'; (a.ctx.config as any).office = true
  expect(selfInstalledDefault(a.ctx, {})?.selfOrigin).toBe('https://office.example.test') // an office Mac with a public address too
  ;(a.ctx.config as any).office = false
  for (const host of ['', '10.0.0.5', 'office.example.test:8443', 'localhost']) {
    ;(a.ctx.config as any).tunnel = host ? { host, allowFrom: [], countries: [] } : null
    expect(selfInstalledDefault(a.ctx, {})).toBeNull()
  }
  ;(a.ctx.config as any).tunnel = { host: 'Office.Example.Test', allowFrom: [], countries: [] }
  expect(selfInstalledDefault(a.ctx, {})?.selfOrigin).toBe('https://office.example.test')
  // a hosted server never registers itself
  ;(a.ctx.config as any).deployment = 'hosted'
  expect(selfInstalledDefault(a.ctx, {})).toBeNull()
  // the contract's origin rule
  expect(brokerSelfOrigin('https://a.example.com')).toBe('https://a.example.com')
  for (const bad of ['http://a.example.com', 'https://a.example.com:8443', 'https://a.example.com/x', 'https://u@a.example.com', 'https://1.2.3.4', 'https://[::1]', 'https://a.example.com.', 'https://localhost', 'https://A.example.com', 'https://a.example.com?x'])
    expect(brokerSelfOrigin(bad)).toBeNull()
  expect(parseDriveBrokerRegister({ v: 1, origin: 'https://a.example.com', extra: 1 })).toBeNull()
})

test('register: one signed call to the console\'s register address with this server\'s own address; any refusal is false', async () => {
  const id = loadOrCreateKey(a.ctx.config.dataDir)
  const calls: { url: string; body: string; auth: string | null }[] = []
  let answer: Response = Response.json({ ok: true })
  const fetcher = async (url: string, init: RequestInit) => { calls.push({ url, body: String(init.body), auth: new Headers(init.headers).get('authorization') }); return answer.clone() }
  const o = { origin: 'https://account.console.test', identity: () => ({ key: id.key, publicKey: id.publicKey }), selfOrigin: 'https://office.example.test' }
  expect(await registerAtConsole(o, fetcher)).toBe(true)
  expect(calls).toHaveLength(1)
  expect(calls[0]!.url).toBe(`https://account.console.test${DRIVE_BROKER_PATHS.register}`)
  expect(JSON.parse(calls[0]!.body)).toEqual({ v: 1, origin: 'https://office.example.test' })
  expect(parseDriveBrokerAuthorization(calls[0]!.auth)?.key).toBe(id.publicKey)
  for (const r of [Response.json({ ok: false }), Response.json({ error: { code: 'not_configured' } }, { status: 503 }), new Response('not found', { status: 404 }), new Response('<html>', { status: 200 })]) {
    answer = r
    expect(await registerAtConsole(o, fetcher)).toBe(false)
  }
  expect(await registerAtConsole(o, async () => { throw new Error('offline') })).toBe(false)
  // no own address (a hosted server, an operator's variable): never asked
  const n = calls.length
  expect(await registerAtConsole({ ...o, selfOrigin: undefined }, fetcher)).toBe(false)
  expect(calls).toHaveLength(n)
  // only `register` is left of the data broker's calls: start, redeem, refresh, revoke and status are retired
  expect(calls.every((c) => c.url.endsWith('/register'))).toBe(true)
})

test('the shared start body (still read by the control plane) takes a language only as one of the six product languages', () => {
  const base = { v: 1, purpose: 'personal', returnState: 'a'.repeat(43), codeChallenge: 'b'.repeat(43) }
  expect(parseDriveBrokerStart(base)).toEqual(base as any)
  for (const locale of DRIVE_BROKER_LOCALES) expect(parseDriveBrokerStart({ ...base, locale })).toEqual({ ...base, locale } as any)
  for (const locale of ['de', 'ko-KR', 'KO', '', null, 3]) expect(parseDriveBrokerStart({ ...base, locale })).toBeNull()
  expect(parseDriveBrokerStart({ ...base, app: 'gmail', locale: 'ja' })).toEqual({ ...base, app: 'gmail', locale: 'ja' } as any)
  expect(parseDriveBrokerStart({ ...base, lang: 'ko' })).toBeNull()
})

test('admin.js google-broker-key prints the relay public key and the address, plain or JSON, never the private key; never makes a key', () => {
  const base = path.join(a.ctx.config.dataDir, 'cli')
  const dataDir = path.join(base, 'data'), teamRoot = path.join(base, 'team')
  fs.mkdirSync(teamRoot, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
  const run = (cfg: Record<string, unknown>, ...args: string[]) => {
    const cfgFile = path.join(base, 'server.json')
    fs.writeFileSync(cfgFile, JSON.stringify({ mode: 'dev', dataDir, teamRoot, ...cfg }))
    const p = Bun.spawnSync([process.execPath, path.resolve(import.meta.dir, '../../server/src/system/cli.ts'), 'google-broker-key', ...args], { env: { ...process.env, MYCEL_CONFIG: cfgFile, MYCEL_MODE: 'dev' } })
    return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }
  }
  // before the server made its key: "start the server first", and no key file left behind (a root run must not
  // leave one the server account cannot read)
  const keyFile = path.join(dataDir, 'relay', 'team-key.pem')
  const early = run({ tunnel: { host: 'office.example.test' } })
  expect(early.code).toBe(1)
  expect(early.err).toContain('start the server first')
  const earlyJson = run({ tunnel: { host: 'office.example.test' } }, '--json')
  expect(earlyJson.code).toBe(1)
  expect(JSON.parse(earlyJson.out)).toMatchObject({ error: 'no_key', address: 'https://office.example.test' })
  expect(fs.existsSync(keyFile)).toBe(false)
  expect(googleBrokerKey(dataDir, null)).toEqual({ publicKey: null, address: null })
  // the server made it on start
  const made = loadOrCreateKey(dataDir).publicKey
  const j = run({ tunnel: { host: 'office.example.test' } }, '--json')
  expect(j.code).toBe(0)
  const answer = JSON.parse(j.out)
  expect(Object.keys(answer).sort()).toEqual(['address', 'publicKey'])
  expect(answer).toEqual({ publicKey: made, address: 'https://office.example.test' })
  const plain = run({ tunnel: { host: 'office.example.test' } })
  expect(plain.code).toBe(0)
  expect(plain.out).toContain(`public key: ${answer.publicKey}`)
  expect(plain.out).toContain('address:    https://office.example.test')
  const none = run({})
  expect(none.out).toContain('not set')
  expect(JSON.parse(run({}, '--json').out)).toEqual({ publicKey: answer.publicKey, address: null })
  // never the private key, in any form
  const pem = fs.readFileSync(keyFile, 'utf8')
  const body = pem.split('\n').filter((l) => l && !l.startsWith('-----')).join('')
  for (const r of [early, earlyJson, j, plain, none]) {
    expect(r.out + r.err).not.toContain('PRIVATE')
    expect(r.out + r.err).not.toContain(body)
  }
}, 60_000)
