// The desktop folder panel's sub-agent row (docs/decisions/20261209-folder-panel-agents.md): the chat's folded step list
// opens, the sub-task step (its id: the CLI's Agent call id) opens, and it is the one scrolled to; an id the list does not
// have opens nothing.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Step } from '@mycel/shared/api'
import Steps from '../../src/components/chat/Steps'
import { showStep } from '../../src/lib/stepFocus'
import { installDom, mount, removeDom } from './dom-host'

beforeAll(() => { installDom() })
afterAll(() => { removeDom() })

const at = '2026-12-09T01:00:00.000Z'
const steps: Step[] = [
  { id: 'toolu_read', kind: 'tool', tool: 'Read', label: 'Read index.html', status: 'ok', startedAt: at, endedAt: at },
  { id: 'toolu_agent', kind: 'tool', tool: 'agent', label: 'Sub-task: Find the login page', status: 'ok', startedAt: at, endedAt: at, subtask: {} },
  { id: 'toolu_kid', kind: 'tool', tool: 'Grep', label: 'Search login', status: 'ok', startedAt: at, endedAt: at, parentId: 'toolu_agent' },
]

test('a sub-agent row opens the folded list and its sub-task, and only for a step it has', async () => {
  const m = await mount(<Steps streaming={false} steps={steps} />)
  // folded: no sub-task row in view
  expect(m.find('subtask')).toBeNull()
  showStep('toolu_other')
  await m.settle(30)
  expect(m.find('subtask')).toBeNull()
  showStep('toolu_agent')
  const row = await m.until(() => m.find('subtask'), 'the sub-task row')
  expect(row.getAttribute('data-step-id')).toBe('toolu_agent')
  // the sub-task opened: its own step is in view
  await m.until(() => m.html().includes('Search login'), 'the sub-task\'s own step')
  await m.unmount()
})
