import { describe, expect, test } from 'bun:test'
import type { AppContext } from '../../server/src/context'
import { coversTeam, teamHosts } from '../../server/src/chrome/team-hosts'
import { keepUrl } from '../../server/src/chrome/history'

const context = (config: Partial<AppContext['config']> = {}) => ({ config }) as AppContext
const open = ['shop.trina.app', 'SHOP.TRINA.APP', 'shop.trina.app.']
const blocked = ['trina.app', 'www.trina.app', 'acme.trina.app', 'account.trina.app', 'cp.trina.app', 'relay.trina.app', 'status.trina.app', 'www.shop.trina.app', 'a.shop.trina.app', 'xshop.trina.app', 'shop.acme.trina.app']

describe('server public shop exception', () => {
  test('coversTeam permits only the exact shop and keeps the parent blocked', () => {
    const ctx = context()
    expect(teamHosts(ctx)).toEqual(['trina.app'])
    for (const host of open) expect(coversTeam(ctx, host)).toBe(false)
    for (const host of blocked) expect(coversTeam(ctx, host)).toBe(true)
    for (const host of ['shop.trina.app.evil.example', 'xshop.trina.app.evil.example']) expect(coversTeam(ctx, host)).toBe(false)
  })

  test('keepUrl retains the shop and ordinary external hosts, with paths', () => {
    for (const host of [...open, 'shop.trina.app.evil.example', 'xshop.trina.app.evil.example']) {
      for (const path of ['/', '/products/item']) {
        const raw = `https://${host}${path}`
        expect(keepUrl(raw, teamHosts(context()))).toBe(new URL(raw).toString())
      }
    }
    for (const host of blocked) expect(keepUrl(`https://${host}/`, teamHosts(context()))).toBeNull()
  })

  test('configured and linked team shop addresses still block it', () => {
    const configs: Partial<AppContext['config']>[] = [
      { publicOrigins: ['https://shop.trina.app'] },
      { allowedHosts: ['shop.trina.app'] },
      { tunnel: { host: 'shop.trina.app' } as NonNullable<AppContext['config']['tunnel']> },
      { tailnet: { host: 'shop.trina.app' } as NonNullable<AppContext['config']['tailnet']> },
    ]
    for (const config of configs) {
      const ctx = context(config)
      for (const host of open) {
        expect(coversTeam(ctx, host)).toBe(true)
        expect(keepUrl(`https://${host}/`, teamHosts(ctx))).toBeNull()
      }
    }
    const ctx = context()
    expect(coversTeam(ctx, 'shop.trina.app', ['https://shop.trina.app'])).toBe(true)
    expect(keepUrl('https://shop.trina.app/', teamHosts(ctx, ['https://shop.trina.app']))).toBeNull()
  })
})
