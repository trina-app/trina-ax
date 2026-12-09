// The template picker (components/chat/TemplatePicker.tsx; docs/decisions/20261209-artifacts-template-picker.md): an AI
// question whose options are artifact templates (AskUserRequest.templates, added by the server) shows a card per
// template with its preview, kind and layouts; a press answers with the template id, "템플릿 없이" with "free", Skip with
// nothing. A plain question stays the plain card.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { TurnRequest } from '@mycel/shared/api'
import AskCard from '../../src/components/chat/AskCard'
import { installDom, mount, removeDom } from './dom-host'

beforeAll(() => installDom())
afterAll(() => removeDom())

type Ask = Extract<TurnRequest, { kind: 'ask_user' }>
const picker = (o: Partial<Ask> = {}): Ask => ({
  kind: 'ask_user', requestId: 'tp', question: 'Which template?', allowText: false,
  options: [{ label: 'Report / pitch deck', value: 'S1' }, { label: 'Weekly status', value: 'S3' }, { label: 'Without a template (free-form)', value: 'free' }],
  templates: [
    { id: 'S1', kind: 'slides', name: 'Report / pitch deck', layouts: ['cover', 'agenda', 'section', 'bullets', 'two-column', 'chart', 'table', 'closing'] },
    { id: 'S3', kind: 'slides', name: 'Weekly status', layouts: ['cover', 'update', 'status', 'timeline', 'closing'] },
  ],
  ...o,
})

test('the picker shows a card per template with its preview, kind and layouts', async () => {
  const m = await mount(<AskCard req={{ request: picker() }} onAnswer={async () => {}} />)
  try {
    expect(m.find('ask-card')?.getAttribute('data-kind')).toBe('templates')
    const cards = m.container.querySelectorAll('[data-testid="template-option"]')
    expect([...cards].map((c) => c.getAttribute('data-value'))).toEqual(['S1', 'S3'])
    expect(cards[0]!.textContent).toContain('Report / pitch deck')
    expect(cards[0]!.textContent).toContain('Slides · Cover · Agenda · Section · Bullets +4')
    expect(cards[1]!.textContent).toContain('Cover · Update · Status · Timeline +1')
    const imgs = m.container.querySelectorAll('[data-testid="template-preview"]')
    expect([...imgs].map((i) => i.getAttribute('src'))).toEqual(['/artifact-templates/S1.png', '/artifact-templates/S3.png'])
    expect(m.find('template-free')?.textContent).toContain('Without a template')
    // no plain option buttons, no text box
    expect(m.container.querySelectorAll('[data-testid="ask-option"]').length).toBe(0)
    expect(m.find('ask-text')).toBeNull()
  } finally {
    await m.unmount()
  }
})

test('a press on a template answers with its id', async () => {
  const answers: unknown[] = []
  const m = await mount(<AskCard req={{ request: picker() }} onAnswer={async (_id, body) => void answers.push(body)} />)
  try {
    await m.click(m.container.querySelectorAll('[data-testid="template-option"]')[0]!)
    expect(answers).toEqual([{ kind: 'ask_user', provenance: { kind: 'typed' }, answer: 'S1' }])
  } finally {
    await m.unmount()
  }
})

test('"Without a template" answers "free"; Skip answers nothing', async () => {
  const answers: unknown[] = []
  const m = await mount(<AskCard req={{ request: picker() }} onAnswer={async (_id, body) => void answers.push(body)} />)
  try {
    await m.click('template-free')
    expect(answers).toEqual([{ kind: 'ask_user', provenance: { kind: 'typed' }, answer: 'free' }])
  } finally {
    await m.unmount()
  }
  const skipped: unknown[] = []
  const n = await mount(<AskCard req={{ request: picker() }} onAnswer={async (_id, body) => void skipped.push(body)} />)
  try {
    const skip = [...n.container.querySelectorAll('button')].find((b) => b.textContent === 'Skip')!
    await n.click(skip)
    expect(skipped).toEqual([{ kind: 'ask_user', provenance: { kind: 'typed' }, answer: null }])
  } finally {
    await n.unmount()
  }
})

test('templates of several kinds are grouped under the kind; a plain question keeps the plain card', async () => {
  const m = await mount(<AskCard req={{ request: picker({ templates: [...picker().templates!, { id: 'D1', kind: 'document', name: 'Report', layouts: [] }] }) }} onAnswer={async () => {}} />)
  try {
    expect(m.html()).toContain('>Document<')
    // a document has no preview file: no image is asked for, its kind's icon instead
    expect([...m.container.querySelectorAll('[data-testid="template-preview"]')].map((i) => i.getAttribute('src'))).toEqual(['/artifact-templates/S1.png', '/artifact-templates/S3.png'])
  } finally {
    await m.unmount()
  }
  const n = await mount(<AskCard req={{ request: picker({ templates: undefined }) }} onAnswer={async () => {}} />)
  try {
    expect(n.find('ask-card')?.getAttribute('data-kind')).toBeNull()
    expect(n.container.querySelectorAll('[data-testid="ask-option"]').length).toBe(3)
  } finally {
    await n.unmount()
  }
})
