// "How did you hear about Trina AX?" on the desktop's "Name your team" (docs/AGENTS/plan/20261213-0331-desktop-heard-from.md):
// the contract's cleaning (shared/src/cloud-protocol/owner-claim.ts), what Create team sends (desktop/src/main/create-team.ts),
// that an older console which refuses the key still makes the team, and the question's place on the card.
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CreateTeam } from '../../desktop/src/main/create-team'
import { STRINGS } from '../../desktop/src/common/i18n'
import { koResolveMarks } from '@mycel/shared/ko-particle'
import { HEARD_FROM_ANSWERS, cleanHeardFrom, parseAppCreateTeam } from '@mycel/shared/cloud-protocol/owner-claim'
import type { ConsoleSignIn } from '../../desktop/src/main/console-signin'

const freePlan = { maxActiveMembers: 3, maxConcurrency: 1, diskGB: 5, termsUrl: 'https://t.example.test/t', privacyUrl: 'https://t.example.test/p', termsVersion: 'v1' }
const me = { accountId: 'a', email: 'owner@example.com', team: null, freeLeft: true, waitlist: false, store: false, freePlan }
const made = { id: 't1', name: 'Acme', slug: 'acme', url: 'https://acme.example.test', state: 'provisioning', setUp: false, planId: 'free', comeback: false, provisioning: null }
const settle = () => new Promise((r) => setTimeout(r, 5))

/** a signed-in flow on the name screen; `oldConsole`: POST /teams refuses any key it does not know (before #259) */
async function nameScreen(o: { oldConsole?: boolean } = {}) {
  const posts: Record<string, unknown>[] = []
  const signin = {
    token: () => ({ token: 'x'.repeat(43), expiresAt: new Date(Date.now() + 3600_000).toISOString(), store: false }),
    cancel: () => {},
    api: async (method: string, path: string, body?: unknown) => {
      if (path.endsWith('/me')) return { status: 200, body: me }
      if (method === 'POST' && path.endsWith('/teams')) {
        posts.push(body as Record<string, unknown>)
        if (o.oldConsole && 'heardFrom' in (body as object)) return { status: 400, body: { error: { code: 'invalid_request', message: 'bad body' } } }
        if (!parseAppCreateTeam(body)) return { status: 400, body: { error: { code: 'invalid_request', message: 'bad body' } } }
        return { status: 201, body: { team: made } }
      }
      return { status: 200, body: { team: made } }
    },
  }
  const flow = new CreateTeam({
    signin: signin as unknown as ConsoleSignIn, store: false, userData: mkdtempSync(join(tmpdir(), 'heard-from-')), locale: () => 'en', timeZone: () => 'UTC',
    changed: () => {}, openTeam: async () => {}, pollMs: 10_000,
  })
  flow.start()
  await settle()
  expect(flow.view()).toMatchObject({ screen: 'name' })
  return { flow, posts }
}

describe('the contract: heardFrom is optional and never a refusal', () => {
  test('a known answer passes; Other keeps its words (trimmed, at most 100 characters); anything else is dropped', () => {
    expect(HEARD_FROM_ANSWERS).toEqual(['search', 'friend', 'social', 'youtube', 'blog', 'community', 'other'])
    expect(cleanHeardFrom({ answer: 'youtube' })).toEqual({ answer: 'youtube' })
    expect(cleanHeardFrom({ answer: 'search', other: 'ignored' })).toEqual({ answer: 'search' })
    expect(cleanHeardFrom({ answer: 'other', other: '  a  podcast ' })).toEqual({ answer: 'other', other: 'a podcast' })
    expect(cleanHeardFrom({ answer: 'other', other: '\uac00'.repeat(150) })?.other).toHaveLength(100)
    expect(cleanHeardFrom({ answer: 'other' })).toEqual({ answer: 'other' })
    for (const bad of [null, 'search', [], {}, { answer: 'tv' }, { answer: 1 }]) expect(cleanHeardFrom(bad)).toBeNull()
  })
  test('parseAppCreateTeam takes heardFrom, drops a bad one, and still refuses any other unknown key', () => {
    const body = { v: 1, planId: 'free', displayName: 'Acme', slug: 'acme', timeZone: 'UTC', locale: 'en', consent: { termsVersion: 'v1', shownAt: new Date().toISOString() } }
    expect(parseAppCreateTeam({ ...body, heardFrom: { answer: 'blog' } })?.heardFrom).toEqual({ answer: 'blog' })
    const bad = parseAppCreateTeam({ ...body, heardFrom: { answer: 'tv' } })
    expect(bad).not.toBeNull()
    expect(bad && 'heardFrom' in bad).toBe(false)
    expect(parseAppCreateTeam(body)).toEqual(body as never)
    expect(parseAppCreateTeam({ ...body, extra: 1 })).toBeNull()
  })
})

