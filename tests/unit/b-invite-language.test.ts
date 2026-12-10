// The invite's language (launch walk P8: a teammate who reads Korean opened an English team): the invite details say the
// inviter's language (their own pick, else the team's), only while the link works, and the new account keeps the
// language the join page sends (web/src/i18n joinPageLocale picks it on the page).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'

const PW = 'tulip meadow 2026'
let h: Harness
let owner: Client
let ip = 0
const visitor = () => h.client({ ip: `10.9.0.${++ip}` })

beforeAll(async () => {
  h = await harness('invite-language')
  // the team's language is Korean (withOwner sets up with locale 'ko')
  owner = await withOwner(h)
})
afterAll(async () => { await h.close() })

describe('the invite language', () => {
  test('an inviter with no pick of their own: the team language', async () => {
    const inv = await owner.call('POST', '/api/admin/invites', {})
    expect(await visitor().call('GET', `/api/invites/${inv.token}`)).toMatchObject({ valid: true, locale: 'ko' })
  })

  test('an inviter who picked English in a Korean team: English', async () => {
    const a = await addMember(h, owner, { username: 'erin', role: 'admin' })
    await a.client.call('PATCH', '/api/me', { locale: 'en' })
    const inv = await a.client.call('POST', '/api/admin/invites', {})
    expect(await visitor().call('GET', `/api/invites/${inv.token}`)).toMatchObject({ valid: true, locale: 'en' })
  })

  test('a used invite tells no language', async () => {
    const inv = await owner.call('POST', '/api/admin/invites', {})
    await visitor().call('POST', `/api/invites/${inv.token}/accept`, { username: 'uma', name: 'Uma', password: PW })
    const after = await visitor().call('GET', `/api/invites/${inv.token}`)
    expect(after.valid).toBe(false)
    expect('locale' in after).toBe(false)
  })

  test('joining keeps the language the page sent as the account\'s own, not the team\'s', async () => {
    const inv = await owner.call('POST', '/api/admin/invites', {})
    const r = await visitor().call('POST', `/api/invites/${inv.token}/accept`, { username: 'jin', name: 'Jin', password: PW, locale: 'ja' })
    expect(r.me.user).toMatchObject({ locale: 'ja', localeChoice: 'ja' })
  })

  test('joining in the team\'s own language sends none (web joinChoice): the account follows the team', async () => {
    const inv = await owner.call('POST', '/api/admin/invites', {})
    const r = await visitor().call('POST', `/api/invites/${inv.token}/accept`, { username: 'kai', name: 'Kai', password: PW })
    expect(r.me.user).toMatchObject({ locale: 'ko', localeChoice: null })
  })
})
