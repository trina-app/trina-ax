// The dev proxy route and the Local Claude Code routes over real HTTP (routes/dev-agent.ts,
// docs/decisions/20261208-dev-mode-local-claude.md): the session alone is not enough (a dev token is needed), a token
// alone is not enough (the session is needed), another person's session gets nothing with someone's token, a server
// turn's mpx_ token never works there, and a turn's events, asks and answers are its owner's only.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { DEV_TOKEN_HEADER } from '@mycel/shared/api'
import { jsonBody, makeCApp, type CApp } from '../lib/c-app'
import { getChatRuntime } from '../../server/src/chat/runtime'
import { issueDevToken, issueProxyToken } from '../../server/src/proxy/model-proxy'
import { DevAgentRun } from '../../server/src/chat/dev-agent'
import { setEnginesEnabled } from '../../server/src/admin/settings'

let a: CApp
let chat: string, turn: string, token: string, mpx: string
let run: DevAgentRun
beforeAll(async () => {
  a = await makeCApp('sec-dev-proxy')
  setEnginesEnabled(a.ctx.db, { 'local-claude': true })
  chat = a.chat('alice')
  turn = a.turn('alice', chat)
  token = issueDevToken(a.ctx.db, turn, 'alice', { ttlMs: 60_000, credentialId: 'cred-x' })
  mpx = issueProxyToken(a.ctx.db, turn, 'alice', { credentialId: 'cred-x', family: 'anthropic' })
  run = new DevAgentRun({ db: a.ctx.db, chatId: chat, userId: 'alice', turnId: turn, onLines: () => {}, showAsk: () => 's1', updateAsk: () => {}, waiting: () => {}, redact: (s) => s, askPollMs: 20 }, 'ask')
  // alice's turn runs as Local Claude Code (the runtime's view of it)
  const rt = getChatRuntime(a.ctx)
  const exec = { spec: { userId: 'alice', chatId: chat }, devAgent: run, status: 'running', stopReason: null }
  rt.execFor = ((id: string) => (id === turn ? exec : undefined)) as typeof rt.execFor
})
afterAll(async () => { await a?.close() })

const MODEL_BODY = JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] })
const proxyCall = (o: { as?: 'alice' | 'bob'; tok?: string | null }) => a.req('/api/dev-proxy/v1/messages', {
  method: 'POST', body: MODEL_BODY, ...(o.as ? { as: o.as } : {}), headers: { 'content-type': 'application/json', ...(o.tok ? { [DEV_TOKEN_HEADER]: o.tok } : {}) },
})

describe('the dev proxy route', () => {
  test('no session: 401, even with the right token', async () => {
    expect((await proxyCall({ tok: token })).status).toBe(401)
  })
  test('the owner\'s session without a token: 401', async () => {
    const r = await proxyCall({ as: 'alice' })
    expect(r.status).toBe(401)
    expect((await r.json()).error.message).toBe('missing dev token')
  })
  test('another person\'s session with the owner\'s token: 403', async () => {
    expect((await proxyCall({ as: 'bob', tok: token })).status).toBe(403)
  })
  test('a server turn\'s mpx_ token: 403', async () => {
    expect((await proxyCall({ as: 'alice', tok: mpx })).status).toBe(403)
  })
  test('without the CSRF header: refused before anything', async () => {
    const r = await a.req('/api/dev-proxy/v1/messages', { method: 'POST', as: 'alice', csrf: false, body: MODEL_BODY, headers: { [DEV_TOKEN_HEADER]: token } })
    expect(r.status).toBe(403)
  })
})

describe('a turn\'s events, asks and answers are its owner\'s', () => {
  test('another person: the same 404 for events, ask and answer', async () => {
    expect((await a.req(`/api/dev-agent/turns/${turn}/events`, { ...jsonBody({ seq: 0, lines: [] }), as: 'bob' })).status).toBe(404)
    expect((await a.req(`/api/dev-agent/turns/${turn}/ask`, { ...jsonBody({ askId: 'x1', tool: 'Bash', input: { command: 'ls' } }), as: 'bob' })).status).toBe(404)
    expect((await a.req(`/api/dev-agent/turns/${turn}/asks/x1/answer`, { ...jsonBody({ allow: true }), as: 'bob' })).status).toBe(404)
    expect((await a.req(`/api/dev-agent/turns/${turn}/token`, { method: 'POST', as: 'bob' })).status).toBe(404)
  })
  test('the engine switched off: every route refuses, the owner\'s too', async () => {
    setEnginesEnabled(a.ctx.db, { 'local-claude': false })
    try {
      expect((await a.req(`/api/dev-agent/turns/${turn}/events`, { ...jsonBody({ seq: 0, lines: [] }), as: 'alice' })).status).toBe(404)
      expect((await a.req(`/api/dev-agent/turns/${turn}/token`, { method: 'POST', as: 'alice' })).status).toBe(404)
      expect((await proxyCall({ as: 'alice', tok: token })).status).toBe(401)
    } finally { setEnginesEnabled(a.ctx.db, { 'local-claude': true }) }
  })
  test('the owner: events in order, an ask answered on the card', async () => {
    const ev = await a.json(`/api/dev-agent/turns/${turn}/events`, { ...jsonBody({ seq: 0, lines: [] }), as: 'alice' })
    expect(ev).toMatchObject({ status: 200, body: { accepted: true, next: 1 } })
    expect((await a.req(`/api/dev-agent/turns/${turn}/events`, { ...jsonBody({ seq: 5, lines: [] }), as: 'alice' })).status).toBe(409)
    const first = await a.json(`/api/dev-agent/turns/${turn}/ask`, { ...jsonBody({ askId: 'x1', tool: 'Bash', input: { command: 'ls' } }), as: 'alice' })
    expect(first.body).toEqual({ behavior: 'pending' })
    expect((await a.req(`/api/dev-agent/turns/${turn}/asks/x1/answer`, { ...jsonBody({ allow: true }), as: 'alice' })).status).toBe(204)
    const again = await a.json(`/api/dev-agent/turns/${turn}/ask`, { ...jsonBody({ askId: 'x1', tool: 'Bash', input: { command: 'ls' } }), as: 'alice' })
    expect(again.body).toEqual({ behavior: 'allow' })
  })
  test('the chat\'s mode: the owner only; full access only with the second confirm', async () => {
    expect((await a.req(`/api/chats/${chat}/dev-agent`, { as: 'bob' })).status).toBe(404)
    expect((await a.json(`/api/chats/${chat}/dev-agent`, { as: 'alice' })).body).toEqual({ mode: 'ask', always: [] })
    expect((await a.req(`/api/chats/${chat}/dev-agent`, { ...jsonBody({ mode: 'full' }, 'PUT'), as: 'alice' })).status).toBe(400)
    expect((await a.req(`/api/chats/${chat}/dev-agent`, { ...jsonBody({ mode: 'auto-edit' }, 'PUT'), as: 'bob' })).status).toBe(404)
    expect((await a.json(`/api/chats/${chat}/dev-agent`, { ...jsonBody({ mode: 'full', confirmFull: true }, 'PUT'), as: 'alice' })).body).toEqual({ mode: 'full', always: [] })
  })
})
