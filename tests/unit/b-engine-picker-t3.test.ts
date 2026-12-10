// The AI picker like T3 Code's (docs/decisions/20261208-engine-picker-t3-style.md), the server side: the levels each
// engine takes, the nearest level a chat keeps when its engine changes, and `efforts` on the wire. (Local Claude Code's
// parts were removed: docs/decisions/20261209-remove-local-claude-code.md.)
import { describe, expect, test } from 'bun:test'
import { ChatEngines, Effort, nearestEffort } from '@mycel/shared/api'
import { clampEffort, engineEfforts } from '../../server/src/admin/engine-choice'
import { effortOf } from '../../server/src/chat/runtime'

describe('levels', () => {
  test('three stored levels; anything else (an Extra high or Max stored by 0.47.x) read as not chosen', () => {
    expect(Effort.options).toEqual(['quick', 'normal', 'thorough'])
    expect(effortOf('thorough')).toBe('thorough')
    expect(effortOf('xhigh')).toBeNull()
    expect(effortOf('max')).toBeNull()
    expect(effortOf('ultra')).toBeNull()
  })
  test('the nearest level a list has (the lower one on a tie)', () => {
    expect(nearestEffort('thorough', ['quick', 'normal'])).toBe('normal')
    expect(nearestEffort('normal', ['quick', 'thorough'])).toBe('quick')
    expect(nearestEffort('normal', ['quick', 'normal', 'thorough'])).toBe('normal')
    expect(nearestEffort('normal', [])).toBeNull()
  })
  test('what each engine takes', () => {
    expect(engineEfforts('claude-code')).toEqual(['quick', 'normal', 'thorough'])
    expect(engineEfforts('codex')).toEqual(['quick', 'normal', 'thorough'])
    expect(engineEfforts('api')).toEqual([])
  })
  test('a level kept for an engine is the nearest it takes; the API engine keeps none', () => {
    expect(clampEffort('claude-code', 'quick')).toBe('quick')
    expect(clampEffort('codex', 'thorough')).toBe('thorough')
    expect(clampEffort('api', 'thorough')).toBeNull()
    expect(clampEffort('claude-code', null)).toBeNull()
  })
})

describe('GET /api/engines on the wire', () => {
  test('`efforts` per engine; an older server without them still parses', () => {
    expect(ChatEngines.parse({ canChoose: true, defaultEngine: 'claude-code', defaultModel: null, engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'opus', label: 'Claude Opus' }], effort: true, efforts: ['quick', 'normal', 'thorough'] }] }).engines[0]!.efforts).toHaveLength(3)
    expect(ChatEngines.parse({ canChoose: true, defaultEngine: 'claude-code', defaultModel: null, engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'opus', label: 'Claude Opus' }], effort: true }] }).engines[0]!.efforts).toBeUndefined()
  })
})
