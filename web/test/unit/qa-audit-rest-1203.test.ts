// The rest of the 12-02 full audit (docs/AGENTS/plan/*-qa-audit-rest-1203.md): the pure rules behind the screens.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { foldDeleted, groupRuns } from '../../src/lib/rooms'
import { dropEmptyListItems } from '../../src/lib/messageMarkdown'
import { timeTitle } from '../../src/lib/format'
import { byRecentActivity } from '../../src/lib/projectOrder'
import { restoreDropouts } from '../../src/lib/restoreDropouts'
import { koreanKeep } from '../../src/lib/koreanWords'

const msg = (id: string, at: string, o: Record<string, unknown> = {}) => ({ id, createdAt: at, author: { id: o.by as string ?? 'a' }, authorKind: 'user' as const, deletedAt: null as string | null, ...o })

describe('#68 deleted messages in a row are one line', () => {
  test('a run of deleted ones folds into its first (with every id); one alone, one with replies and another day stay', () => {
    const day = (iso: string) => iso.slice(0, 10)
    const list = [
      msg('1', '2026-12-01T01:00:00Z'),
      msg('2', '2026-12-01T01:01:00Z', { deletedAt: 'x', by: 'b' }),
      msg('3', '2026-12-01T01:02:00Z', { deletedAt: 'x', by: 'c' }),
      msg('4', '2026-12-01T01:03:00Z', { deletedAt: 'x' }),
      msg('5', '2026-12-01T01:04:00Z'),
      msg('6', '2026-12-01T01:05:00Z', { deletedAt: 'x' }),
      msg('7', '2026-12-01T01:06:00Z', { deletedAt: 'x', thread: { replyCount: 2 } }),
      msg('8', '2026-12-02T01:00:00Z', { deletedAt: 'x' }),
    ]
    const out = foldDeleted(list, day)
    expect(out.map((m) => [m.id, m.deletedRun ?? null])).toEqual([['1', null], ['2', ['2', '3', '4']], ['5', null], ['6', null], ['7', null], ['8', null]])
    // the folded line is a run of its own (never joined to the author's messages around it)
    expect(groupRuns(out, day).map((r) => r.messages.map((m) => m.id))).toEqual([['1'], ['2'], ['5', '6', '7'], ['8']])
  })
})

describe('#73 an empty list item draws no stray bullet', () => {
  test('items with nothing in them go, a list left empty goes, the words stay', () => {
    const tree = { type: 'root', children: [
      { type: 'paragraph', children: [{ type: 'text', value: '장소는 2층 회의실' }] },
      { type: 'list', children: [{ type: 'listItem', children: [] }] },
      { type: 'list', children: [{ type: 'listItem', children: [{ type: 'paragraph', children: [] }] }, { type: 'listItem', children: [] }] },
    ] }
    dropEmptyListItems(tree as never)
    expect(tree.children.map((c) => [c.type, (c.children ?? []).length])).toEqual([['paragraph', 1], ['list', 1]])
  })
})

describe('#74 a message time names the team time when the device is elsewhere', () => {
  test('same zone: the time alone; another zone: the team city and its time too', () => {
    const at = '2026-12-03T01:32:00.000Z'
    expect(timeTitle(at, 'en', 'Asia/Seoul', 'Asia/Seoul')).not.toContain('Seoul')
    const away = timeTitle(at, 'en', 'Asia/Seoul', 'Asia/Jakarta')
    expect(away).toContain('Seoul')
    expect(away).toContain('10:32')
  })
})

describe('#64 one project order', () => {
  test('the newest activity first, then the newest made, then by id', () => {
    const p = (id: string, createdAt: string) => ({ id, createdAt })
    const last: Record<string, string> = { b: '2026-12-02T00:00:00Z', c: '2026-12-03T00:00:00Z' }
    expect(byRecentActivity([p('a', '2026-11-30T00:00:00Z'), p('b', '2026-11-01T00:00:00Z'), p('c', '2026-11-01T00:00:00Z'), p('d', '2026-12-01T00:00:00Z')], (id) => last[id]).map((x) => x.id)).toEqual(['c', 'b', 'd', 'a'])
  })
})

describe('#26 a save conflict row is no version in the restore confirm', () => {
  test('its writer is not named as someone whose work drops out', () => {
    const v = (version: number, kind: 'edit' | 'conflict_copy', by: string) => ({ id: `v${version}`, path: 'p', version, sha256: 's', size: 1, author: { id: by, name: by }, turnId: null, kind, conflictPath: null, createdAt: '2026-12-01T00:00:00Z', savedBy: { id: by, name: by } })
    const names = restoreDropouts([v(2, 'conflict_copy', 'erin'), v(1, 'edit', 'bob')] as never, { author: null }, 1, 'me').map((u) => u.id)
    expect(names).not.toContain('erin')
  })
})

describe('#67 Korean wraps between words on any screen', () => {
  test('a Korean screen keeps words whole; elsewhere text with Hangul does, text with Chinese or Japanese does not', () => {
    const css = fs.readFileSync(path.join(import.meta.dir, '../../src/index.css'), 'utf8')
    expect(css).toContain(':lang(ko) body { word-break: keep-all; overflow-wrap: break-word; }')
    expect(koreanKeep('내일 오전 10시 회의 자료 한 번만 확인 부탁드려요')).toBe('break-keep')
    expect(koreanKeep('Please check')).toBeUndefined()
    expect(koreanKeep('회의 会议 资料')).toBeUndefined()
    expect(koreanKeep('会議の資料')).toBeUndefined()
  })
})
