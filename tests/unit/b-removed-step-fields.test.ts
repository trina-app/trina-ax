// Steps 0.47.x stored for Local Claude Code may still carry its permission card (`approval`: a command, an edit's diff,
// question answers) and its checkpoint's file list (`changes`). They are never sent to anyone: not to the other people
// of a chat shared later, not to the runner (docs/decisions/20261209-remove-local-claude-code.md); and a saved engine
// this version does not know reads as absent without hiding the person's other preferences.
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { UserPrefs } from '@mycel/shared/api'
import { ChatStore, withoutRemovedStepFields, type StoredStep } from '../../server/src/chat/store'

const at = new Date().toISOString()
const old = {
  approval: { askId: 'a1', tool: 'Bash', input: 'Bash · curl -H "Authorization: Bearer secret" x', detail: '- old\n+ new', state: 'allowed', answers: { 'Which db?': 'SQLite' } },
  changes: { before: 1, after: 2, files: [{ path: 'src/secret-plan.ts', kind: 'M' }] },
}
const steps = [
  { id: 's1', kind: 'tool', tool: 'Bash', label: 'Run · ls', status: 'ok', startedAt: at, endedAt: at, ...old },
  { id: 's2', kind: 'tool', tool: 'Edit', label: 'Edit · a.ts', status: 'ok', startedAt: at, endedAt: at, detail: 'kept for the runner', ...old },
] as unknown as StoredStep[]

test('a shared chat\'s other viewers and the runner never get `approval` or `changes` from a stored step', () => {
  const store = new ChatStore(new Database(':memory:'))
  const view = { viewer: 'bob', canList: () => true, canRead: () => true, failed: '', runner: false }
  for (const v of [view, { ...view, viewer: 'alice', runner: true }, undefined]) {
    const seen = store.viewSteps({ chat_id: 'c1' }, steps, v)
    expect(seen).toHaveLength(2)
    for (const s of seen) {
      expect('approval' in s).toBe(false)
      expect('changes' in s).toBe(false)
      expect(JSON.stringify(s)).not.toContain('secret')
    }
  }
  // the runner keeps the step's own detail
  expect(store.viewSteps({ chat_id: 'c1' }, steps, { ...view, viewer: 'alice', runner: true })[1]!.detail).toBe('kept for the runner')
  // a step without them is the same object
  const plain = steps[0]!
  const { approval: _a, changes: _c, ...clean } = plain as unknown as Record<string, unknown>
  expect(withoutRemovedStepFields(clean)).toBe(clean)
})

test('prefs: a saved engine of a removed engine reads as absent; the other preferences stay', () => {
  const r = UserPrefs.safeParse({ theme: 'dark', engine: 'local-claude', model: 'claude-opus-5-5', effort: 'max' })
  expect(r.success).toBe(true)
  expect(r.data).toMatchObject({ theme: 'dark', model: 'claude-opus-5-5' })
  expect(r.data!.engine).toBeUndefined()
  expect(r.data!.effort).toBeUndefined()
  expect(UserPrefs.parse({ engine: 'codex' }).engine).toBe('codex')
})
