// Component A: the first-run setup token is valid 48 hours (CASA 1.1.2, auth/accounts.ts refreshSetupToken): an older
// one is replaced in the server's file and the installer's copy, and the old one no longer sets the team up.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { envSetupTokens, refreshSetupToken, SETUP_TOKEN_TTL_MS } from '../../server/src/auth/accounts'
import { rotateSetupToken } from '../../server/src/system/cloud-admin'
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
      envSetupTokens.add(g.ctx.config)
      fs.writeFileSync(path.join(g.ctx.config.dataDir, 'setup-token'), 'other-file-token-0123456789abcdef\n', { mode: 0o600 })
      refreshSetupToken(g.ctx, Date.now() + 10 * SETUP_TOKEN_TTL_MS)
      expect(g.ctx.config.setupToken).toBe('env-token-0123456789abcdefghij')
    } finally { await g.close() }
  })

  test('a hosted server: the token from enrollment is refused 48 hours after it was written, also when the server slept through the rotation; a rotation while it runs takes over at once', async () => {
    const g = await harness('setup-token-hosted', { setupToken: null })
    try {
      const file = path.join(g.ctx.config.dataDir, 'setup-token')
      const enrolled = 'enroll-token-0123456789abcdefghij'
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, enrolled + '\n', { mode: 0o600 })
      // the service rotated while the server ran: the server answers the new one, not the one it read at start
      const rotated = rotateSetupToken(g.ctx.db, g.ctx.config.dataDir).setupToken
      const setup = (token: string) => g.client().try('POST', '/api/setup', { setupToken: token, teamName: 'Acme', locale: 'en', owner: { username: 'olga', name: 'Olga', password: OWNER_PW } })
      expect((await setup(enrolled)).status).toBe(403)
      // 49 hours later (asleep, no rotation by the service): the rotated token is refused too
      const past = (Date.now() - SETUP_TOKEN_TTL_MS - 3600_000) / 1000
      fs.utimesSync(file, past, past)
      expect((await setup(rotated)).status).toBe(403)
      expect(g.ctx.config.setupToken).not.toBe(rotated)
      // a fresh rotation by the service works again
      const again = rotateSetupToken(g.ctx.db, g.ctx.config.dataDir).setupToken
      expect((await setup(again)).status).toBe(201)
    } finally { await g.close() }
  })
})
