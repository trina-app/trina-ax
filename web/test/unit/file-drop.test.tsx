// Files dropped anywhere on a column (components/FileDropZone.tsx, components/chat/ComposerFiles.tsx useFileDrop): one
// overlay while files from this computer are over it, which moving over the column's own parts never takes away (the
// count of enters and leaves, and `relatedTarget` where the browser gives it), off on a drop, on leaving, at the drag's
// end and on Esc; a drop goes to the box inside, the nearest column winning; the box's own refusals show instead of
// "여기에 놓으면 첨부돼요" and the drop does nothing; text, links and the app's own drags are not taken. On the room page:
// the room's column, the thread beside it and the ✦ side chat each take what is dropped on them. The page-wide guard
// (lib/fileDrop.ts) keeps a file dropped where nothing took it from replacing the app, and a picture dragged from the
// page itself (which Chromium carries as a file) is not taken as one.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ROOM_FILES_MAX, uuidv7, type Attachment, type Me, type RoomFile } from '@mycel/shared/api'
import Composer from '../../src/components/chat/Composer'
import { FileDropZone, useDropTarget } from '../../src/components/FileDropZone'
import { RoomComposer } from '../../src/components/rooms/RoomComposer'
import { translate, useLocaleStore } from '../../src/i18n'
import { filesOfDrop, guardFileDrops, withoutFolders } from '../../src/lib/fileDrop'
import { TEAM_FILE_DRAG_TYPE, forgetTeamAttach } from '../../src/lib/teamAttach'
import RoomPage from '../../src/pages/Room'
import { useChats } from '../../src/store/chats'
import { useRooms } from '../../src/store/rooms'
import { dropRoomUploads, forgetRoomUploads, setPlaceUploads, SIGN_OUT_WAIT_MS, uploadingIn, useRoomUploads } from '../../src/store/roomUploads'
import { fingerprint, unreadableFile, uploadErrorText } from '../../src/lib/upload'
import { UPLOADS_KEY } from '../../src/lib/localData'
import type { UploadProgress } from '../../src/lib/upload'
import { isBusy } from '../../src/lib/busy'
import { RoomUploadMark } from '../../src/components/nav/RoomsList'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { FakeEvent, installDom, mount, removeDom, type FakeElement, type Mounted } from './dom-host'
import { CHAT } from './fixtures'
import { at, BEN, ME, message, room } from './rooms-fixtures'

const ko = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('ko', k, p)
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const realFetch = globalThis.fetch
const realXhr = globalThis.XMLHttpRequest

const pdf = (name = 'brief.pdf') => new File(['%PDF-1.4 acme'], name, { type: 'application/pdf' })
type Dt = { types: string[]; files: File[]; dropEffect: string; getData: (type: string) => string }
/** a drag of files from this computer (a screenshot from the desktop) */
const filesDrag = (list: File[] = [pdf()]): Dt => ({ types: ['Files'], files: list, dropEffect: 'none', getData: () => '' })
/** a drag of selected text or a link (inside the app or from another window) */
const textDrag = (): Dt => ({ types: ['text/plain', 'text/uri-list'], files: [], dropEffect: 'none', getData: () => 'https://example.com' })
/** a team file dragged from the file screen, a preview or a message */
const teamDrag = (): Dt => ({ types: [TEAM_FILE_DRAG_TYPE, 'text/plain'], files: [], dropEffect: 'none', getData: (t) => (t === TEAM_FILE_DRAG_TYPE ? 'shared/brief.pdf' : 'brief.pdf') })

type DragEv = FakeEvent & { dataTransfer: Dt; relatedTarget: FakeElement | null }
/** one drag event on an element, as the browser fires it (bubbling, cancelable), inside act */
async function fire(el: FakeElement | { dispatchEvent(e: FakeEvent): boolean }, type: string, dt: Dt, relatedTarget: FakeElement | null = null): Promise<DragEv> {
  const e = Object.assign(new FakeEvent(type, { bubbles: true, cancelable: true }), { dataTransfer: dt, relatedTarget }) as DragEv
  await act(async () => { el.dispatchEvent(e) })
  return e
}
const overlays = (m: Mounted) => [...m.container.ownerDocument!.body.querySelectorAll('[data-testid="drop-overlay"]')]
const overlayText = (m: Mounted) => overlays(m)[0]?.textContent ?? null

beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'ko' }) })
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }) })

/** a box inside the zone (as the room's or the AI chat's box registers itself), with what it got */
function Box({ got, refuse, id = 'box' }: { got: File[][]; refuse?: string; id?: string }) {
  const inZone = useDropTarget({ files: (f) => void got.push(f), refusal: () => refuse ?? null })
  return <div data-testid={id} data-in-zone={inZone ? 'yes' : 'no'}><span data-testid={`${id}-text`}>box</span></div>
}
/** a column: a header, a list with a message, the box */
function Column({ got, refuse, box = true, empty }: { got: File[][]; refuse?: string; box?: boolean; empty?: string }) {
  return (
    <FileDropZone data-testid="zone" empty={empty}>
      <header data-testid="header"><h1 data-testid="title">acme</h1></header>
      <ul data-testid="list"><li data-testid="msg">hello</li></ul>
      {box && <Box got={got} refuse={refuse} />}
    </FileDropZone>
  )
}

