// Component A: the first-run setup token is valid 48 hours (CASA 1.1.2, auth/accounts.ts refreshSetupToken): an older
// one is replaced in the server's file and the installer's copy, and the old one no longer sets the team up.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { refreshSetupToken, SETUP_TOKEN_TTL_MS } from '../../server/src/auth/accounts'
import { resolveLayout } from '../../server/src/system/layout'
import { harness, OWNER_PW, type Harness } from './a-lib'

describe('setup token lifetime', () => {
  let h: Harness
  let file = ''
  let code = ''
  const OLD = 'old-setup-token-0123456789abcdef'
  beforeAll(async () => {
    h = await harness('setup-token-ttl', { setupToken: OLD })
    file = path.join(h.ctx.config.dataDir, 'setup-token')
    code = path.join(resolveLayout(h.ctx.config).setupDir, 'code')
    fs.writeFileSync(file, OLD + '\n', { mode: 0o600 })
    fs.mkdirSync(path.dirname(code), { recursive: true })
    fs.writeFileSync(code, OLD + '\n', { mode: 0o640 })
  })
  afterAll(() => h.close())

  test('a token younger than 48 hours stays', () => {
    refreshSetupToken(h.ctx)
    expect(h.ctx.config.setupToken).toBe(OLD)
  })

  test('an older one is replaced everywhere; the old one is refused', async () => {
    const past = (Date.now() - SETUP_TOKEN_TTL_MS - 60_000) / 1000
    fs.utimesSync(file, past, past)
    const old = await h.client().try('POST', '/api/setup', { setupToken: OLD, teamName: 'Acme', locale: 'en', owner: { username: 'olga', name: 'Olga', password: OWNER_PW } })
    expect(old.status).toBe(403)
    const fresh = h.ctx.config.setupToken!
    expect(fresh).not.toBe(OLD)
    expect(fs.readFileSync(file, 'utf8').trim()).toBe(fresh)
    expect(fs.readFileSync(code, 'utf8').trim()).toBe(fresh)
    expect(fs.statSync(file).mode & 0o077).toBe(0)
    const ok = await h.client().try('POST', '/api/setup', { setupToken: fresh, teamName: 'Acme', locale: 'en', owner: { username: 'olga', name: 'Olga', password: OWNER_PW } })
    expect(ok.status).toBe(201)
  })

  test('a token from the environment (no file of the server\'s) is the operator\'s and left alone', async () => {
    const g = await harness('setup-token-env', { setupToken: 'env-token-0123456789abcdefghij' })
    try {
      refreshSetupToken(g.ctx, Date.now() + 10 * SETUP_TOKEN_TTL_MS)
      expect(g.ctx.config.setupToken).toBe('env-token-0123456789abcdefghij')
    } finally { await g.close() }
  })
})
