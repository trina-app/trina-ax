// The Share dialog of a chat outside projects (components/chat/ChatShareDialog.tsx; docs/DECISIONS.md "Chats shared
// with people and groups", QA TC-1405), every exit:
// - nothing changed: Save is off, ✕ closes at once (no ask);
// - a pick: "new" on its row, Save (Share while not shared yet); ✕ asks "Discard changes?": Keep editing keeps the
//   pick, Discard closes;
// - ✕ on a saved row strikes it out with Undo; Undo puts it back and Save is off again;
// - a failed save keeps the picks with the error above the button; a refusal says the server's words;
// - one press (docs/decisions/20261210-answer-share-just-sends.md): no preview is asked, no warning, Share saves at
//   once with a toast that has Undo (the people as they were) beside Copy link;
// - someone else's shared chat: read only, who can change it; a personal project: why, and Move.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { ChatAudience } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { ChatShareDialog, ChatShareHost, openChatShare } from '../../src/components/chat/ChatShareDialog'
import { DialogHost } from '../../src/components/ui'
import { usePeople } from '../../src/store/people'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { installDom, mount, removeDom, type Mounted } from './dom-host'

const C1 = '01900000-0000-7000-8000-0000000000c1'
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const PEOPLE = { people: [{ id: 'mia', name: 'Mia' }, { id: 'bob', name: 'Bob' }, { id: 'sora', name: 'Sora' }] }
const chat = { id: C1, title: 'Q3 budget questions' }
const audience = (subjects: ChatAudience['subjects'] = [], o: Partial<ChatAudience> = {}): ChatAudience => ({ kind: subjects.length ? 'people' : 'private', canEdit: true, by: { id: 'mia', name: 'Mia' }, subjects, count: subjects.length + 1, ...o })
const SORA = { subjectType: 'user' as const, subjectId: 'sora', name: 'Sora' }
const chatOut = { id: C1, title: 'Q3 budget questions', projectId: null, engine: 'claude-code', model: null, deletedAt: null, createdAt: '2026-11-14T00:00:00.000Z', updatedAt: '2026-11-14T00:00:00.000Z', runState: 'idle', shared: { kind: 'people', by: { id: 'mia', name: 'Mia' }, audience: 2, answering: null, mine: true, canDelete: true } }

let sent: { key: string; body: unknown }[] = []
const realFetch = globalThis.fetch
const localeBefore = useLocaleStore.getState().locale
const sessionBefore = useSession.getState().status
let routes: Record<string, (body: unknown) => Response | Promise<Response>> = {}
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    const body = init?.body ? JSON.parse(String(init.body)) : null
    sent.push({ key, body })
    return routes[key]?.(body) ?? json(500, { error: { code: 'internal', message: `no route ${key}` } })
  }) as unknown as typeof fetch
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: 'mia', name: 'Mia', role: 'member' }, groups: [], team: { name: 'Acme', defaultLocale: 'en', projectCreators: 'members' }, server: { version: '0', dev: false } } } } as never)
})
afterEach(() => { sent = []; usePeople.getState().reset() })
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: sessionBefore })
})
const en = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate('en', key, vars)
const AUD = `/api/chats/${C1}/audience`
const PREVIEW = `POST ${AUD}/preview`
const NOTHING = { added: 0, memoryAnswers: 0, fileAnswers: 0, accountAnswers: 0, places: [], otherPlaces: false, roomsUnseen: false, unchecked: 0 }
const routesWith = (a: ChatAudience, put?: (body: unknown) => Response) => {
  routes = {
    'GET /api/people': () => json(200, PEOPLE),
    [`GET ${AUD}`]: () => json(200, a),
    [`PUT ${AUD}`]: put ?? (() => json(200, { status: 'saved', chat: chatOut, audience: a })),
    'POST /api/sharing/widening-answers': () => json(200, { total: 0, totalCapped: false, nextCursor: null, items: [] }),
  }
}
const closeButton = (m: Mounted) => m.container.ownerDocument!.body.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === en('common.close'))!
async function open(onClose: () => void = () => {}) {
  const m = await mount(<MemoryRouter initialEntries={[`/c/${C1}`]}><ChatShareDialog chat={chat} onClose={onClose} /><DialogHost /></MemoryRouter>)
  await m.until(() => m.find('participant-user-mia'), 'the creator\'s row', 2000)
  return m
}
async function addBob(m: Mounted) {
  await m.type('chat-share-picker-search', 'bob')
  await m.click(await m.until(() => m.find('participant-add-user-bob'), 'Bob to add', 2000))
  await m.until(() => m.find('participant-user-bob')?.getAttribute('data-state') === 'new', 'Bob new', 2000)
}
/** Share is on (at once: no check is waited for) */
const ready = (m: Mounted) => m.until(() => !m.get('chat-share-save').hasAttribute('disabled'), 'Share on', 3000)