describe('a column that takes files', () => {
  test('files over it: one overlay, "여기에 놓으면 첨부돼요"; moving over its own parts never takes it away; leaving does', async () => {
    const got: File[][] = []
    const m = await mount(<><Column got={got} /><p data-testid="outside">elsewhere</p></>)
    try {
      expect(m.get('box').getAttribute('data-in-zone')).toBe('yes')
      const dt = filesDrag()
      // enters on the title
      await fire(m.get('title'), 'dragenter', dt)
      expect(overlays(m)).toHaveLength(1)
      expect(overlayText(m)).toBe(ko('drop.here'))
      const over = await fire(m.get('title'), 'dragover', dt)
      expect(over.defaultPrevented).toBe(true)
      expect(dt.dropEffect).toBe('copy')
      // Chromium: the next element is entered, then the last one left, saying where the pointer went
      await fire(m.get('msg'), 'dragenter', dt)
      expect(overlays(m)).toHaveLength(1)
      await fire(m.get('title'), 'dragleave', dt, m.get('msg'))
      expect(overlays(m)).toHaveLength(1)
      await fire(m.get('msg'), 'dragover', dt)
      // Safari: no relatedTarget on a leave; the count of enters and leaves keeps it
      await fire(m.get('box-text'), 'dragenter', dt)
      await fire(m.get('msg'), 'dragleave', dt, null)
      expect(overlays(m)).toHaveLength(1)
      // out of the column
      await fire(m.get('outside'), 'dragenter', dt)
      await fire(m.get('box-text'), 'dragleave', dt, m.get('outside'))
      expect(overlays(m)).toHaveLength(0)
      // again, and out without relatedTarget: the last leave of the count
      await fire(m.get('msg'), 'dragenter', dt)
      expect(overlays(m)).toHaveLength(1)
      await fire(m.get('msg'), 'dragleave', dt, null)
      expect(overlays(m)).toHaveLength(0)
      expect(got).toEqual([])
    } finally { await m.unmount() }
  })

  test('a drop anywhere on it goes to the box, as a drop on the box; the overlay goes', async () => {
    const got: File[][] = []
    const m = await mount(<Column got={got} />)
    try {
      const shot = new File([new Uint8Array([137, 80, 78, 71])], 'screenshot.png', { type: 'image/png' })
      const dt = filesDrag([shot])
      await fire(m.get('msg'), 'dragenter', dt)
      await fire(m.get('msg'), 'dragover', dt)
      const drop = await fire(m.get('msg'), 'drop', dt)
      expect(drop.defaultPrevented).toBe(true)
      expect(got).toEqual([[shot]])
      expect(overlays(m)).toHaveLength(0)
      // on the header too
      await fire(m.get('title'), 'dragenter', dt)
      await fire(m.get('title'), 'drop', dt)
      expect(got).toHaveLength(2)
    } finally { await m.unmount() }
  })

  test('Esc, the end of the drag and the pointer somewhere else on the page put the overlay away', async () => {
    const got: File[][] = []
    const m = await mount(<><Column got={got} /><p data-testid="outside">elsewhere</p></>)
    try {
      const dt = filesDrag()
      await fire(m.get('msg'), 'dragenter', dt)
      expect(overlays(m)).toHaveLength(1)
      await act(async () => { window.dispatchEvent(new FakeEvent('keydown', { key: 'Escape' }) as never) })
      expect(overlays(m)).toHaveLength(0)
      await fire(m.get('msg'), 'dragenter', dt)
      await act(async () => { window.dispatchEvent(new FakeEvent('dragend') as never) })
      expect(overlays(m)).toHaveLength(0)
      // the element it was over went away without a leave: the next dragover outside puts it away
      await fire(m.get('msg'), 'dragenter', dt)
      await fire(m.get('outside'), 'dragover', dt)
      expect(overlays(m)).toHaveLength(0)
      // a drop outside it does too
      await fire(m.get('msg'), 'dragenter', dt)
      await fire(m.get('outside'), 'drop', dt)
      expect(overlays(m)).toHaveLength(0)
      // the drag left the window over one of its parts that went away meanwhile (no leave reached the column): the next
      // pointer move, which never comes while a drag lasts
      await fire(m.get('msg'), 'dragenter', dt)
      await fire(m.get('title'), 'dragenter', dt)
      expect(overlays(m)).toHaveLength(1)
      await fire(m.get('title'), 'dragleave', dt, null)
      expect(overlays(m)).toHaveLength(1)
      await act(async () => { window.dispatchEvent(new FakeEvent('pointermove') as never) })
      expect(overlays(m)).toHaveLength(0)
      expect(got).toEqual([])
    } finally { await m.unmount() }
  })

  test('text, a link or a team file dragged over it: no overlay, nothing taken, the browser keeps its way', async () => {
    const got: File[][] = []
    const m = await mount(<Column got={got} />)
    try {
      for (const dt of [textDrag(), teamDrag()]) {
        await fire(m.get('msg'), 'dragenter', dt)
        const over = await fire(m.get('msg'), 'dragover', dt)
        expect(overlays(m)).toHaveLength(0)
        expect(over.defaultPrevented).toBe(false)
        const drop = await fire(m.get('msg'), 'drop', dt)
        expect(drop.defaultPrevented).toBe(false)
      }
      expect(got).toEqual([])
    } finally { await m.unmount() }
  })

  test('the box would refuse the drop: the overlay says why, no drop is offered, a drop does nothing', async () => {
    const got: File[][] = []
    const full = ko('rooms.tooMany', { n: ROOM_FILES_MAX })
    const m = await mount(<Column got={got} refuse={full} />)
    try {
      const dt = filesDrag()
      await fire(m.get('msg'), 'dragenter', dt)
      expect(overlayText(m)).toBe(full)
      expect(overlays(m)[0]!.getAttribute('data-refused')).toBe('')
      expect(overlayText(m)).not.toContain(ko('drop.here'))
      await fire(m.get('msg'), 'dragover', dt)
      expect(dt.dropEffect).toBe('none')
      // taken all the same, so the browser does not open the file in place of the app
      const drop = await fire(m.get('msg'), 'drop', dt)
      expect(drop.defaultPrevented).toBe(true)
      expect(got).toEqual([])
    } finally { await m.unmount() }
  })

  test('no box in the column (a thread that takes no reply, a chat in the trash): its own reason', async () => {
    const m = await mount(<Column got={[]} box={false} />)
    try {
      await fire(m.get('msg'), 'dragenter', filesDrag())
      expect(overlayText(m)).toBe(ko('drop.noBox'))
    } finally { await m.unmount() }
    const n = await mount(<Column got={[]} box={false} empty={ko('drop.trashed')} />)
    try {
      await fire(n.get('msg'), 'dragenter', filesDrag())
      expect(overlayText(n)).toBe(ko('drop.trashed'))
    } finally { await n.unmount() }
  })

  test('the nearest column wins: one overlay, on the column the pointer is over; its box gets the drop', async () => {
    const outer: File[][] = [], inner: File[][] = []
    const m = await mount(
      <FileDropZone data-testid="outer">
        <p data-testid="outer-text">room</p>
        <Box got={outer} id="outer-box" />
        <FileDropZone data-testid="inner">
          <p data-testid="inner-text">thread</p>
          <Box got={inner} id="inner-box" />
        </FileDropZone>
      </FileDropZone>,
    )
    try {
      const dt = filesDrag()
      await fire(m.get('inner-text'), 'dragenter', dt)
      await fire(m.get('inner-text'), 'dragover', dt)
      expect(overlays(m)).toHaveLength(1)
      expect(m.get('inner').contains(overlays(m)[0]!)).toBe(true)
      // over the outer column's own part: its overlay, the inner one goes
      await fire(m.get('outer-text'), 'dragenter', dt)
      await fire(m.get('inner-text'), 'dragleave', dt, m.get('outer-text'))
      await fire(m.get('outer-text'), 'dragover', dt)
      expect(overlays(m)).toHaveLength(1)
      expect(m.get('inner').contains(overlays(m)[0]!)).toBe(false)
      // back in: the inner one again
      await fire(m.get('inner-box-text'), 'dragenter', dt)
      await fire(m.get('outer-text'), 'dragleave', dt, m.get('inner-box-text'))
      await fire(m.get('inner-box-text'), 'dragover', dt)
      expect(overlays(m)).toHaveLength(1)
      expect(m.get('inner').contains(overlays(m)[0]!)).toBe(true)
      await fire(m.get('inner-box-text'), 'drop', dt)
      expect([inner.length, outer.length]).toEqual([1, 0])
      expect(overlays(m)).toHaveLength(0)
    } finally { await m.unmount() }
  })
})

