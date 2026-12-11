// A chat's comments panel (components/chat/Comments.tsx) sends while a file still uploads, like the chat's own box
// (docs/decisions/20261210-send-while-uploading.md): the comment shows at once with the upload, and is posted with the
// file once it is up. A comment of a file alone is not lost: its file goes with it.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { uuidv7, type Attachment } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { CommentsPanel } from '../../src/components/chat/Comments'
import type { Pending } from '../../src/components/chat/ComposerFiles'
import { writeStash } from '../../src/lib/teamAttach'
import { reportUpload, sendUpload, useSendUploads } from '../../src/lib/sendUploads'
import { usePeopleMessages } from '../../src/store/peopleMessages'
import { CHAT } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
const realFetch = globalThis.fetch
let posts: { path: string; body: any }[] = []
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://team.localhost')
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    if (init?.method === 'POST') posts.push({ path: url.pathname, body })
    if (init?.method === 'POST' && typeof body?.clientId === 'string')
      return new Response(JSON.stringify({ id: uuidv7(), chatId: CHAT, author: { id: 'mina', name: 'Mina' }, content: body.content, mentions: [], attachments: [], createdAt: new Date().toISOString(), editedAt: null, canEdit: true, canDelete: true, answerId: null }), { status: 200, headers: { 'content-type': 'application/json' } })
    return new Response(JSON.stringify({ error: { code: 'not_found', message: 'not here' } }), { status: 404, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})
afterEach(() => { posts = []; localStorage.clear(); useSendUploads.setState({ items: {} }); usePeopleMessages.getState().reset() })
afterAll(() => { globalThis.fetch = realFetch; removeDom(); useLocaleStore.setState({ locale }) })

const chip = (): Pending => ({ id: uuidv7(), source: 'upload', name: 'notes.zip', size: 1000, status: 'uploading', progress: null, abort: new AbortController(), chatId: CHAT, file: new File(['x'], 'notes.zip', { type: 'application/zip' }) })
const att: Attachment = { id: 'a-up', name: 'notes.zip', path: 'chats/notes.zip', size: 1000, mime: 'application/zip', kind: 'other', source: 'chat' } as Attachment

async function sendWith(words: string) {
  const up = chip()
  writeStash('-', `${CHAT}:comments:chat`, [up])
  const page = await mount(<MemoryRouter><CommentsPanel chat={{ id: CHAT }} answer={null} meId="mina" people={[]} writable mentionedOf={() => []} onClose={() => {}} /></MemoryRouter>)
  if (words) await page.type(page.get('composer-input'), words)
  expect(page.get('send').getAttribute('disabled')).toBeNull()
  await page.click('send')
  await page.until(() => usePeopleMessages.getState().byChat[CHAT]?.items.length, 'the comment shows')
  return { page, up }
}

test('a comment with words, sent while its file uploads: posted with the file once it is up', async () => {
  const { page, up } = await sendWith('see the notes')
  try {
    const mine = usePeopleMessages.getState().byChat[CHAT]!.items[0]!
    expect(mine.local).toMatchObject({ state: 'sending', uploads: [up.id] })
    expect(sendUpload(up.id)?.status).toBe('uploading')
    expect(posts.filter((p) => typeof p.body?.clientId === 'string')).toHaveLength(0)
    reportUpload(up.id, { status: 'done', attachment: att })
    await page.until(() => posts.some((p) => typeof p.body?.clientId === 'string'), 'posted')
    expect(posts.find((p) => typeof p.body?.clientId === 'string')!.body).toMatchObject({ content: 'see the notes', attachmentIds: [att.id] })
  } finally { await page.unmount() }
})

test('a comment of a file alone is not lost: it is posted with the file', async () => {
  const { page, up } = await sendWith('')
  try {
    reportUpload(up.id, { status: 'done', attachment: att })
    await page.until(() => posts.some((p) => typeof p.body?.clientId === 'string'), 'posted')
    expect(posts.find((p) => typeof p.body?.clientId === 'string')!.body).toMatchObject({ content: '', attachmentIds: [att.id] })
  } finally { await page.unmount() }
})