describe('the save model and every exit', () => {
  test('empty: the creator "Started this chat" without ✕, Save off; ✕ closes at once, no ask', async () => {
    routesWith(audience())
    let closed = 0
    const m = await open(() => closed++)
    expect(m.get('participant-tags-user-mia').textContent).toContain(en('chat.share.started'))
    // a phone shows "You" alone (no cut tag); the whole tag is its tooltip
    expect(m.get('participant-tags-user-mia').getAttribute('title')).toBe(`${en('projects.youTag')} · ${en('chat.share.started')}`)
    expect(m.get('participant-tags-user-mia').querySelector('span[class="sm:hidden"]')?.textContent).toContain(en('projects.youTag'))
    expect(m.find('participant-remove-user-mia')).toBeNull()
    expect(m.get('chat-share-save').hasAttribute('disabled')).toBe(true)
    expect(m.get('chat-share-save').textContent).toBe(en('chat.share.share'))
    expect(m.get('chat-share-note').textContent).toBe(en('chat.share.note'))
    expect(m.get('chat-share-title').textContent).toBe('Share "Q3 budget questions"')
    // me is never offered
    await m.type('chat-share-picker-search', 'mia')
    expect(m.find('participant-add-user-mia')).toBeNull()
    // Cancel beside Save: with nothing changed it just closes, as ✕ does
    expect(m.get('chat-share-cancel').textContent).toBe(en('common.cancel'))
    await m.click('chat-share-cancel')
    expect(closed).toBe(1)
    await m.click(closeButton(m))
    expect(closed).toBe(2)
    expect(m.find('dialog-confirm')).toBeNull()
    await m.unmount()
  })

  test('a guest is never added (a chat shared with people is no place of theirs): found, greyed out with why (QA TC-7284); a member is', async () => {
    routesWith(audience())
    routes['GET /api/people'] = () => json(200, { people: [...PEOPLE.people, { id: 'gina', name: 'Gina Park', guest: true, guestPlaces: [{ kind: 'room', id: 'r1', name: 'Quote prep' }] }] })
    const m = await open()
    await m.type('chat-share-picker-search', 'park')
    expect(m.find('participant-add-user-gina')).toBeNull()
    const row = await m.until(() => m.find('participant-elsewhere-user-gina'), 'the guest greyed out', 2000)
    expect(row.textContent).toContain(en('chat.share.guestNo'))
    await m.type('chat-share-picker-search', 'bob')
    expect(await m.until(() => m.find('participant-add-user-bob'), 'Bob to add', 2000)).toBeTruthy()
    await m.unmount()
  })

  test('a pick: new, Share on; ✕ asks; Keep editing keeps it; Discard closes', async () => {
    routesWith(audience())
    let closed = 0
    const m = await open(() => closed++)
    await addBob(m)
    await ready(m)
    await m.click(closeButton(m))
    await m.until(() => m.find('dialog-confirm'), 'the discard ask', 2000)
    expect(m.get('dialog-cancel').textContent).toBe(en('chat.share.keepEditing'))
    expect(m.get('dialog-confirm').textContent).toBe(en('chat.share.discard'))
    await m.click('dialog-cancel')
    await m.until(() => !m.find('dialog-confirm'), 'the ask gone', 2000)
    expect(closed).toBe(0)
    expect(m.get('participant-user-bob').getAttribute('data-state')).toBe('new')
    // Cancel asks the same
    await m.click('chat-share-cancel')
    await m.click(await m.until(() => m.find('dialog-confirm'), 'the discard ask again', 2000))
    await m.until(() => closed === 1, 'closed', 2000)
    expect(sent.some((x) => x.key === `PUT ${AUD}`)).toBe(false)
    await m.unmount()
  })

  test('✕ on a saved row strikes it out with Undo; Undo puts it back and Save is off again; everyone out says so', async () => {
    routesWith(audience([SORA]))
    const m = await open()
    await m.until(() => m.find('participant-user-sora'), 'Sora', 2000)
    expect(m.get('chat-share-save').textContent).toBe(en('common.save'))
    await m.click('participant-remove-user-sora')
    expect(m.get('participant-user-sora').getAttribute('data-state')).toBe('removed')
    expect(m.get('chat-share-only-you').textContent).toBe(en('chat.share.onlyYou'))
    expect(en('chat.share.onlyYou')).toBe('Only you will see this chat and its files. People who were in it lose both.')
    // one state, one message (QA TC-6951): no "Everyone here sees…" note and no Copy link for a chat only I will see
    expect(m.find('chat-share-note')).toBeNull()
    expect(m.find('chat-share-copy-link')).toBeNull()
    expect(m.get('chat-share-save').hasAttribute('disabled')).toBe(false)
    await m.click('participant-undo-user-sora')
    expect(m.get('participant-user-sora').getAttribute('data-state')).toBe('member')
    expect(m.find('chat-share-only-you')).toBeNull()
    expect(m.find('chat-share-note')).not.toBeNull()
    expect(m.find('chat-share-copy-link')).not.toBeNull()
    expect(m.get('chat-share-save').hasAttribute('disabled')).toBe(true)
    await m.unmount()
  })

  test('saving everyone out: the saved toast has no Copy link (QA TC-6951)', async () => {
    const { shared: _, ...mine } = chatOut
    routesWith(audience([SORA]), () => json(200, { status: 'saved', chat: mine, audience: audience() }))
    useUi.setState({ toasts: [] })
    let closed = 0
    const m = await open(() => closed++)
    try {
      await m.until(() => m.find('participant-user-sora'), 'Sora', 2000)
      await m.click('participant-remove-user-sora')
      await m.click('chat-share-save')
      await m.until(() => closed === 1, 'closed', 2000)
      const t = useUi.getState().toasts.at(-1)!
      expect(t.text).toBe(en('chat.share.saved'))
      // no Copy link; Undo puts Sora back
      expect(t.action2).toBeUndefined()
      expect(t.action?.label).toBe(en('common.undo'))
    } finally { await m.unmount() }
  })

  test('the files step: one checkbox; a file made from what they can\'t open: unticked, Save off until it is ticked, then saves the files alone with their key', async () => {
    const files = { madeFiles: [{ name: 'summary.md', place: 'My files › QA22', size: 120, private: true as const }], madeFilesKey: 'mk' }
    routesWith(audience([SORA], files), () => json(200, { status: 'saved', chat: chatOut, audience: audience([SORA]), filesAdded: 1 }))
    let closed = 0
    const m = await open(() => closed++)
    try {
      await m.until(() => m.find('chat-share-files-step'), 'the files step', 2000)
      expect(m.get('chat-share-files-step').textContent).toContain(en('chat.shareFiles.include', { n: 1 }))
      expect(m.get('chat-share-files-hint').textContent).toBe(en('chat.shareFiles.hint'))
      // the copies going with the chat: the hint's tooltip, not more text in the dialog
      expect(m.get('chat-share-files-hint').getAttribute('title')).toBe(en('chat.shareFiles.keep'))
      // one footer: Copy link, Cancel, Save; no "Share without files" / "Share with files"
      for (const id of ['chat-share-with-files', 'chat-share-without-files']) expect(m.find(id)).toBeNull()
      expect(m.find('chat-share-copy-link')).not.toBeNull()
      expect((m.get('chat-share-files-check') as unknown as { checked: boolean }).checked).toBe(false)
      expect(m.get('chat-share-save').hasAttribute('disabled')).toBe(true)
      // a browser checks the box before the click's listeners run, past React's value tracker (this small DOM does not)
      const box = m.get('chat-share-files-check')
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'checked')!.set!.call(box, true)
      await m.click(box)
      await m.until(() => !m.get('chat-share-save').hasAttribute('disabled'), 'Save on once ticked', 2000)
      await m.click('chat-share-save')
      await m.until(() => closed === 1, 'closed', 2000)
      const put = sent.find((x) => x.key === `PUT ${AUD}`)!.body as { withFiles?: boolean; confirmKey?: string }
      expect(put.withFiles).toBe(true)
      expect(put.confirmKey).toBe('mk')
    } finally { await m.unmount() }
  })

  test('adding someone: the files box comes from the audience (before the first share too), unticked; Share saves the picks without them', async () => {
    const madeFiles = [{ name: 'summary.md', place: 'My files › QA22', size: 120 }]
    routesWith(audience([], { madeFiles, madeFilesKey: 'mk' }))
    let closed = 0
    const m = await open(() => closed++)
    try {
      await addBob(m)
      await m.until(() => m.find('chat-share-files-step'), 'the files step', 3000)
      expect((m.get('chat-share-files-check') as unknown as { checked: boolean }).checked).toBe(false)
      await ready(m)
      await m.click('chat-share-save')
      await m.until(() => closed === 1, 'closed', 2000)
      const put = sent.find((x) => x.key === `PUT ${AUD}`)!.body as { withFiles?: boolean; confirmKey?: string }
      expect(put.withFiles).toBeUndefined()
      expect(put.confirmKey).toBeUndefined()
      // no check was asked
      expect(sent.some((x) => x.key === PREVIEW)).toBe(false)
    } finally { await m.unmount() }
  })
  test('ticked while adding someone: Share sends the files with the list\'s key; a change of the people unticks it; nobody in it: no box', async () => {
    const madeFiles = [{ name: 'summary.md', place: 'My files › QA22', size: 120 }]
    routesWith(audience([], { madeFiles, madeFilesKey: 'mk' }))
    let closed = 0
    const m = await open(() => closed++)
    const tickBox = async () => {
      const box = m.get('chat-share-files-check')
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'checked')!.set!.call(box, true)
      await m.click(box)
    }
    try {
      // a chat never shared, nobody picked: no files box, so a tick can't turn Share on
      expect(m.find('chat-share-files-step')).toBeNull()
      expect(m.get('chat-share-save').hasAttribute('disabled')).toBe(true)
      await addBob(m)
      await m.until(() => m.find('chat-share-files-step'), 'the files step', 3000)
      await tickBox()
      await m.until(() => (m.get('chat-share-files-check') as unknown as { checked: boolean }).checked, 'ticked', 2000)
      // Sora too: a new list of people, the box unticked again
      await m.type('chat-share-picker-search', 'sora')
      await m.click(await m.until(() => m.find('participant-add-user-sora'), 'Sora to add', 2000))
      await m.until(() => { const b = m.find('chat-share-files-check') as unknown as { checked: boolean } | null; return !!b && !b.checked }, 'unticked', 2000)
      await m.click('participant-remove-user-sora')
      await tickBox()
      await m.until(() => (m.get('chat-share-files-check') as unknown as { checked: boolean }).checked, 'ticked again', 2000)
      await m.click('chat-share-save')
      await m.until(() => closed === 1, 'closed', 2000)
      const put = sent.find((x) => x.key === `PUT ${AUD}`)!.body as { withFiles?: boolean; confirmKey?: string; subjects: { subjectId: string }[] }
      expect(put.withFiles).toBe(true)
      expect(put.confirmKey).toBe('mk')
      expect(put.subjects.map((x) => x.subjectId)).toEqual(['bob'])
    } finally { await m.unmount() }
  })

  test('the files changed since the box listed them: the server\'s list in place, said so; Share again sends its key', async () => {
    routesWith(audience([], { madeFiles: [{ name: 'a.md', place: 'My files', size: 1 }], madeFilesKey: 'mk' }), (body) => (body as { confirmKey?: string }).confirmKey === 'mk2'
      ? json(200, { status: 'saved', chat: chatOut, audience: audience([{ subjectType: 'user', subjectId: 'bob', name: 'Bob' }]), filesAdded: 2 })
      : json(200, { status: 'confirm', check: { ...NOTHING, madeFiles: [{ name: 'a.md', place: 'My files', size: 1 }, { name: 'b.md', place: 'My files', size: 2 }] }, confirmKey: 'mk2', reason: 'changed' }))
    let closed = 0
    const m = await open(() => closed++)
    const tickBox = async () => {
      const box = m.get('chat-share-files-check')
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'checked')!.set!.call(box, true)
      await m.click(box)
    }
    try {
      await addBob(m)
      await m.until(() => m.find('chat-share-files-step'), 'the files step', 3000)
      await tickBox()
      await m.click('chat-share-save')
      await m.until(() => m.find('chat-share-files-changed'), 'the changed line', 2000)
      expect(m.container.ownerDocument!.body.querySelectorAll('[data-testid="chat-share-files-item"]').length).toBe(2)
      await m.click('chat-share-save')
      await m.until(() => closed === 1, 'closed', 2000)
      expect((sent.filter((x) => x.key === `PUT ${AUD}`).at(-1)!.body as { confirmKey?: string }).confirmKey).toBe('mk2')
    } finally { await m.unmount() }
  })
  test('the files box starts unticked, also when adding people (no check says a file is safe for them any more)', async () => {
    const madeFiles = [{ name: 'quote.pdf', place: 'My files › Quotes', size: 900 }]
    routesWith(audience([], { madeFiles, madeFilesKey: 'mk' }))
    const m = await open()
    try {
      await addBob(m)
      await m.until(() => m.find('chat-share-files-step'), 'the files step', 3000)
      expect((m.get('chat-share-files-check') as unknown as { checked: boolean }).checked).toBe(false)
      for (const id of ['chat-share-with-files', 'chat-share-without-files']) expect(m.find(id)).toBeNull()
    } finally { await m.unmount() }
  })
  test('a chat already shared lists its files without a check of anyone: unticked by default, Save off', async () => {
    routesWith(audience([SORA], { madeFiles: [{ name: 'summary.md', place: 'My files › QA22', size: 120 }], madeFilesKey: 'mk' }))
    const m = await open()
    try {
      await m.until(() => m.find('chat-share-files-step'), 'the files step', 2000)
      expect((m.get('chat-share-files-check') as unknown as { checked: boolean }).checked).toBe(false)
      expect(m.get('chat-share-save').hasAttribute('disabled')).toBe(true)
    } finally { await m.unmount() }
  })

  test('the ✕ tooltip\'s words: removing does not take back what they saw (the tooltip itself: e2e share-chat-people)', () => {
    expect(en('chat.share.removeTip')).toBe("What they've already seen stays seen.")
    expect(translate('ko', 'chat.share.removeTip')).toBe('이미 본 내용은 되돌릴 수 없어요.')
  })

  test('a failed save keeps the picks with the error above the button; a refusal says why; then it saves', async () => {
    let calls = 0
    routesWith(audience(), () => {
      calls++
      if (calls === 1) return json(500, { error: { code: 'internal', message: 'boom' } })
      if (calls === 2) return json(409, { error: { code: 'conflict', message: 'Sharing is off while safe operations are on.', params: { reason: 'safe_ops' } } })
      return json(200, { status: 'saved', chat: chatOut, audience: audience([{ subjectType: 'user', subjectId: 'bob', name: 'Bob' }]) })
    })
    let closed = 0
    const m = await open(() => closed++)
    await addBob(m)
    await ready(m)
    await m.click('chat-share-save')
    const err = await m.until(() => m.find('chat-share-error'), 'the error', 2000)
    expect(err.textContent).toBe(en('chat.share.saveFailed'))
    expect(m.get('participant-user-bob').getAttribute('data-state')).toBe('new')
    expect(closed).toBe(0)
    await m.click('chat-share-save')
    await m.until(() => m.find('chat-share-error')?.textContent === 'Sharing is off while safe operations are on.', 'the refusal', 2000)
    expect(m.get('participant-user-bob').getAttribute('data-state')).toBe('new')
    await m.click('chat-share-save')
    await m.until(() => closed === 1, 'saved and closed', 2000)
    expect((sent.filter((x) => x.key === `PUT ${AUD}`).at(-1)!.body as { subjects: unknown[] }).subjects).toEqual([{ subjectType: 'user', subjectId: 'bob' }])
    await m.unmount()
  })

  test('one press (the owner, 2026-12-10): no check is asked, no pending line or warning; Share saves at once with Undo and Copy link on the toast', async () => {
    let closed = 0
    useUi.setState({ toasts: [] })
    routesWith(audience(), (body) => (body as { subjects: unknown[] }).subjects.length
      ? json(200, { status: 'saved', chat: chatOut, audience: audience([{ subjectType: 'user', subjectId: 'bob', name: 'Bob' }]) })
      : json(200, { status: 'saved', chat: { ...chatOut, shared: undefined }, audience: audience() }))
    const m = await open(() => closed++)
    try {
      await addBob(m)
      // Share is on at once: nothing to wait for
      expect(m.get('chat-share-save').hasAttribute('disabled')).toBe(false)
      expect(m.get('chat-share-save').textContent).toBe(en('chat.share.share'))
      for (const id of ['chat-share-warning', 'chat-share-grey', 'chat-share-changed']) expect(m.find(id)).toBeNull()
      expect(m.get('chat-share-note').textContent).toBe(en('chat.share.note'))
      expect(en('chat.share.note')).toBe('People you add see the whole chat, from the start, and can ask the AI in it.')
      await m.click('chat-share-save')
      await m.until(() => closed === 1, 'shared', 2000)
      expect(sent.some((x) => x.key === PREVIEW)).toBe(false)
      const puts = sent.filter((x) => x.key === `PUT ${AUD}`)
      expect(puts.map((x) => x.body)).toEqual([{ subjects: [{ subjectType: 'user', subjectId: 'bob' }] }])
      const t = useUi.getState().toasts.at(-1)!
      expect(t.text).toBe(en('chat.share.done', { n: 1 }))
      expect(t.action2?.label).toBe(en('rooms.menu.copyLink'))
      expect(t.action?.label).toBe(en('common.undo'))
      // Undo: the people as they were (nobody), in one save
      t.action!.run()
      await m.until(() => useUi.getState().toasts.at(-1)?.text === en('chat.share.undone'), 'undone', 2000)
      expect(sent.filter((x) => x.key === `PUT ${AUD}`).at(-1)!.body).toEqual({ subjects: [] })
    } finally { await m.unmount() }
  })
  test('a group picked: whoever joins it later sees it too', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: { user: { id: 'mia', name: 'Mia', role: 'member' }, groups: [{ id: 'g1', name: 'Sales' }], team: { name: 'Acme', defaultLocale: 'en', projectCreators: 'members' }, server: { version: '0', dev: false } } } } as never)
    routesWith(audience())
    const m = await open()
    expect(m.find('chat-share-grey')).toBeNull()
    await m.type('chat-share-picker-search', 'sales')
    await m.click(await m.until(() => m.find('participant-add-group-g1'), 'Sales to add', 2000))
    await ready(m)
    expect(m.get('chat-share-grey').textContent).toBe(en('chat.share.futureGroup'))
    await m.unmount()
  })
})