describe('the AI chat box in its page\'s column', () => {
  test('a file dropped on the page goes into the box; someone who may not write a shared chat\'s project folder is told why and nothing goes', async () => {
    for (const allowed of [true, false]) {
      const m = await mount(
        <FileDropZone data-testid="page">
          <p data-testid="answer">an answer</p>
          <Composer draftId={`project:drop-${allowed}-${crypto.randomUUID()}`} ensureChat={async () => CHAT} running={false} onSend={async () => {}} onStop={async () => {}}
            engine={{ engine: undefined, model: undefined }} sharedUploads={{ audience: 3, allowed }} />
        </FileDropZone>,
      )
      try {
        const dt = filesDrag()
        await fire(m.get('answer'), 'dragenter', dt)
        expect(overlayText(m)).toBe(allowed ? ko('drop.here') : ko('drop.noComputer'))
        // over the box too: the column's overlay, not the box's own highlight
        await fire(m.get('composer-input'), 'dragenter', dt)
        await fire(m.get('answer'), 'dragleave', dt, m.get('composer-input'))
        await fire(m.get('composer-input'), 'dragover', dt)
        expect(overlays(m)).toHaveLength(1)
        expect(m.get('composer').getAttribute('class')).not.toContain('ring-accent')
        expect(dt.dropEffect).toBe(allowed ? 'copy' : 'none')
        if (!allowed) {
          const drop = await fire(m.get('composer-input'), 'drop', dt)
          expect(drop.defaultPrevented).toBe(true)
          await m.settle(30)
          expect(m.find('attachment-chip')).toBeNull()
        }
      } finally { await m.unmount() }
    }
  })
})

// ---------------- the room page ----------------

const r = room({ name: 'acme-design', lastSeq: 1, lastReadSeq: 1 })
const root = message({ roomId: r.id, seq: 1, author: BEN, body: 'THE ROOT', thread: { replyCount: 0, lastReplyAt: null, repliers: [], newReplies: false } })
let roomUploads: string[] = []
let chatUploads: { chatId: string; name: string }[] = []

/** uploads go through XMLHttpRequest (lib/xhr.ts: they report their progress): the side chat's attachments, and a
 * room's files (POST /api/rooms/:id/files, which carries no chatId) */
class FakeXhr {
  upload = { onprogress: null as unknown, onload: null as (() => void) | null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  responseType = ''
  withCredentials = false
  status = 0
  response: Blob | null = null
  url = ''
  open(_method: string, url: string) { this.url = url }
  setRequestHeader() {}
  getResponseHeader(k: string) { return k.toLowerCase() === 'content-type' ? 'application/json' : null }
  send(body: FormData) {
    const name = String(body.get('name')), chatId = String(body.get('chatId'))
    const toRoom = /\/api\/rooms\/[^/]+\/files$/.test(new URL(this.url, 'http://team.localhost').pathname)
    if (toRoom) roomUploads.push(name)
    else chatUploads.push({ chatId, name })
    const a: Attachment | RoomFile = toRoom
      ? { id: uuidv7(), name, size: Number(body.get('size')), mime: 'application/pdf', kind: 'pdf', thumb: false }
      : { id: uuidv7(), name, path: `users/${ME.id}/.attachments/${chatId}/${name}`, size: Number(body.get('size')), mime: 'application/pdf', kind: 'pdf' }
    const answer = () => {
      this.upload.onload?.()
      this.status = 201
      this.response = new Blob([JSON.stringify(a)], { type: 'application/json' })
      this.onload?.()
    }
    // a room upload that takes its time (heldRoomUploads): answered when the test lets it
    if (toRoom && heldRoomUploads) heldRoomUploads.push(answer)
    else setTimeout(answer, 0)
  }
  abort() { xhrAborts++; this.onabort?.() }
}
/** room uploads wait here until a test answers them (null: answered at once) */
let heldRoomUploads: (() => void)[] | null = null
let xhrAborts = 0

function serve() {
  roomUploads = []
  chatUploads = []
  const side = uuidv7()
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://team.localhost')
    const method = init?.method ?? 'GET'
    const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
    const base = `/api/rooms/${r.id}`
    if (method === 'GET' && u.pathname === `${base}/messages`) return json({ items: [root], nextCursor: null })
    if (method === 'GET' && u.pathname === `${base}/members`) return json({ items: [ME, BEN].map((user) => ({ user, joinedAt: at(-60) })) })
    if (method === 'GET' && u.pathname === `${base}/ai`) return json({ answering: 0, mine: [] })
    if (method === 'GET' && u.pathname === `${base}/ai/requests`) return json({ items: [] })
    if (method === 'GET' && u.pathname === `${base}/messages/${root.id}/thread`) return json({ root, items: [], nextCursor: null })
    if (method === 'POST' && u.pathname === `${base}/files`) {
      const f = (init!.body as FormData).get('file') as File
      roomUploads.push(f.name)
      return json({ id: uuidv7(), name: f.name, size: f.size, mime: 'application/pdf', kind: 'pdf', thumb: false }, 201)
    }
    if (method === 'GET' && u.pathname === '/api/chats') return json({ items: [], nextCursor: null })
    if (method === 'POST' && u.pathname === '/api/chats') return json({ id: side, projectId: null, title: '', engine: 'claude-code', model: null, createdAt: at(1), updatedAt: at(1), deletedAt: null, runState: 'idle', sideRoomId: r.id })
    return json({ error: { code: 'not_found', message: 'not here' } }, 404)
  }) as typeof fetch
  return { side }
}

