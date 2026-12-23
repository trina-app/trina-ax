// Integration: the whole server (real sessions from A, the realtime hub from B, every route module) behind the relay
// (F). Setup and sign-in over the team address, then GET /api/ws as a relay stream: the hub authenticates the
// relayed socket with the session cookie and Origin like a direct upgrade, sends hello and later events; and
// /api/chrome/ws reaches the Chrome links (Trina AX in Chrome), not the hub.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { CHROME_WS_PATH, CHROME_WS_PROTOCOL, CSRF_HEADER, WS_PROTOCOL } from '@mycel/shared/api'
import { buildApp } from '../../server/src/app'
import type { AppConfig } from '../../server/src/app-config'
import { createContext, type AppContext } from '../../server/src/context'
import { mfaOffForTests } from '../../server/src/auth/mfa'
import { mintCode, redeemCode } from '../../server/src/chrome/store'
import { openDb } from '../../server/src/db'
import { silentLogger } from '../../server/src/log'
import { egressOf } from '../../server/src/tools/egress'
import { F_WORK, startRelay, teamUrl, until, type InProcessRelay } from '../lib/f-relay'

const PORT = 19169
const TEAM = 'itest'
const SETUP_TOKEN = 'integration-setup-token-0123456789'
const PASSWORD = 'quiet-River-glass-42'
let R: InProcessRelay
let ctx: AppContext
const origin = `http://${TEAM}.localhost:${PORT}`
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'

beforeAll(async () => {
  R = await startRelay(PORT)
  const dir = path.join(F_WORK, 'i-relay')
  fs.rmSync(dir, { recursive: true, force: true })
  const config: AppConfig = {
    mode: 'dev', configFile: null, listen: { host: '127.0.0.1', port: 0 }, tls: null, publicOrigins: [],
    teamRoot: path.join(dir, 'team'), dataDir: path.join(dir, 'data'), logDir: null, logLevel: 'error',
    engine: { authMode: 'local-login' }, relay: { url: R.ws, teamName: TEAM }, update: { channel: 'stable', feedUrl: null },
    validateResponses: true, setupToken: SETUP_TOKEN,
  }
  fs.mkdirSync(config.dataDir, { recursive: true })
  fs.mkdirSync(config.teamRoot, { recursive: true })
  ctx = createContext({ config, db: openDb(path.join(config.dataDir, 'app.db')), log: silentLogger })
  mfaOffForTests.add(ctx) // the owner signs in with a password only here (auth/mfa.ts is tested in a-admin-mfa)
  await buildApp(ctx)
  await until(() => ctx.services.relay?.status().state === 'connected', 10_000, 'relay connected')
})
afterAll(async () => {
  await ctx?.close()
  await R?.stop()
})

const post = (p: string, body: unknown, cookie = '') => fetch(teamUrl(PORT, TEAM, p), {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1', origin, ...(cookie ? { cookie } : {}) },
})

function openWs(cookie: string, o: { origin?: string; windowId?: string } = {}) {
  const ws = new WebSocket(teamUrl(PORT, TEAM, `/api/ws?windowId=${o.windowId ?? 'win-relay-1'}`).replace('http', 'ws'), {
    headers: { cookie, origin: o.origin ?? origin }, protocols: [WS_PROTOCOL],
  } as unknown as string[])
  const frames: { type: string; data?: unknown }[] = []
  let closed: { code: number; reason: string } | null = null
  ws.onmessage = (e) => frames.push(JSON.parse(String(e.data)))
  ws.onclose = (e) => { closed = { code: e.code, reason: e.reason } }
  return { ws, frames, closed: () => closed }
}