describe('not mine to change, or not here', () => {
  test('someone else\'s shared chat: who is in it, no search, no row ✕, who can change it; ✕ closes it (no 닫기 beside it)', async () => {
    routesWith(audience([{ subjectType: 'user', subjectId: 'mia', name: 'Mia' }, SORA], { canEdit: false, by: { id: 'bob', name: 'Bob' } }))
    let closed = 0
    const m = await mount(<MemoryRouter><ChatShareDialog chat={chat} onClose={() => closed++} /></MemoryRouter>)
    await m.until(() => m.find('participant-user-sora'), 'the rows', 2000)
    expect(m.find('chat-share-picker-search')).toBeNull()
    expect(m.find('participant-remove-user-sora')).toBeNull()
    expect(m.get('chat-share-read-only').textContent).toBe(en('chat.share.readOnly', { name: 'Bob' }))
    expect(m.find('chat-share-save')).toBeNull()
    expect(m.find('chat-share-close')).toBeNull()
    await m.click(closeButton(m))
    expect(closed).toBe(1)
    await m.unmount()
  })

  test('someone else\'s shared chat: "Leave this chat" asks first, then leaves (QA TC-7651)', async () => {
    routesWith(audience([{ subjectType: 'user', subjectId: 'mia', name: 'Mia' }, SORA], { canEdit: false, by: { id: 'bob', name: 'Bob' } }))
    routes[`POST /api/chats/${C1}/leave`] = () => json(200, { ok: true })
    let closed = 0
    const m = await mount(<MemoryRouter initialEntries={['/']}><ChatShareDialog chat={chat} onClose={() => closed++} /><DialogHost /></MemoryRouter>)
    await m.until(() => m.find('chat-share-leave'), 'Leave', 2000)
    await m.click('chat-share-leave')
    expect(closed).toBe(1)
    await m.until(() => m.find('dialog-confirm'), 'the ask', 2000)
    expect(m.container.ownerDocument!.body.textContent).toContain(en('chat.leaveBody', { name: 'Bob' }))
    expect(sent.some((x) => x.key === `POST /api/chats/${C1}/leave`)).toBe(false)
    await m.click('dialog-confirm')
    await m.until(() => sent.some((x) => x.key === `POST /api/chats/${C1}/leave`), 'the leave', 2000)
    await m.unmount()
  })

  test('a personal project: why, and Move', async () => {
    routes = { 'GET /api/projects': () => json(200, { items: [] }) }
    const m = await mount(<MemoryRouter><ChatShareDialog chat={{ ...chat, projectId: '01900000-0000-7000-8000-0000000000a1' }} personal onClose={() => {}} /></MemoryRouter>)
    expect(m.get('chat-share-personal').textContent).toContain(en('chat.share.personalProject'))
    expect(sent.some((x) => x.key === `GET ${AUD}`)).toBe(false)
    await m.click('chat-share-move')
    await m.until(() => m.find('chat-project-save'), 'the move dialog', 2000)
    await m.unmount()
  })
})