const chipsIn = (m: Mounted, testId: string, chip: string) => [...m.get(testId).querySelectorAll(`[data-testid="${chip}"]`)]
const roomChips = (m: Mounted) => chipsIn(m, 'room-composer', 'room-file-chip')
/** the room page at `path` (/rooms/:id, or a thread: /rooms/:id/t/:root) */
const page = (path: string) => mount(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/rooms/:roomId" element={<RoomPage />} />
      <Route path="/rooms/:roomId/t/:messageId" element={<RoomPage />} />
    </Routes>
  </MemoryRouter>,
)
/** files dragged in over an element and dropped there */
async function dropOn(el: FakeElement, list: File[]) {
  const dt = filesDrag(list)
  await fire(el, 'dragenter', dt)
  await fire(el, 'dragover', dt)
  return fire(el, 'drop', dt)
}

describe('the room page', () => {
  beforeAll(() => { globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest })
  afterAll(() => { globalThis.XMLHttpRequest = realXhr })
  afterEach(() => {
    globalThis.fetch = realFetch
    useSession.setState({ status })
    useRooms.getState().reset()
    useChats.getState().reset()
    // a box's files are kept above the room (store/roomUploads.ts): each test starts with none
    useRoomUploads.setState({ byPlace: {} })
    heldRoomUploads = null
    forgetTeamAttach()
  })
  const signIn = () => useSession.setState({ status: { kind: 'signed-in', me: { user: { id: ME.id, name: ME.name }, server: { allChatsConfidential: false } } as unknown as Me } })

  test('a file dropped on the messages or the header goes into the room\'s box; one dropped on the thread beside it into the thread\'s', async () => {
    signIn()
    serve()
    useRooms.setState({ rooms: [r], loaded: true })
    const m = await page(`/rooms/${r.id}/t/${root.id}`)
    try {
      await m.until(() => m.find('thread-count') && m.find('room-message'), 'the room and its thread')
      const boxes = () => [...m.container.querySelectorAll('[data-testid="room-composer"]')]
      await m.until(() => boxes().length === 2, 'both boxes')
      const [roomBox, threadBox] = [m.get('room').querySelector('[data-testid="room-composer"]')!, m.get('room-thread').querySelector('[data-testid="room-composer"]')!]
      const chips = (box: FakeElement) => [...box.querySelectorAll('[data-testid="room-file-chip"]')]
      // the message list, as the teammate asked
      const drop = await dropOn(m.get('room-scroller'), [pdf('screenshot.pdf')])
      expect(drop.defaultPrevented).toBe(true)
      await m.until(() => chips(roomBox)[0]?.getAttribute('data-status') === 'done', 'the room box\'s chip')
      expect(chips(threadBox)).toHaveLength(0)
      // the room's header
      await dropOn(m.get('room-title'), [pdf('header.pdf')])
      await m.until(() => chips(roomBox).length === 2, 'a second chip in the room box')
      // the thread beside it: its own box
      await dropOn(m.get('thread-scroller'), [pdf('reply.pdf')])
      await m.until(() => chips(threadBox)[0]?.getAttribute('data-status') === 'done', 'the thread box\'s chip')
      expect(chips(roomBox)).toHaveLength(2)
      expect(roomUploads).toEqual(['screenshot.pdf', 'header.pdf', 'reply.pdf'])
      expect(overlays(m)).toHaveLength(0)
    } finally { await m.unmount() }
  })

  test('the room\'s box full: the overlay says so and the drop adds nothing', async () => {
    signIn()
    serve()
    useRooms.setState({ rooms: [r], loaded: true })
    const m = await page(`/rooms/${r.id}`)
    try {
      await m.until(() => m.find('room-message'), 'the room')
      await dropOn(m.get('room-scroller'), Array.from({ length: ROOM_FILES_MAX }, (_, i) => pdf(`f${i}.pdf`)))
      await m.until(() => roomChips(m).length === ROOM_FILES_MAX, 'a full box')
      const dt = filesDrag([pdf('one-more.pdf')])
      await fire(m.get('room-scroller'), 'dragenter', dt)
      expect(overlayText(m)).toBe(ko('rooms.tooMany', { n: ROOM_FILES_MAX }))
      await fire(m.get('room-scroller'), 'drop', dt)
      await m.settle(30)
      expect(roomChips(m)).toHaveLength(ROOM_FILES_MAX)
      expect(roomUploads).not.toContain('one-more.pdf')
    } finally { await m.unmount() }
  })

  test('a file dropped on the ✦ side chat goes with my next question there; one dropped on the room, into the room\'s box', async () => {
    signIn()
    const { side } = serve()
    useRooms.setState({ rooms: [r], loaded: true })
    useRooms.getState().setSide(r.id, 'trina')
    const m = await page(`/rooms/${r.id}`)
    try {
      await m.until(() => m.find('side-chat-empty') && m.find('room-message'), 'the room and its side chat')
      const sideChips = () => chipsIn(m, 'side-chat-box', 'attachment-chip')
      await dropOn(m.get('side-chat-scroller'), [pdf('for-trina.pdf')])
      await m.until(() => sideChips()[0]?.getAttribute('data-status') === 'done', 'the side chat\'s chip')
      expect(chatUploads).toEqual([{ chatId: side, name: 'for-trina.pdf' }])
      expect(roomChips(m)).toHaveLength(0)
      expect(roomUploads).toEqual([])
      // the side chat's header is the side chat's too
      await dropOn(m.get('side-chat-room'), [pdf('also-trina.pdf')])
      await m.until(() => sideChips().length === 2, 'a second chip in the side chat')
      // the room's column: the room's box
      await dropOn(m.get('room-scroller'), [pdf('for-the-room.pdf')])
      await m.until(() => roomChips(m)[0]?.getAttribute('data-status') === 'done', 'the room box\'s chip')
      expect(sideChips()).toHaveLength(2)
      expect(roomUploads).toEqual(['for-the-room.pdf'])
    } finally { await m.unmount() }
  })

  test('a room box outside every column still takes a drop on itself; text dragged on it is left alone', async () => {
    signIn()
    serve()
    const m = await mount(<RoomComposer roomId={r.id} members={[ME, BEN]} meId={ME.id} onSent={() => {}} />)
    try {
      const box = m.get('room-composer')
      const text = await fire(box, 'dragover', textDrag())
      expect(text.defaultPrevented).toBe(false)
      await fire(box, 'dragenter', filesDrag())
      expect(box.getAttribute('class')).toContain('ring-2')
      await dropOn(box, [pdf('on-the-box.pdf')])
      await m.until(() => roomChips(m)[0]?.getAttribute('data-status') === 'done', 'the chip')
      expect(roomUploads).toEqual(['on-the-box.pdf'])
      expect(box.getAttribute('class')).not.toContain('ring-2')
    } finally { await m.unmount() }
  })

  // a large file takes minutes: opening another room used to stop it and drop every piece the server had
  test('a file still going up when I open another room goes on: its row says so, the other room\'s box is empty, and it waits in its own box, not sent', async () => {
    signIn()
    serve()
    const sent: string[] = []
    const inner = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') !== 'GET') sent.push(`${init!.method} ${new URL(String(input), 'http://team.localhost').pathname}`)
      return inner(input, init)
    }) as typeof fetch
    heldRoomUploads = []
    xhrAborts = 0
    const other = room({ name: 'acme-sales', lastSeq: 1, lastReadSeq: 1 })
    const box = (roomId: string) => mount(<><RoomUploadMark roomId={r.id} /><RoomComposer roomId={roomId} members={[ME, BEN]} meId={ME.id} onSent={() => {}} /></>)
    let m = await box(r.id)
    await dropOn(m.get('room-composer'), [pdf('town-hall.mov')])
    await m.until(() => roomChips(m)[0]?.getAttribute('data-status') === 'uploading', 'the chip, going up')
    expect(m.find('room-upload-mark')).not.toBeNull()
    expect(isBusy('upload')).toBe(true)
    // another room: the upload is not stopped, and nothing of it shows in that room's box
    await m.unmount()
    m = await box(other.id)
    try {
      expect(xhrAborts).toBe(0)
      expect(roomChips(m)).toHaveLength(0)
      expect(m.find('room-upload-mark')?.getAttribute('aria-label')).toBe(translate(useLocaleStore.getState().locale, 'rooms.uploadingMark'))
      expect(uploadingIn(useRoomUploads.getState(), r.id)).toBe(true)
      expect(uploadingIn(useRoomUploads.getState(), other.id)).toBe(false)
      // it arrives while I am here
      await act(async () => { heldRoomUploads!.forEach((answer) => answer()) })
      await m.until(() => !m.find('room-upload-mark'), 'the mark to go')
      expect(isBusy('upload')).toBe(false)
      expect(roomChips(m)).toHaveLength(0)
    } finally { await m.unmount() }
    // back in its room: the chip is there, ready, and nothing was sent anywhere
    m = await box(r.id)
    try {
      expect(roomChips(m).map((c) => c.getAttribute('data-status'))).toEqual(['done'])
      expect(roomChips(m)[0]!.textContent).toContain('town-hall.mov')
      expect(sent.filter((c) => c.endsWith('/messages'))).toEqual([])
      expect(sent).toEqual([])
    } finally { await m.unmount() }
  })

  // checking a file of several GB takes a minute, and so can the server's last step: a spinner alone looked stuck
  test('a large file says what happens to it on its chip; a small one only spins', async () => {
    signIn()
    serve()
    const en = (key: Parameters<typeof translate>[1]) => translate(useLocaleStore.getState().locale, key)
    const big = { name: 'all-hands.mov', size: 3 * 1024 ** 3, type: 'video/quicktime' } as File
    const chip = (progress: UploadProgress | undefined, file = big) => act(() => setPlaceUploads(r.id, [{ key: 1, file, status: 'uploading', abort: new AbortController(), progress }]))
    const m = await mount(<RoomComposer roomId={r.id} members={[ME, BEN]} meId={ME.id} onSent={() => {}} />)
    try {
      const shown = () => m.find('room-file-progress')?.querySelector('[aria-hidden="true"]')?.textContent
      await chip({ phase: 'queued', loaded: 0, total: big.size })
      expect(shown()).toBe(en('files.waitingTurn'))
      await chip({ phase: 'hashing', loaded: big.size / 2, total: big.size })
      expect(shown()).toBe(en('files.checking'))
      await chip({ phase: 'uploading', loaded: big.size * 0.42, total: big.size })
      expect(shown()).toBe('42%')
      await chip({ phase: 'waiting', loaded: big.size * 0.42, total: big.size })
      expect(shown()).toBe(en('files.waitingConnection'))
      await chip({ phase: 'finishing', loaded: big.size, total: big.size })
      expect(shown()).toBe(en('files.finishing'))
      // a screen reader hears one fixed line with the name, not each step
      expect(m.find('room-file-progress')!.textContent).toContain(translate(useLocaleStore.getState().locale, 'rooms.uploading', { name: 'all-hands.mov' }))
      // a small one only spins, until there is a percent to show (a slow connection)
      const small = { name: 'note.txt', size: 100, type: 'text/plain' } as File
      await chip({ phase: 'uploading', loaded: 0, total: 100 }, small)
      expect(m.find('room-file-progress')).toBeNull()
      await chip({ phase: 'uploading', loaded: 10, total: 100 }, small)
      expect(shown()).toBe('10%')
    } finally { await m.unmount() }
  })

  // the server answers a drop only after a file it is putting in place is there: signing out must not sit and wait
  test('signing out does not wait for the server to drop a large upload: 2 s at most, the uploads stopped at once', async () => {
    signIn()
    serve()
    heldRoomUploads = []
    xhrAborts = 0
    const m = await mount(<RoomComposer roomId={r.id} members={[ME, BEN]} meId={ME.id} onSent={() => {}} />)
    try {
      await dropOn(m.get('room-composer'), [pdf('offsite.mov')])
      await m.until(() => roomChips(m)[0]?.getAttribute('data-status') === 'uploading', 'the chip, going up')
      // the server never answers the drop (it is still finishing the file)
      const store = (globalThis as { localStorage?: Storage }).localStorage
      const kept = new Map<string, string>()
      ;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
      const f = useRoomUploads.getState().byPlace[r.id]![0]!
      kept.set(UPLOADS_KEY, JSON.stringify({ [fingerprint(f.file, { kind: 'room', roomId: r.id, name: f.file.name })]: uuidv7() }))
      const deletes: string[] = []
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => { if (init?.method === 'DELETE') deletes.push(String(input)); return new Promise<Response>(() => {}) }) as unknown as typeof fetch
      try {
        const started = Date.now()
        let done = false
        const out = act(async () => { await dropRoomUploads(60); done = true })
        // stopped and gone before the wait is over
        expect(xhrAborts).toBe(1)
        expect(useRoomUploads.getState().byPlace).toEqual({})
        await out
        expect(done).toBe(true)
        expect(Date.now() - started).toBeLessThan(1500)
        expect(deletes).toHaveLength(1)
        expect(SIGN_OUT_WAIT_MS).toBeLessThanOrEqual(2000)
      } finally { (globalThis as { localStorage?: unknown }).localStorage = store }
    } finally { await m.unmount() }
  })

  test('signing out stops every upload and leaves no chip for the next person', async () => {
    signIn()
    serve()
    heldRoomUploads = []
    xhrAborts = 0
    const m = await mount(<RoomComposer roomId={r.id} members={[ME, BEN]} meId={ME.id} onSent={() => {}} />)
    try {
      await dropOn(m.get('room-composer'), [pdf('budget.pdf')])
      await m.until(() => roomChips(m)[0]?.getAttribute('data-status') === 'uploading', 'the chip, going up')
      await act(async () => { await dropRoomUploads() })
      expect(xhrAborts).toBe(1)
      expect(useRoomUploads.getState().byPlace).toEqual({})
      expect(roomChips(m)).toHaveLength(0)
      expect(isBusy('upload')).toBe(false)
    } finally { await m.unmount() }
  })

  test('a sign-in that ends any other way, and a room I am no longer in: the upload stops and its chip goes', async () => {
    signIn()
    serve()
    heldRoomUploads = []
    xhrAborts = 0
    const other = room({ name: 'acme-sales', lastSeq: 1, lastReadSeq: 1 })
    useRooms.setState({ rooms: [r, other], loaded: true })
    const start = async (name: string) => {
      const m = await mount(<RoomComposer roomId={r.id} members={[ME, BEN]} meId={ME.id} onSent={() => {}} />)
      await dropOn(m.get('room-composer'), [pdf(name)])
      await m.until(() => roomChips(m)[0]?.getAttribute('data-status') === 'uploading', 'the chip, going up')
      await m.unmount()
    }
    // taken out of the room (or it was archived) while I was elsewhere: no row is left to show it on
    await start('minutes.pdf')
    expect(uploadingIn(useRoomUploads.getState(), r.id)).toBe(true)
    await act(async () => { useRooms.setState({ rooms: [other] }) })
    expect(xhrAborts).toBe(1)
    expect(useRoomUploads.getState().byPlace).toEqual({})
    expect(isBusy('upload')).toBe(false)
    // the session expired, the server ended it, or another person signs in here (App.tsx dropPersonStores)
    useRooms.setState({ rooms: [r, other] })
    await start('salaries.pdf')
    forgetRoomUploads()
    expect(xhrAborts).toBe(2)
    expect(useRoomUploads.getState().byPlace).toEqual({})
    expect(isBusy('upload')).toBe(false)
    // the stopped upload's own ending writes nothing back
    await act(async () => { await new Promise((res) => setTimeout(res, 5)) })
    expect(useRoomUploads.getState().byPlace).toEqual({})
  })
})

