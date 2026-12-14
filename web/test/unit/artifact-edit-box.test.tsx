// The artifact viewer's 수정 요청 box (components/ArtifactEditBox.tsx; decision docs/decisions/20261209-artifacts-ai-edit.md):
// sending a request, "running" for my own and for someone else's, "queued" behind another person's, my last outcome with
// the AI's reply, and a failed one by its reason. Another person's words never show.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ArtifactDocEdit } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { ArtifactEditBox } from '../../src/components/ArtifactEditBox'
import { installDom, mount, removeDom } from './dom-host'

const say = (k: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate(useLocaleStore.getState().locale, k, vars)
const e = (x: Partial<ArtifactDocEdit>): ArtifactDocEdit => ({ id: crypto.randomUUID(), status: 'queued', mine: false, askedBy: { id: 'u1', name: 'Jimin' }, request: null, position: null, version: null, reply: null, error: null, createdAt: new Date().toISOString(), ...x })

beforeAll(() => { installDom() })
afterAll(() => removeDom())

describe('the request box', () => {
  test('sends the typed words and clears the box once queued', async () => {
    const sent: string[] = []
    const m = await mount(<ArtifactEditBox edits={[]} latest={3} sending={false} onSend={async (t) => { sent.push(t); return true }} />)
    expect(m.get('artifact-edit-send').hasAttribute('disabled')).toBe(true)
    await m.type('artifact-edit-input', '  표를 차트로 바꿔 줘  ')
    await m.click('artifact-edit-send')
    expect(sent).toEqual(['표를 차트로 바꿔 줘'])
    await m.until(() => (m.get('artifact-edit-input') as unknown as { value: string }).value === '', 'the box cleared')
    await m.unmount()
  })

  test('a refused request keeps the words', async () => {
    const m = await mount(<ArtifactEditBox edits={[]} latest={3} sending={false} onSend={async () => false} />)
    await m.type('artifact-edit-input', '표를 차트로')
    await m.click('artifact-edit-send')
    await m.settle(20)
    expect((m.get('artifact-edit-input') as unknown as { value: string }).value).toBe('표를 차트로')
    await m.unmount()
  })

  test('my own running request says which version it makes', async () => {
    const m = await mount(<ArtifactEditBox edits={[e({ status: 'running', mine: true, request: '표를 차트로' })]} latest={4} sending={false} onSend={async () => true} />)
    expect(m.get('artifact-edit-running').textContent).toContain(say('artifactDoc.edit.running', { v: 5 }))
    expect(m.get('artifact-edit-running').textContent).toContain('표를 차트로')
    await m.unmount()
  })

  test('queued behind someone else: whose runs and my place; their words never show', async () => {
    const m = await mount(<ArtifactEditBox edits={[e({ status: 'running' }), e({ status: 'queued', mine: true, position: 1, request: '숫자 고쳐 줘' }), e({ status: 'queued', position: 2, askedBy: { id: 'u2', name: 'Seojun' } })]} latest={4} sending={false} onSend={async () => true} />)
    expect(m.get('artifact-edit-running').textContent).toContain(say('artifactDoc.edit.runningOther', { who: 'Jimin' }))
    const html = m.html()
    expect(html).toContain(say('artifactDoc.edit.queuedMine', { who: 'Jimin', n: 1 }))
    expect(html).toContain(say('artifactDoc.edit.queuedOther', { who: 'Seojun', n: 2 }))
    expect(html).toContain('숫자 고쳐 줘')
    await m.unmount()
  })

  test('my last outcome: done with the reply; a failure by its reason', async () => {
    let m = await mount(<ArtifactEditBox edits={[e({ status: 'done', mine: true, version: 6, reply: 'Changed the table to a bar chart.' })]} latest={6} sending={false} onSend={async () => true} />)
    expect(m.get('artifact-edit-outcome').getAttribute('data-status')).toBe('done')
    expect(m.get('artifact-edit-outcome').textContent).toContain(say('artifactDoc.edit.done', { v: 6 }))
    expect(m.get('artifact-edit-reply').textContent).toContain('bar chart')
    await m.unmount()
    m = await mount(<ArtifactEditBox edits={[e({ status: 'failed', mine: true, error: 'timeout' })]} latest={6} sending={false} onSend={async () => true} />)
    expect(m.get('artifact-edit-outcome').textContent).toContain(say('artifactDoc.edit.failedTimeout'))
    await m.unmount()
    m = await mount(<ArtifactEditBox edits={[e({ status: 'failed', mine: true, error: 'something' })]} latest={6} sending={false} onSend={async () => true} />)
    expect(m.get('artifact-edit-outcome').textContent).toContain(say('artifactDoc.edit.failed'))
    await m.unmount()
  })
})
