// A message sent into the running answer (Message.steered; docs/decisions/20261207-steer-running-answer.md): it goes
// between the answer and what the answer followed, the answer then under it; a second one after the first; and one the
// answer never read (it went back to the waiting ones) leaves the thread when the answer ends.
import { describe, expect, test } from 'bun:test'
import { applyCreated, applyDone } from '../../src/store/thread'
import { msg } from './fixtures'

describe('a message sent into the running answer', () => {
  const q = msg({ role: 'user', content: 'Q' })
  const a = msg({ role: 'assistant', status: 'streaming', content: 'Working', parentId: q.id })
  test('goes before the running answer, which is then under it', () => {
    const s = msg({ role: 'user', content: 'also X', parentId: q.id, steered: true })
    const r = applyCreated([q, a], s)
    expect(r).not.toBe('stale')
    if (r === 'stale') return
    expect(r.map((m) => m.content)).toEqual(['Q', 'also X', 'Working'])
    expect(r[2]!.parentId).toBe(s.id)
    // a second one goes after the first
    const t = msg({ role: 'user', content: 'and Y', parentId: s.id, steered: true })
    const r2 = applyCreated(r, t)
    expect(r2 !== 'stale' && r2.map((m) => m.content)).toEqual(['Q', 'also X', 'and Y', 'Working'])
    // the same event again changes nothing
    const r3 = r2 !== 'stale' ? applyCreated(r2, t) : 'stale'
    expect(r3 !== 'stale' && r3.map((m) => m.content)).toEqual(['Q', 'also X', 'and Y', 'Working'])
  })
  test('one the answer never read leaves the thread when the answer ends (it waits again)', () => {
    const s = msg({ role: 'user', content: 'also X', parentId: q.id, steered: true })
    const shown = applyCreated([q, a], s)
    if (shown === 'stale') throw new Error('stale')
    const r = applyDone(shown, { ...a, status: 'stopped', parentId: q.id })
    expect(r?.map((m) => m.content)).toEqual(['Q', 'Working'])
  })
  test('one it read stays', () => {
    const s = msg({ role: 'user', content: 'also X', parentId: q.id, steered: true })
    const shown = applyCreated([q, a], s)
    if (shown === 'stale') throw new Error('stale')
    const r = applyDone(shown, { ...a, status: 'done', parentId: s.id })
    expect(r?.map((m) => m.content)).toEqual(['Q', 'also X', 'Working'])
  })
})