// last: the guard stays on the window of this file's document
test('the page-wide guard: a file dropped where nothing took it is not opened in place of the app; text and links keep the browser\'s way; a target\'s own answer stands', async () => {
  const got: File[][] = []
  const m = await mount(<><Column got={got} /><p data-testid="outside">elsewhere</p></>)
  try {
    guardFileDrops(window)
    const dt = filesDrag()
    const over = await fire(m.get('outside'), 'dragover', dt)
    expect(over.defaultPrevented).toBe(true)
    expect(dt.dropEffect).toBe('none')
    expect((await fire(m.get('outside'), 'drop', dt)).defaultPrevented).toBe(true)
    for (const other of [textDrag(), teamDrag()]) {
      expect((await fire(m.get('outside'), 'dragover', other)).defaultPrevented).toBe(false)
      expect((await fire(m.get('outside'), 'drop', other)).defaultPrevented).toBe(false)
    }
    // over a column: its "copy" stays, and its drop goes to its box
    const into = filesDrag()
    await fire(m.get('msg'), 'dragover', into)
    expect(into.dropEffect).toBe('copy')
    await fire(m.get('msg'), 'drop', into)
    expect(got).toHaveLength(1)
    // a picture dragged from the page itself (Chromium puts it in as a file): not a file from this computer, no overlay,
    // nothing taken, the guard leaves it to the browser
    await act(async () => { m.get('msg').dispatchEvent(new FakeEvent('dragstart', { bubbles: true })) })
    const picture = filesDrag()
    await fire(m.get('msg'), 'dragenter', picture)
    expect((await fire(m.get('msg'), 'dragover', picture)).defaultPrevented).toBe(false)
    expect(overlays(m)).toHaveLength(0)
    expect((await fire(m.get('outside'), 'dragover', picture)).defaultPrevented).toBe(false)
    expect((await fire(m.get('msg'), 'drop', picture)).defaultPrevented).toBe(false)
    expect(got).toHaveLength(1)
    // its drag ended: files from the computer again
    await act(async () => { m.get('msg').dispatchEvent(new FakeEvent('dragend', { bubbles: true })) })
    await fire(m.get('msg'), 'dragenter', filesDrag())
    expect(overlays(m)).toHaveLength(1)
    await act(async () => { window.dispatchEvent(new FakeEvent('keydown', { key: 'Escape' }) as never) })
    // a page drag whose dragend never reached the window (its element went away): the next pointer move ends it
    await act(async () => { m.get('msg').dispatchEvent(new FakeEvent('dragstart', { bubbles: true })) })
    await fire(m.get('msg'), 'dragenter', filesDrag())
    expect(overlays(m)).toHaveLength(0)
    await act(async () => { window.dispatchEvent(new FakeEvent('pointermove') as never) })
    await fire(m.get('msg'), 'dragenter', filesDrag())
    expect(overlays(m)).toHaveLength(1)
  } finally { await m.unmount() }
})