describe('QA 11-15: kept through a group, the focus, the live line', () => {
  const SALES = { subjectType: 'group' as const, subjectId: 'g1', name: 'Sales', members: 3 }
  test('taking someone out by name who is in a picked group says they keep access through it, and the save says it again (TC-2264)', async () => {
    let closed = 0
    routesWith(audience([{ ...SORA, inGroups: ['g1'] }, SALES]), () => json(200, { status: 'saved', chat: chatOut, audience: audience([SALES]), keptThrough: [{ name: 'Sora', groups: ['Sales'] }] }))
    useUi.setState({ toasts: [] })
    const m = await open(() => closed++)
    await m.until(() => m.find('participant-user-sora'), 'Sora', 2000)
    expect(m.find('chat-share-keeps-through')).toBeNull()
    await m.click('participant-remove-user-sora')
    const line = await m.until(() => m.find('chat-share-keeps-through'), 'the kept line', 2000)
    expect(line.textContent).toBe(en('chat.share.keepsThrough', { name: 'Sora', groups: 'Sales' }))
    expect(en('chat.share.keepsThrough', { name: 'Sora', groups: 'Sales' })).toBe('Sora keeps access through Sales.')
    // read out too
    expect(m.get('chat-share-live').textContent).toContain('Sora keeps access through Sales.')
    // the group taken out as well: nothing keeps her in
    await m.click('participant-remove-group-g1')
    await m.until(() => !m.find('chat-share-keeps-through'), 'no kept line', 2000)
    await m.click('participant-undo-group-g1')
    await m.until(() => m.find('chat-share-keeps-through'), 'the kept line again', 2000)
    await m.click('chat-share-save')
    await m.until(() => closed === 1, 'saved', 2000)
    expect(useUi.getState().toasts.map((t) => t.text)).toContainEqual('Sora keeps access through Sales.')
    useUi.setState({ toasts: [] })
    await m.unmount()
  })

  test('after Discard the focus goes back to what opened it (TC-2271)', async () => {
    routesWith(audience())
    let closed = 0
    const trigger = document.createElement('button')
    trigger.textContent = 'Share'
    document.body.appendChild(trigger)
    // opened from a menu item, which goes with its menu: focus must not fall back to it (or to the page)
    const item = document.createElement('button')
    document.body.appendChild(item)
    item.focus()
    const m = await mount(<MemoryRouter initialEntries={[`/c/${C1}`]}><ChatShareDialog chat={chat} returnTo={trigger} onClose={() => closed++} /><DialogHost /></MemoryRouter>)
    document.body.removeChild(item)
    await m.until(() => m.find('participant-user-mia'), 'the creator\'s row', 2000)
    await addBob(m)
    await m.click('chat-share-cancel')
    await m.click(await m.until(() => m.find('dialog-confirm'), 'the discard ask', 2000))
    await m.until(() => closed === 1, 'closed', 2000)
    await m.unmount()
    expect(document.activeElement).toBe(trigger)
    document.body.removeChild(trigger)
  })
})