test('setup and sign-in over the team address; the session works over the relay', async () => {
  const setup = await post('/api/setup', { setupToken: SETUP_TOKEN, teamName: 'Integration', locale: 'en', owner: { username: 'olive', name: 'Olive Owner', password: PASSWORD } })
  expect(setup.status).toBe(201)
  const login = await post('/api/auth/login', { username: 'olive', password: PASSWORD })
  expect(login.status).toBe(200)
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!
  // http team address: the dev cookie name (https addresses use __Host-sid)
  expect(cookie).toStartWith('mycel-dev-sid=')
  const me = await fetch(teamUrl(PORT, TEAM, '/api/me'), { headers: { cookie } })
  expect(me.status).toBe(200)
  expect(((await me.json()) as { user: { id: string } }).user.id).toBe('olive')

  // relayed WebSocket: hello from B's hub, then the person's events (a chat created over the relay)
  const s = openWs(cookie)
  await until(() => s.frames.some((f) => f.type === 'hello'), 5000, 'hello over the relay')
  const chat = await post('/api/chats', {}, cookie)
  expect(chat.status).toBe(201)
  const id = ((await chat.json()) as { id: string }).id
  await until(() => s.frames.some((f) => f.type === 'chat.updated' && (f.data as { chatId: string }).chatId === id), 5000, 'chat.updated over the relay')
  s.ws.close()

  // another site's Origin is refused by the hub (4403), and no session at all gets 4401
  const foreign = openWs(cookie, { origin: 'http://evil.localhost:1234', windowId: 'win-relay-2' })
  await until(() => foreign.closed(), 5000, 'foreign origin closed')
  expect(foreign.closed()!.code).toBe(4403)
  const anon = openWs('', { windowId: 'win-relay-3' })
  await until(() => anon.closed(), 5000, 'anonymous closed')
  expect(anon.closed()!.code).toBe(4401)
})

// Trina AX in Chrome on a team reached through the relay (every Trina Cloud team): its socket reaches the Chrome links
// (chrome/links.ts), not the realtime hub. Until 2026-12-23 the hub took every relayed WebSocket and closed the
// extension's 4400 (no windowId), so the extension retried for ever and never got hello.
function openChrome(o: { origin?: string } = {}) {
  const ws = new WebSocket(teamUrl(PORT, TEAM, CHROME_WS_PATH).replace('http', 'ws'), {
    headers: { origin: o.origin ?? EXT }, protocols: [CHROME_WS_PROTOCOL],
  } as unknown as string[])
  const frames: { type: string; [k: string]: unknown }[] = []
  let closed: { code: number; reason: string } | null = null
  let opened = false
  ws.onopen = () => { opened = true }
  ws.onmessage = (e) => frames.push(JSON.parse(String(e.data)))
  ws.onclose = (e) => { closed = { code: e.code, reason: e.reason } }
  return { ws, frames, closed: () => closed, opened: () => opened }
}

test('Trina AX in Chrome over the relay: hello for a live link, 4401 for an unknown token, a website origin refused', async () => {
  const verifier = crypto.randomBytes(32).toString('base64url')
  const { code } = mintCode(ctx.db, 'olive', crypto.createHash('sha256').update(verifier).digest('base64url'))
  const got = redeemCode(ctx.db, { code, verifier, label: 'Chrome on Windows', version: '0.20.2' })
  if (!got || got === 'full') throw new Error('no link')

  const live = openChrome()
  await until(() => live.opened() || live.closed(), 5000, 'chrome socket open')
  expect(live.ws.protocol).toBe(CHROME_WS_PROTOCOL)
  live.ws.send(JSON.stringify({ type: 'auth', token: got.token, version: '0.20.2' }))
  const hello = await until(() => live.frames.find((f) => f.type === 'hello'), 5000, 'chrome hello over the relay')
  expect(hello).toMatchObject({ linkId: got.link.id, user: { username: 'olive' }, team: { name: 'Integration' } })
  live.ws.send(JSON.stringify({ type: 'ping', t: 1 }))
  await until(() => live.frames.some((f) => f.type === 'pong'), 5000, 'chrome pong over the relay')
  live.ws.close()

  const bogus = openChrome()
  await until(() => bogus.opened() || bogus.closed(), 5000, 'bogus socket open')
  bogus.ws.send(JSON.stringify({ type: 'auth', token: crypto.randomBytes(32).toString('base64url'), version: '0.20.2' }))
  await until(() => bogus.closed(), 5000, 'bogus closed')
  expect(bogus.closed()).toEqual({ code: 4401, reason: 'unknown link' })

  // a web page cannot open it (the route's own Origin check): a failed handshake, as on a direct connection
  const page = openChrome({ origin: 'http://evil.localhost:1234' })
  await until(() => page.closed(), 5000, 'page refused')
  expect(page.opened()).toBe(false)
})

test("the relay tells the team server the address it connected from; web_fetch then knows the office's exit address", () => {
  expect(egressOf(ctx)).toEqual({ known: true, ips: ['127.0.0.1'] })
})
