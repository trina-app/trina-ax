// The company intro deck in a shared project chat (self-limit audit D): intro_deck is offered there as in a private
// chat (docs/decisions/20261126-shared-chat-everything.md), and every team path a step names (sources, the logo, the
// picture notes, a slide's pictures) is weighed by the shared chat's read card (rooms/ai-tools.ts namedPaths).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { namedPaths, SHARED_TOOLS } from '../../server/src/rooms/ai-tools'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'

setDefaultTimeout(90_000)
const fake = (d: unknown) => '@fake ' + JSON.stringify(d)

describe('intro_deck in a shared chat', () => {
  test('on the shared chats\' list', () => {
    expect(SHARED_TOOLS.has('intro_deck')).toBe(true)
  })

  test('every team path of its steps is named (the read card weighs them)', () => {
    const outline = {
      step: 'outline', title: 'Acme 회사 소개서', company: 'Acme', logo: 'brand/logo.png', sources: ['docs/about.md', 'docs/numbers.md'],
      pictures: [{ path: 'brand/hero.jpg', subject: 'x', lettering: false, calm: 'left', tone: 'dark' }],
      slides: [{ kind: 'cover', section: 's', headline: 'h', picture: 'brand/cover.jpg' }, { kind: 'about', section: 's', headline: 'h' }],
    }
    expect(namedPaths('intro_deck', outline).map((n) => n.value).sort()).toEqual(['brand/cover.jpg', 'brand/hero.jpg', 'brand/logo.png', 'docs/about.md', 'docs/numbers.md'])
    const slide = { step: 'slide', index: 3, slide: { kind: 'products', items: [{ name: 'A', picture: 'brand/a.png' }, { name: 'B', picture: 'brand/b.png' }], after: { picture: 'brand/now.png' } } }
    expect(namedPaths('intro_deck', slide).map((n) => n.value).sort()).toEqual(['brand/a.png', 'brand/b.png', 'brand/now.png'])
    const finish = { step: 'finish', fixes: [{ index: 1, slide: { kind: 'cover', picture: 'brand/other.jpg' } }] }
    expect(namedPaths('intro_deck', finish).map((n) => n.value)).toEqual(['brand/other.jpg'])
  })
})

describe('intro_deck offered in a shared project chat', () => {
  let h: Harness
  let alice: TestSocket
  let projectId: string
  beforeAll(async () => {
    h = await startHarness({ name: 'b-shared-chat-intro-deck' })
    alice = await h.ws('alice', { windowId: 'win-deck-alice' }); await alice.next('hello')
    projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: 'Falcon notes.' })).id
    await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  })
  afterAll(async () => { alice?.close(); await h?.close() })

  test('the project chat (shared) lists intro_deck as a private chat does', async () => {
    const tools = async (body: { projectId?: string }) => {
      const chatId = (await h.api('alice').call(API.createChat, { body })).id
      const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: fake({ echo: 'tools' }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
      for (let waited = 0; waited < 60_000; waited += 50) {
        const done = alice.frames.find((f) => f.type === 'message.done' && f.data.messageId === r.assistantMessage.id)
        if (done && done.type === 'message.done') return (done.data.message.content as string).split(',').map((t) => t.replace(/^mcp__team__/, ''))
        await Bun.sleep(50)
      }
      throw new Error('the answer did not end')
    }
    expect(await tools({})).toContain('intro_deck')
    expect(await tools({ projectId })).toContain('intro_deck')
  })
})
