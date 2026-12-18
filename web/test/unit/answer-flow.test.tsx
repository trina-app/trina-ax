// Text the AI writes between tool calls reads at its place among the steps, as Claude Code shows it
// (docs/decisions/20261125-interim-text-inline.md): an English answer's text is cut where each step started
// (Step.textAt); a Korean answer's interim pieces (Step.interim, kept out of the answer's text) show as text, not
// folded; the copy button still copies the answer's text alone.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Step } from '@mycel/shared/api'
import { AssistantMessage } from '../../src/components/chat/Messages'
import { answerFlow, askLines, type FlowItem } from '../../src/lib/answerFlow'
import { msg, step } from './fixtures'
import { CHAT } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const tool = (id: string, textAt?: number, o: Partial<Step> = {}) => step({ id, kind: 'tool', tool: 'grep', label: `search ${id}`, status: 'ok', ...(textAt !== undefined ? { textAt } : {}), ...o })
const note = (id: string, text: string, textAt = 0) => step({ id, kind: 'thinking', label: 'Thinking', status: 'ok', detail: text, interim: true, textAt })
const shape = (items: FlowItem[]) => items.filter((i) => i.kind !== 'cards').map((i) => (i.kind === 'steps' ? `steps:${i.steps.map((s) => s.id).join(',')}` : i.kind === 'note' ? `note:${i.text}` : i.kind === 'ask' ? `ask:${i.step.id}` : `text:${i.text.trim()}`))
/** the AI's question on a card (an ask_user step); `answer`: what the person chose (server chat/ask-record.ts) */
const asked = (id: string, textAt: number, o: Partial<Step> = {}) => step({ id, kind: 'ask_user', tool: 'ask_user', label: 'Question: Send these 4 replies?', status: 'ok', textAt, ...o })

beforeAll(() => { installDom() })
afterAll(() => removeDom())

describe('answerFlow', () => {
  const A = 'Nothing relevant yet. Let me widen the search.'
  const B = 'Found the price list.'

  test('English: the text between calls sits between their steps, the final answer last', () => {
    const content = `${A}\n\n${B}\n\nThe answer.`
    const steps = [tool('s1', 0), tool('s2', 0), tool('s3', A.length), tool('s4', A.length + 2 + B.length)]
    expect(shape(answerFlow(content, steps, false))).toEqual(['steps:s1,s2', `text:${A}`, 'steps:s3', `text:${B}`, 'steps:s4', 'text:The answer.'])
  })

  test('Korean: an interim step reads as text at its place; a thinking block or a working note stays a step', () => {
    const steps = [tool('s1', 0), note('n1', '관련 파일이 아직 없어요. 범위를 넓혀 볼게요.'), tool('s2', 0), step({ id: 'th', kind: 'thinking', label: 'Thinking', status: 'ok', detail: 'Now the SKILL.md.', textAt: 0 }), tool('s3', 0)]
    expect(shape(answerFlow('가격표를 찾았어요.', steps, false))).toEqual(['steps:s1', 'note:관련 파일이 아직 없어요. 범위를 넓혀 볼게요.', 'steps:s2,th,s3', 'text:가격표를 찾았어요.'])
  })

  test('steps from before the field come before the text, as before; a sub-task keeps its steps', () => {
    const steps = [tool('s1'), step({ id: 'ag', kind: 'tool', tool: 'agent', label: 'agent', status: 'ok' }), tool('k1', undefined, { parentId: 'ag' })]
    expect(shape(answerFlow('Intro.\n\nAnswer.', steps, false))).toEqual(['steps:s1,ag,k1', 'text:Intro.\n\nAnswer.'])
  })

  test('a point inside a paragraph or a code block moves back before that block', () => {
    const content = 'Intro.\n\nLet me look at it.Found it.'
    expect(shape(answerFlow(content, [tool('s1', content.indexOf('Found'))], false))).toEqual(['text:Intro.', 'steps:s1', 'text:Let me look at it.Found it.'])
    const code = 'Intro.\n\n```js\nx\n\ny\n```'
    expect(shape(answerFlow(code, [tool('s1', code.indexOf('y'))], false))).toEqual(['text:Intro.', 'steps:s1', 'text:```js\nx\n\ny\n```'])
    // inside the first block with nothing before it: the step stays above it
    expect(shape(answerFlow('abcdef', [tool('s1', 3)], false))).toEqual(['steps:s1', 'text:abcdef'])
  })

  test('while it runs: the last group is live, the earlier ones fold; the last text streams', () => {
    const content = `${A}\n\nWorking`
    const items = answerFlow(content, [tool('s1', 0), tool('s2', A.length + 2)], true)
    const groups = items.filter((i): i is Extract<FlowItem, { kind: 'steps' }> => i.kind === 'steps')
    expect(groups.map((g) => g.live)).toEqual([false, true])
    expect(items.filter((i) => i.kind === 'text').map((i) => i.kind === 'text' && i.streaming)).toEqual([false, true])
    // a step after the last text: that text is finished, nothing streams
    const after = answerFlow(A, [tool('s1', 0), tool('s2', A.length)], true)
    expect(after.filter((i) => i.kind === 'text').map((i) => i.kind === 'text' && i.streaming)).toEqual([false])
  })
})