// ---------------- folders dropped with files (TC-4483) ----------------
// A folder is no attachment: the browser hands it over as a File with no bytes, whose upload failed with "Couldn't reach
// the team server". Every box leaves the folders out, says so once per drop, and attaches the files beside them.

/** what reading a dropped folder's File does in a browser */
const notFound = () => Promise.reject(new DOMException('A requested file or directory could not be found.', 'NotFoundError'))
/** a dropped folder as the browser gives it: a File with no bytes and no type that cannot be read */
const folderFile = (name: string) => Object.assign(new File([], name), { arrayBuffer: notFound })
const txt = (name = 'notes.txt') => new File(['meeting notes'], name, { type: 'text/plain' })
type FolderDt = Dt & { items: { kind: string; getAsFile: () => File | null; webkitGetAsEntry: () => { isDirectory: boolean; isFile: boolean } | null }[] }
/** a drag of files and folders with each item's entry, as Chromium, WebKit, Firefox and the desktop app give it */
function folderDrag(folders: string[], list: File[]): FolderDt {
  const dirs = folders.map(folderFile)
  const item = (file: File, dir: boolean) => ({ kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: dir, isFile: !dir }) })
  return { ...filesDrag([...list, ...dirs]), items: [...list.map((f) => item(f, false)), ...dirs.map((f) => item(f, true))] }
}
async function dropDt(el: FakeElement, dt: Dt) {
  await fire(el, 'dragenter', dt)
  await fire(el, 'dragover', dt)
  return fire(el, 'drop', dt)
}
const folderToasts = () => useUi.getState().toasts.filter((x) => x.text === ko('composer.folders'))
/** how often the folders line was told: the same notice again folds into the one on screen with a count (store/ui.ts) */
const folderTold = () => folderToasts().reduce((n, x) => n + (x.count ?? 1), 0)

