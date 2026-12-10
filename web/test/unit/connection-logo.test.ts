// A connection's logo (src/lib/connectionLogo.ts; docs/decisions/20261129-connector-icons.md): a listed service's own
// file, an app on the computer's, else the service icon the server keeps for that connection (our own address, by
// version), else none (the letter tile); and which connection a tool step belongs to.
import { describe, expect, test } from 'bun:test'
import type { Integration } from '@mycel/shared/api'
import { connectionIconUrl, connectionKeyOf, connectionOfKey, isConnectionIcon, logoOfConnection } from '../../src/lib/connectionLogo'

const conn = (o: Partial<Integration>): Integration => ({ id: 'c1', scope: 'personal', kind: 'mcp', name: 'Bright Data', slug: 'brightdata', url: 'https://mcp.brightdata.com/mcp', iconVersion: null, ...o } as Integration)

describe('a connection\'s logo', () => {
  test('a listed service: its own logo file, whatever the server keeps', () => {
    expect(logoOfConnection(conn({ url: 'https://mcp.notion.com/mcp', iconVersion: '0123456789abcdef' }))).toBe('/icons/connectors/notion.svg')
  })
  test('a custom one with an icon: our own server, by version (never the service\'s address)', () => {
    const src = logoOfConnection(conn({ id: 'a b', iconVersion: '0123456789abcdef' }))!
    expect(src).toBe('/api/integrations/a%20b/icon?v=0123456789abcdef')
    expect(isConnectionIcon(src)).toBe(true)
    expect(isConnectionIcon('/icons/connectors/notion.svg')).toBe(false)
    expect(src).not.toContain('brightdata.com')
  })
  test('none: the letter tile (undefined)', () => {
    expect(logoOfConnection(conn({}))).toBeUndefined()
    expect(connectionIconUrl({ id: 'x', iconVersion: undefined })).toBeUndefined()
  })
})

describe('the connection of a tool step', () => {
  test('my_<slug>__… and team_<slug>__…, with or without the engine\'s prefix; anything else is none', () => {
    expect(connectionKeyOf('my_brightdata__search_engine')).toEqual({ scope: 'personal', slug: 'brightdata' })
    expect(connectionKeyOf('mcp__team__team_aipm__list_tasks')).toEqual({ scope: 'team', slug: 'aipm' })
    for (const t of ['read_file', 'web_fetch', 'api_request', 'my_brightdata', 'mcp__team__read_file', undefined]) expect(connectionKeyOf(t)).toBeNull()
  })
  test('found in the person\'s own list by scope and slug only', () => {
    const items = [conn({ id: 'p', scope: 'personal', slug: 'aipm' }), conn({ id: 't', scope: 'team', slug: 'aipm' })]
    expect(connectionOfKey(items, { scope: 'team', slug: 'aipm' })?.id).toBe('t')
    expect(connectionOfKey(items, { scope: 'personal', slug: 'aipm' })?.id).toBe('p')
    expect(connectionOfKey(items, { scope: 'personal', slug: 'other' })).toBeUndefined()
    expect(connectionOfKey(undefined, { scope: 'personal', slug: 'aipm' })).toBeUndefined()
  })
})
