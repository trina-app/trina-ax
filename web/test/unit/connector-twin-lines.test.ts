// Two connections of one name in a list (an owner's two "Higgsfield" rows in Admin › Connected apps): each gets a line
// under its name (components/integrations/ConnectorsView.tsx twinLines), the account when the service named one, else
// how it connects and the day it was added; a name said once gets none.
import { describe, expect, test } from 'bun:test'
import { DICTS } from '../../src/i18n'
import { twinLines } from '../../src/components/integrations/ConnectorsView'

const ko = DICTS.ko as Record<string, string>
const t = ((k: string, v: Record<string, string> = {}) => (ko[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => v[n] ?? '')) as Parameters<typeof twinLines>[1]
const row = (over: Record<string, unknown>) => ({ id: 'x', name: 'Higgsfield', kind: 'mcp', auth: 'oauth', account: null, createdAt: '2026-12-10T17:01:58.940Z', ...over }) as never

describe('twinLines', () => {
  test('two of one name are told apart; a single one has no line', () => {
    const dead = row({ id: 'a', auth: 'bearer', createdAt: '2026-11-01T09:12:57.187Z' })
    const live = row({ id: 'b' })
    const other = row({ id: 'c', name: 'Notion' })
    const line = twinLines([dead, live, other], t, 'ko')
    expect(line(dead)).toContain('API 키')
    expect(line(dead)).toContain('추가')
    expect(line(live)).toContain('로그인')
    expect(line(dead)).not.toBe(line(live))
    expect(line(other)).toBeUndefined()
    // no sign-in: only the day, never "없음 · …"
    const open = row({ id: 'e', auth: 'none' })
    const openLine = twinLines([open, live], t, 'ko')(open)!
    expect(openLine).toContain('추가')
    expect(openLine).not.toContain(ko['integrations.auth.none'])
    expect(openLine).not.toContain('·')
    // the account the service named wins; names match without case or spaces
    const acct = row({ id: 'd', name: ' higgsfield', account: 'dion@example.com' })
    expect(twinLines([acct, live], t, 'ko')(acct)).toBe('dion@example.com')
  })
  test('every language has the added-on words', () => {
    for (const [lang, d] of Object.entries(DICTS)) expect((d as Record<string, string>)['connectors.addedOn'], lang).toContain('{date}')
  })
})