describe('folders are never attachments', () => {
  test('filesOfDrop: entries tell the folders, which are counted and left out; without entries every file comes back', () => {
    const dt = folderDrag(['photos', 'drafts', 'old'], [txt()])
    const got = filesOfDrop(dt as unknown as DataTransfer)
    expect(got.files.map((f) => f.name)).toEqual(['notes.txt'])
    expect(got.folders).toBe(3)
    // a browser without entries (the fake drags above, older engines): all of dt.files, withoutFolders sorts them
    const plain = filesOfDrop(filesDrag([txt(), folderFile('photos')]) as unknown as DataTransfer)
    expect(plain.files.map((f) => f.name)).toEqual(['notes.txt', 'photos'])
    expect(plain.folders).toBe(0)
  })

  test('withoutFolders: no bytes, no type and a failed read is a folder; an empty file, a typed file and one whose drop entry said "file" are not', async () => {
    const empty = new File([], 'LICENSE')
    const got = await withoutFolders([txt(), folderFile('photos'), empty, Object.assign(new File([], 'blank.txt', { type: 'text/plain' }), { arrayBuffer: notFound })])
    expect(got.files.map((f) => f.name)).toEqual(['notes.txt', 'LICENSE', 'blank.txt'])
    expect(got.folders).toBe(1)
    // an entry said it is a file: kept, even if it cannot be read (its upload then says so)
    const marked = folderFile('Makefile')
    filesOfDrop({ files: [marked], items: [{ kind: 'file', getAsFile: () => marked, webkitGetAsEntry: () => ({ isDirectory: false, isFile: true }) }] } as unknown as DataTransfer)
    expect((await withoutFolders([marked])).folders).toBe(0)
  })

  test('unreadableFile: a failed read is not a lost connection', () => {
    expect(unreadableFile(new DOMException('x', 'NotFoundError'))).toBe(true)
    expect(unreadableFile(new DOMException('x', 'NotReadableError'))).toBe(true)
    expect(unreadableFile(new DOMException('x', 'AbortError'))).toBe(false)
    expect(unreadableFile(new TypeError('Failed to fetch'))).toBe(false)
  })

  test('uploadErrorText: an unreadable file is named as such on every screen, a lost connection stays a lost connection', () => {
    expect(uploadErrorText(new DOMException('x', 'NotFoundError'), 'ko')).toBe(translate('ko', 'composer.unreadable'))
    expect(uploadErrorText(new DOMException('x', 'NotReadableError'), 'en')).toBe(translate('en', 'composer.unreadable'))
    expect(uploadErrorText(new TypeError('Failed to fetch'), 'ko')).toBe(translate('ko', 'error.network'))
  })

  test('every upload screen words its failures with uploadErrorText (QA 12-11: the file screen said "could not reach the team server" for an unreadable file)', () => {
    const src = (p: string) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8')
    for (const p of ['pages/Files.tsx', 'pages/Welcome.tsx', 'components/FolderUploads.tsx', 'components/chat/ComposerFiles.tsx', 'components/rooms/RoomComposer.tsx', 'lib/sendUploads.ts']) {
      expect(src(p), p).toContain('uploadErrorText(')
    }
  })
})