describe('Create team sends the answer and never waits on it', () => {
  test('nothing picked: no heardFrom key at all', async () => {
    const { flow, posts } = await nameScreen()
    await flow.submit('Acme', 'acme', Date.now(), null)
    expect(posts).toHaveLength(1)
    expect('heardFrom' in posts[0]!).toBe(false)
    expect(flow.view()).toMatchObject({ screen: 'starting' })
  })
  test('a picked chip (and the Other words) go with the team; a made-up value from the page is dropped', async () => {
    const a = await nameScreen()
    await a.flow.submit('Acme', 'acme', Date.now(), { answer: 'other', other: ' our accountant ' })
    expect(a.posts[0]!.heardFrom).toEqual({ answer: 'other', other: 'our accountant' })
    const b = await nameScreen()
    await b.flow.submit('Acme', 'acme', Date.now(), { answer: 'billboard' })
    expect('heardFrom' in b.posts[0]!).toBe(false)
    expect(b.flow.view()).toMatchObject({ screen: 'starting' })
  })
  test('an older console refuses the key (400 invalid_request): the same team is asked for once more without it and is made', async () => {
    const { flow, posts } = await nameScreen({ oldConsole: true })
    await flow.submit('Acme', 'acme', Date.now(), { answer: 'friend' })
    expect(posts).toHaveLength(2)
    expect(posts[0]!.heardFrom).toEqual({ answer: 'friend' })
    const { heardFrom: _, ...first } = posts[0]!
    expect(posts[1]).toEqual(first)
    expect(flow.view()).toMatchObject({ screen: 'starting' })
  })
})

describe('the question on the card', () => {
  const create = readFileSync(join(import.meta.dir, '../../desktop/src/ui/create.ts'), 'utf8')
  const form = create.slice(create.indexOf('function nameTeam('), create.indexOf('const HEARD_TEXT'))
  test('its own group above the agree box, outside ready() (it never holds Create team back)', () => {
    const heard = form.search(/heardGroup\(v, ctx\)/)
    expect(heard).toBeGreaterThan(form.search(/'data-group': 'plan'/))
    expect(heard).toBeLessThan(form.search(/'data-group': 'consent'/))
    expect(form.slice(form.indexOf('const ready'), form.indexOf('\n', form.indexOf('const ready')))).not.toMatch(/heard/)
  })
  test('every language has the label and the seven chips; Korean reads as the owner wrote it', () => {
    for (const [loc, t] of Object.entries(STRINGS)) {
      for (const k of ['label', 'search', 'friend', 'social', 'youtube', 'blog', 'community', 'other', 'otherPlaceholder']) expect(t[`heard.${k}` as keyof typeof t], `${loc} heard.${k}`).toBeTruthy()
      expect(t['heard.label']).toContain('{app}')
    }
    expect(koResolveMarks(STRINGS.ko['heard.label'].replace('{app}', 'Trina AX'))).toBe('Trina AX\ub97c \uc5b4\ub5bb\uac8c \uc54c\uac8c \ub418\uc168\uc5b4\uc694? (\uc120\ud0dd)')
    expect(STRINGS.en['heard.label']).toBe('How did you hear about {app}? (optional)')
  })
})