async function render(content: string, steps: Step[]) {
  const m = msg({ role: 'assistant', content, steps })
  const page = await mount(
    <MemoryRouter>
      <AssistantMessage m={m} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} />
    </MemoryRouter>,
  )
  const html = page.html()
  await page.unmount()
  return html
}

describe('an answered question (owner report 2026-12-18: the card and the answer were gone from the chat)', () => {
  const DRAFTS = 'To: kim@example.com\nThanks, see you Monday.'
  test('flow: the answered question is its own item where it was asked, out of the folded steps', () => {
    const content = `${DRAFTS}\n\nSent all 4.`
    const steps = [tool('s1', 0), asked('q1', DRAFTS.length + 2, { answer: 'Send these 4 replies? → Send all' }), tool('s2', DRAFTS.length + 2)]
    expect(shape(answerFlow(content, steps, false))).toEqual(['steps:s1', `text:${DRAFTS}`, 'ask:q1', 'steps:s2', 'text:Sent all 4.'])
  })
  test('flow: a question still waiting, skipped, or whose answer this person may not see stays a step', () => {
    for (const o of [{ waiting: true as const, detail: 'Waiting for your answer on the card' }, { detail: 'Not answered' }, {}]) {
      expect(shape(answerFlow('Done.', [asked('q1', 0, o)], false))).toEqual(['steps:q1', 'text:Done.'])
    }
  })
  test('askLines: each question with its answer; a line with no arrow is an answer alone', () => {
    expect(askLines('Which day? → Friday\nHow many? → (Skipped the question)\n(Answered the AI\'s question)')).toEqual([
      { question: 'Which day?', answer: 'Friday' }, { question: 'How many?', answer: '(Skipped the question)' }, { question: null, answer: "(Answered the AI's question)" },
    ])
    // an arrow in the question itself: the answer is after the last one
    expect(askLines('A → B or C? → C')).toEqual([{ question: 'A → B or C?', answer: 'C' }])
  })
  test('the answer shows the question and the choice as a settled card, nothing to press', async () => {
    const html = await render(`${DRAFTS}\n\nSent all 4.`, [asked('q1', DRAFTS.length + 2, { answer: 'Send these 4 replies? → Send all' })])
    const at = (s: string) => html.indexOf(s)
    expect(at('data-testid="ask-settled"')).toBeGreaterThan(at('see you Monday'))
    expect(at('data-testid="ask-settled"')).toBeLessThan(at('Sent all 4.'))
    const card = html.slice(at('data-testid="ask-settled"'), at('Sent all 4.'))
    expect(card).toContain('Send these 4 replies?')
    expect(card).toContain('Send all')
    expect(card).not.toContain('<button')
    // not again as a row of a step list
    expect(html).not.toContain('data-testid="steps"')
  })
})

describe('the answer', () => {
  test('a Korean interim piece shows between the steps, above the answer, not folded', async () => {
    const html = await render('가격표를 찾았어요.', [tool('s1', 0), note('n1', '범위를 넓혀 볼게요.'), tool('s2', 0)])
    expect(html.match(/data-testid="steps"/g)?.length).toBe(2)
    const at = (s: string) => html.indexOf(s)
    expect(at('data-testid="answer-interim"')).toBeGreaterThan(at('data-testid="steps"'))
    expect(at('범위를 넓혀 볼게요')).toBeLessThan(at('가격표를 찾았어요'))
    expect(html.lastIndexOf('data-testid="steps"')).toBeLessThan(at('가격표를 찾았어요'))
  })

  test('a failed search, text, then a retry that worked in the next group: no red mark (decided over the whole answer)', async () => {
    const content = 'Nothing yet. Trying the team drive.\n\nFound it.'
    const html = await render(content, [tool('s1', 0, { status: 'error', tool: 'write', label: 'save a' }), tool('s2', 'Nothing yet. Trying the team drive.'.length, { tool: 'write', label: 'save b' })])
    expect(html.match(/data-testid="steps"/g)?.length).toBe(2)
    expect(html).not.toContain('data-testid="steps-failed"')
  })

  test('an English answer: the text between calls between its steps, one fold line per group', async () => {
    const content = 'Nothing yet. Widening the search.\n\nHere is the list.'
    const html = await render(content, [tool('s1', 0), tool('s2', 'Nothing yet. Widening the search.'.length)])
    const at = (s: string) => html.indexOf(s)
    expect(html.match(/data-testid="steps"/g)?.length).toBe(2)
    expect(at('Widening the search')).toBeGreaterThan(at('data-testid="steps"'))
    expect(html.lastIndexOf('data-testid="steps"')).toBeGreaterThan(at('Widening the search'))
    expect(at('Here is the list')).toBeGreaterThan(html.lastIndexOf('data-testid="steps"'))
  })
})