describe('folders dropped on each box', () => {
  beforeAll(() => { globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest })
  afterAll(() => { globalThis.XMLHttpRequest = realXhr })
  afterEach(() => {
    globalThis.fetch = realFetch
    useSession.setState({ status })
    useRooms.getState().reset()
    useChats.getState().reset()
    useRoomUploads.setState({ byPlace: {} })
    useUi.setState({ toasts: [] } as never)
    forgetTeamAttach()
  })
  const signIn = () => useSession.setState({ status: { kind: 'signed-in', me: { user: { id: ME.id, name: ME.name }, server: { allChatsConfidential: false } } as unknown as Me } })

  test('the room and the thread beside it: the file is attached, three folders add no chip and one line, nothing uploaded for them', async () => {
    signIn()
    serve()
    useRooms.setState({ rooms: [r], loaded: true })
    const m = await page(`/rooms/${r.id}/t/${root.id}`)
    try {
      await m.until(() => m.container.querySelectorAll('[data-testid="room-composer"]').length === 2, 'both boxes')
      const [roomBox, threadBox] = [m.get('room').querySelector('[data-testid="room-composer"]')!, m.get('room-thread').querySelector('[data-testid="room-composer"]')!]
      const chips = (box: FakeElement) => [...box.querySelectorAll('[data-testid="room-file-chip"]')]
      const drop = await dropDt(m.get('room-scroller'), folderDrag(['photos', 'drafts', 'old'], [txt()]))
      expect(drop.defaultPrevented).toBe(true)
      await m.until(() => chips(roomBox)[0]?.getAttribute('data-status') === 'done', 'the file\'s chip')
      await m.settle(30)
      expect(chips(roomBox)).toHaveLength(1)
      expect(roomUploads).toEqual(['notes.txt'])
      expect(folderTold()).toBe(1)
      // the thread's box: only a folder, so no chip at all, and its own one line
      await dropDt(m.get('thread-scroller'), folderDrag(['reports'], []))
      await m.settle(30)
      expect(chips(threadBox)).toHaveLength(0)
      expect(roomUploads).toEqual(['notes.txt'])
      expect(folderTold()).toBe(2)
    } finally { await m.unmount() }
  })

  test('a room box on its own, a browser without entries: the folder is told by its failed read; a picked folder is left out the same way', async () => {
    signIn()
    serve()
    const m = await mount(<RoomComposer roomId={r.id} members={[ME, BEN]} meId={ME.id} onSent={() => {}} />)
    try {
      await dropDt(m.get('room-composer'), filesDrag([txt(), folderFile('photos')]))
      await m.until(() => roomChips(m)[0]?.getAttribute('data-status') === 'done', 'the file\'s chip')
      await m.settle(30)
      expect(roomChips(m)).toHaveLength(1)
      expect(folderTold()).toBe(1)
      const input = m.get('room-file-input')
      Object.assign(input, { files: [folderFile('drafts')] })
      await act(async () => { input.dispatchEvent(new FakeEvent('change', { bubbles: true })) })
      await m.settle(30)
      expect(roomChips(m)).toHaveLength(1)
      expect(roomUploads).toEqual(['notes.txt'])
      expect(folderTold()).toBe(2)
    } finally { await m.unmount() }
  })

  test('a file the browser cannot read says so on its chip, not "Couldn\'t reach the team server"', async () => {
    signIn()
    serve()
    const m = await mount(<RoomComposer roomId={r.id} members={[ME, BEN]} meId={ME.id} onSent={() => {}} />)
    try {
      const gone = Object.assign(txt('moved.txt'), { arrayBuffer: () => Promise.reject(new DOMException('x', 'NotReadableError')) })
      await dropDt(m.get('room-composer'), filesDrag([gone]))
      await m.until(() => roomChips(m)[0]?.getAttribute('data-status') === 'failed', 'the failed chip')
      expect(roomChips(m)[0]!.textContent).toContain(ko('composer.unreadable'))
      expect(roomChips(m)[0]!.textContent).not.toContain(ko('error.network'))
      expect(folderTold()).toBe(0)
    } finally { await m.unmount() }
  })

  test('the ✦ side chat: the file goes with my next question, the folders add no chip and one line under the box', async () => {
    signIn()
    const { side } = serve()
    useRooms.setState({ rooms: [r], loaded: true })
    useRooms.getState().setSide(r.id, 'trina')
    const m = await page(`/rooms/${r.id}`)
    try {
      await m.until(() => m.find('side-chat-empty'), 'the side chat')
      await dropDt(m.get('side-chat-scroller'), folderDrag(['photos', 'drafts'], [txt()]))
      const sideChips = () => chipsIn(m, 'side-chat-box', 'attachment-chip')
      await m.until(() => sideChips()[0]?.getAttribute('data-status') === 'done', 'the side chat\'s chip')
      expect(sideChips()).toHaveLength(1)
      expect(chatUploads).toEqual([{ chatId: side, name: 'notes.txt' }])
      expect(m.get('side-chat-file-error').textContent).toBe(ko('composer.folders'))
    } finally { await m.unmount() }
  })

  test('the AI chat box in its page\'s column: the file is attached, the folders say one line, and a failed read has its own words', async () => {
    signIn()
    serve()
    const m = await mount(
      <FileDropZone data-testid="page">
        <p data-testid="answer">an answer</p>
        <Composer draftId={`project:folders-${crypto.randomUUID()}`} ensureChat={async () => CHAT} running={false} onSend={async () => {}} onStop={async () => {}} engine={{ engine: undefined, model: undefined }} />
      </FileDropZone>,
    )
    try {
      const chips = () => [...m.container.querySelectorAll('[data-testid="attachment-chip"]')]
      await dropDt(m.get('answer'), folderDrag(['photos', 'drafts', 'old'], [txt()]))
      await m.until(() => chips()[0]?.getAttribute('data-status') === 'done', 'the file\'s chip')
      expect(chips()).toHaveLength(1)
      expect(chatUploads.map((u) => u.name)).toEqual(['notes.txt'])
      const alert = () => [...m.container.querySelectorAll('[role="alert"]')].map((x) => x.textContent).filter(Boolean)
      expect(alert()).toContain(ko('composer.folders'))
      // a file that cannot be read: its own words on its chip
      const gone = Object.assign(txt('moved.txt'), { arrayBuffer: () => Promise.reject(new DOMException('x', 'NotFoundError')) })
      await dropDt(m.get('answer'), filesDrag([gone]))
      await m.until(() => chips()[1]?.getAttribute('data-status') === 'failed', 'the failed chip')
      expect(chips()[1]!.textContent).toContain(ko('composer.unreadable'))
    } finally { await m.unmount() }
  })
})