// Ask less (docs/AGENTS/plan/20261122-0647-ask-less.md, QA TC-ask1-14/15): one fact once, and Stop sharing in one press
describe('one fact once, and Stop sharing', () => {
  test('the words: Stop sharing and its toast in every language; share.warn.dev in plain words', () => {
    expect(en('chat.share.stop')).toBe('Stop sharing')
    expect(translate('ko', 'chat.share.stop')).toBe('공유 중지')
    expect(en('chat.share.stopped')).toBe('Only you can see this chat now')
    for (const l of ['es', 'id', 'ja', 'zh', 'ko'] as const) {
      expect(translate(l, 'chat.share.stop')).not.toBe(en('chat.share.stop'))
      expect(translate(l, 'chat.share.stopped')).not.toBe(en('chat.share.stopped'))
    }
    expect(en('share.warn.dev', { n: 2, names: 'Bob' })).toBe("2 answers may have used files only you can open. Bob will see them; people added later won't.")
    expect(translate('ko', 'share.warn.dev', { n: 2, names: 'Bob 님' })).toBe('답 2개는 나만 열 수 있는 파일을 썼을 수 있어요. Bob 님에게는 보이고, 나중에 추가되는 사람에게는 안 보여요.')
    for (const l of ['en', 'es', 'id', 'ja', 'zh', 'ko'] as const) {
      const s = translate(l, 'share.warn.dev', { n: 1, names: 'XYZ' })
      expect(s).toContain('XYZ')
      expect(s).not.toMatch(/dev|command|comando|perintah|コマンド|開発|命令|开发|명령|개발/i)
    }
  })

  test('Stop sharing: only for a shared chat\'s creator with nothing unsaved', async () => {
    routesWith(audience())
    const a = await open()
    try { expect(a.find('chat-share-stop')).toBeNull() } finally { await a.unmount() }
    routesWith(audience([SORA], { canEdit: false, by: { id: 'bob', name: 'Bob' } }))
    const b = await mount(<MemoryRouter initialEntries={[`/c/${C1}`]}><ChatShareDialog chat={chat} onClose={() => {}} /><DialogHost /></MemoryRouter>)
    try {
      await b.until(() => b.find('chat-share-read-only'), 'read only', 2000)
      expect(b.find('chat-share-stop')).toBeNull()
    } finally { await b.unmount() }
    routesWith(audience([SORA]))
    const c = await open()
    try {
      await c.until(() => c.find('participant-user-sora'), 'Sora', 2000)
      expect(c.get('chat-share-stop').textContent).toBe(en('chat.share.stop'))
      // a change waits for Save: no Stop sharing beside it
      await addBob(c)
      expect(c.find('chat-share-stop')).toBeNull()
    } finally { await c.unmount() }
  })

  test('one press: no one, closed, "only you" with Undo; Undo puts Sora back in one save', async () => {
    const { shared: _, ...mine } = chatOut
    routesWith(audience([SORA]), (body) => {
      const b = body as { subjects: unknown[] }
      return b.subjects.length ? json(200, { status: 'saved', chat: chatOut, audience: audience([SORA]) }) : json(200, { status: 'saved', chat: mine, audience: audience() })
    })
    useUi.setState({ toasts: [] })
    let closed = 0
    const m = await open(() => closed++)
    try {
      await m.until(() => m.find('participant-user-sora'), 'Sora', 2000)
      await m.click('chat-share-stop')
      await m.until(() => closed === 1, 'closed', 2000)
      expect(sent.filter((x) => x.key === `PUT ${AUD}`).map((x) => x.body)).toEqual([{ subjects: [] }])
      const t = useUi.getState().toasts.at(-1)!
      expect(t.text).toBe(en('chat.share.stopped'))
      expect(t.action?.label).toBe(en('common.undo'))
      t.action!.run()
      await m.until(() => useUi.getState().toasts.at(-1)?.text === en('chat.share.undone'), 'shared again', 3000)
      expect(sent.some((x) => x.key === PREVIEW)).toBe(false)
      expect(sent.filter((x) => x.key === `PUT ${AUD}`).at(-1)!.body).toEqual({ subjects: [{ subjectType: 'user', subjectId: 'sora' }] })
    } finally { await m.unmount() }
  })
  test('Stop sharing when the server asks to confirm: the dialog stays open with "only me" as a change to Save, nothing silent', async () => {
    routesWith(audience([SORA]), () => json(200, { status: 'confirm', check: NOTHING, confirmKey: 'x', reason: 'changed' }))
    useUi.setState({ toasts: [] })
    let closed = 0
    const m = await open(() => closed++)
    try {
      await m.until(() => m.find('participant-user-sora'), 'Sora', 2000)
      await m.click('chat-share-stop')
      await m.until(() => m.find('participant-user-sora')?.getAttribute('data-state') !== null && !m.get('chat-share-save').hasAttribute('disabled'), 'Save on', 2000)
      expect(closed).toBe(0)
      expect(useUi.getState().toasts).toHaveLength(0)
    } finally { await m.unmount() }
  })

  test('Undo the server refuses: its words, and the Share dialog opens with Sora picked to try again', async () => {
    const { shared: _, ...mine } = chatOut
    let puts = 0
    routesWith(audience([SORA]), (body) => {
      puts++
      return (body as { subjects: unknown[] }).subjects.length ? json(409, { error: { code: 'conflict', message: 'Sharing is off while safe operations are on.', params: { reason: 'safe_ops' } } }) : json(200, { status: 'saved', chat: mine, audience: audience() })
    })
    useUi.setState({ toasts: [] })
    // the app's one dialog (ChatShareHost), as the Share items open it
    openChatShare(chat)
    const m = await mount(<MemoryRouter initialEntries={[`/c/${C1}`]}><ChatShareHost /><DialogHost /></MemoryRouter>)
    try {
      await m.until(() => m.find('participant-user-sora'), 'Sora', 2000)
      await m.click('chat-share-stop')
      await m.until(() => !m.find('chat-share-dialog'), 'closed', 2000)
      // the chat is mine alone now
      routes[`GET ${AUD}`] = () => json(200, audience())
      useUi.getState().toasts.at(-1)!.action!.run()
      await m.until(() => m.find('participant-user-sora')?.getAttribute('data-state') === 'new', 'Sora picked again', 3000)
      expect(puts).toBe(2)
      expect(useUi.getState().toasts.some((t) => t.text === 'Sharing is off while safe operations are on.')).toBe(true)
      expect(m.get('chat-share-save').textContent).toBe(en('chat.share.share'))
    } finally { await m.unmount() }
  })
})
