// One team chat room for the e2e specs (the mock server lists no rooms: test/mock/server.ts listRooms): its REST answers
// through page.route, contract-shaped, and the messages sent to it kept for the spec to read. The signed-in owner (olga)
// is a member; the others are people of this room only (not in the directory).
import type { Page } from '@playwright/test'
import { reportBrowserAnswers } from './coverage-report'

export const ROOM_ID = '019a5f00-0000-7000-8000-00000000a001'
const T0 = Date.parse('2026-11-05T09:00:00.000Z')
const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
let seq = 100

export interface MockRoom {
  /** the bodies of POST /api/rooms/:id/messages, in order */
  sent: { body: string; mentions: string[]; mentionsAll?: boolean; threadRootId?: string | null; alsoInRoom?: boolean; showMessages?: string[]; linkOnly?: boolean }[]
  /** the bodies of POST …/message-links/audience, in order (message links: the box's question) */
  asked: { links: { roomId: string; messageId: string }[]; threadRootId?: string }[]
  /** POST …/messages/:id/hide-preview, in order */
  hidden: { messageId: string; linkedMessageId: string }[]
  /** the reactions put on or taken off (PUT …/reactions), in order */
  reacted: { messageId: string; emoji: string; on: boolean }[]
  /** a message put into the room as the server would have it (an answer shared from the side chat): in its thread or
   * in the timeline, read back by later GETs; the contract-shaped message */
  add: (m: { author: { id: string; name: string }; body: string; threadRootId?: string; extra?: Record<string, unknown> }) => Record<string, unknown> & { id: string }
}

/** A message of the room; `threadRootId`: a reply in that message's thread (in the thread, not the timeline); `extra`:
 * more contract fields as they are (reactions, a thread's summary, …). */
export interface MockMessage { id: string; author: { id: string; name: string }; body: string; mentions?: string[]; threadRootId?: string; extra?: Record<string, unknown> }

/** `kind`: the room's kind ('group' by default; 'all' for the everyone room, 'dm' for a 1:1 chat); `room`: fields of the room as they are (its name, threads with new replies, …). A PATCH of the
 * room (my notification level) answers with the room changed. `me`: who is signed in and sends (the owner olga by
 * default; a guest made with /__test/guest, for a guest's own view). `audience`: what POST …/message-links/audience
 * answers (default: nothing to ask). */
export async function routeRoom(page: Page, o: { members: { id: string; name: string }[]; messages?: MockMessage[]; kind?: 'group' | 'team' | 'all' | 'dm'; room?: Record<string, unknown>; me?: { id: string; name: string }; audience?: Record<string, unknown>[] }): Promise<MockRoom> {
  // its answers count for the feature map (docs/FEATURES.md) like the mock server's
  reportBrowserAnswers(page)
  const state: MockRoom = { sent: [], reacted: [], asked: [], hidden: [], add: () => { throw new Error('not yet') } }
  // the reactions each message has now (mine only: olga is the only one reacting here)
  const mine = new Map<string, string[]>()
  const me = o.me ?? { id: 'olga', name: 'Olga' }
  const members = [me, ...o.members]
  const message = (m: { id: string; author: { id: string; name: string } | null; body: string; mentions?: string[]; mentionsAll?: boolean; threadRootId?: string; extra?: Record<string, unknown> }, n: number) => ({
    id: m.id, roomId: ROOM_ID, seq: n, authorKind: 'user', author: m.author, askedBy: null, visibility: 'room', body: m.body, replyTo: null,
    mentions: m.mentions ?? [], ...(m.mentionsAll ? { mentionsAll: true } : {}), files: [], createdAt: at(n), editedAt: null, deletedAt: null,
    ...(m.threadRootId ? { threadRootId: m.threadRootId } : {}), ...(m.extra ?? {}),
  })
  const all = (o.messages ?? []).map((m, i) => message(m, i + 1))
  const messages = all.filter((m) => !('threadRootId' in m))
  const replies = (root: string) => all.filter((m) => (m as { threadRootId?: string }).threadRootId === root)
  const last = Math.max(0, ...messages.map((m) => m.seq))
  const room = {
    id: ROOM_ID, kind: o.kind ?? 'group', name: o.kind === 'all' || o.kind === 'dm' ? null : '디자인 리뷰', canRename: true, managerId: 'olga', groupId: null, memberCount: members.length,
    peers: o.members.slice(0, 4), lastSeq: last, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false,
    lastReadSeq: last, lastMessage: null, muted: false, createdAt: at(-60), activityAt: at(messages.length),
    ...(o.room ?? {}),
  } as Record<string, unknown> & { lastSeq: number }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  state.add = (m) => {
    const n = ++seq
    const made = message({ id: `019a5f00-0000-7000-8000-${String(n).padStart(12, '0')}`, ...m }, n)
    all.push(made)
    if (!m.threadRootId) messages.push(made)
    return made
  }
  await page.route(/\/api\/rooms(\/|\?|$)/, async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const method = req.method()
    if (method === 'GET' && path === '/api/rooms') return route.fulfill(json({ items: [room] }))
    if (method === 'GET' && path === `/api/rooms/${ROOM_ID}`) return route.fulfill(json(room))
    if (method === 'GET' && path === `/api/rooms/${ROOM_ID}/messages`) return route.fulfill(json({ items: messages, nextCursor: null }))
    if (method === 'GET' && path === `/api/rooms/${ROOM_ID}/members`) return route.fulfill(json({ items: members.map((user) => ({ user, joinedAt: at(-60) })) }))
    // the room's Files list (server/src/rooms/search.ts listRoomFiles): the files of its messages, newest first
    if (method === 'GET' && path === `/api/rooms/${ROOM_ID}/files`) {
      const items = [...all].reverse().filter((m) => !m.deletedAt).flatMap((m) => ((m.files as Record<string, unknown>[] | undefined) ?? []).map((file) => ({ file, messageId: m.id, roomId: ROOM_ID, threadRootId: (m.threadRootId as string | undefined) ?? null, author: m.author, createdAt: m.createdAt })))
      return route.fulfill(json({ items, nextCursor: null }))
    }
    if (method === 'POST' && path === `/api/rooms/${ROOM_ID}/read`) return route.fulfill(json({ lastReadSeq: room.lastSeq, unreadCount: 0, mentioned: false }))
    if (method === 'PATCH' && path === `/api/rooms/${ROOM_ID}`) {
      const b = req.postDataJSON() as { notifyLevel?: string | null }
      if ('notifyLevel' in b) room.notify = { own: b.notifyLevel ?? null, byDefault: 'all', level: b.notifyLevel ?? 'all' }
      return route.fulfill(json(room))
    }
    const react = /^\/api\/rooms\/[^/]+\/messages\/([^/]+)\/reactions$/.exec(path)
    if (react && method === 'PUT') {
      const b = req.postDataJSON() as { emoji: string; on: boolean }
      state.reacted.push({ messageId: react[1]!, ...b })
      const list = (mine.get(react[1]!) ?? []).filter((e) => e !== b.emoji)
      if (b.on) list.push(b.emoji)
      mine.set(react[1]!, list)
      return route.fulfill(json({ reactions: list.map((emoji) => ({ emoji, count: 1, mine: true, users: [{ id: 'olga', name: 'Olga' }] })) }))
    }
    // message links: the box's question, and the sender's "Remove preview" (the message without that card)
    if (method === 'POST' && path === `/api/rooms/${ROOM_ID}/message-links/audience`) {
      state.asked.push(req.postDataJSON() as MockRoom['asked'][number])
      return route.fulfill(json({ items: o.audience ?? [] }))
    }
    const hide = /^\/api\/rooms\/[^/]+\/messages\/([^/]+)\/hide-preview$/.exec(path)
    if (hide && method === 'POST') {
      const b = req.postDataJSON() as { linkedMessageId: string }
      state.hidden.push({ messageId: hide[1]!, linkedMessageId: b.linkedMessageId })
      const m = all.find((x) => x.id === hide[1]) as Record<string, unknown> | undefined
      if (!m) return route.fulfill(json({ error: { code: 'not_found', message: 'not in this mock' } }, 404))
      // the chip stays (its place), the card goes
      m.linkPreviews = ((m.linkPreviews as { messageId: string }[] | undefined) ?? []).map((x) => (x.messageId === b.linkedMessageId ? { ...x, body: '', files: { count: 0 }, removed: true } : x))
      return route.fulfill(json(m))
    }
    // an edit of my own message: its new text, marked edited
    const edited = /^\/api\/rooms\/[^/]+\/messages\/([^/]+)$/.exec(path)
    if (edited && method === 'PATCH') {
      const b = req.postDataJSON() as { body: string; mentions: string[]; mentionsAll?: boolean }
      const m = all.find((x) => x.id === edited[1]) as Record<string, unknown> | undefined
      if (!m) return route.fulfill(json({ error: { code: 'not_found', message: 'not in this mock' } }, 404))
      Object.assign(m, { body: b.body, mentions: b.mentions, editedAt: new Date(T0 + 30 * 60_000).toISOString() })
      return route.fulfill(json(m))
    }
    const thread = /^\/api\/rooms\/[^/]+\/messages\/([^/]+)\/thread(\/read)?$/.exec(path)
    const root = thread && messages.find((m) => m.id === thread[1])
    if (thread && root && method === 'GET' && !thread[2]) return route.fulfill(json({ root, items: replies(root.id), nextCursor: null }))
    if (thread && root && method === 'POST' && thread[2]) return route.fulfill(json({ lastReadSeq: room.lastSeq, room }))
    if (method === 'POST' && path === `/api/rooms/${ROOM_ID}/messages`) {
      const b = req.postDataJSON() as MockRoom['sent'][number]
      state.sent.push(b)
      const n = ++seq
      const id = `019a5f00-0000-7000-8000-${String(n).padStart(12, '0')}`
      // a reply comes back as one, and is in its thread when the thread is read again
      const sent = message({ id, author: me, body: b.body, mentions: b.mentions, mentionsAll: b.mentionsAll, ...(b.threadRootId ? { threadRootId: b.threadRootId, extra: b.alsoInRoom ? { alsoInRoom: true } : {} } : {}) }, n)
      if (b.threadRootId) all.push(sent)
      return route.fulfill(json(sent, 201))
    }
    return route.fulfill(json({ error: { code: 'not_found', message: 'not in this mock' } }, 404))
  })
  return state
}

/** One of several rooms for routeRooms: its kind and name, the other people in it, what is unread, how long ago its
 * last message came, and whether I hid it (docs/DECISIONS.md "대화 숨기기"). */
export interface MockRoomSpec {
  id: string
  kind: 'team' | 'all' | 'dm' | 'group'
  name: string | null
  peers: { id: string; name: string }[]
  unread?: number
  /** threads I follow there with replies I have not read (Room.threadsUnread) */
  threads?: number
  mentioned?: boolean
  muted?: boolean
  hidden?: boolean
  /** when I pinned it (docs/DECISIONS.md "Pinned conversations"); absent: not pinned */
  pinnedAt?: string
  /** a team room's group folder I can open (Room.groupFolder: the header's 📁 {group} button); absent: none */
  groupFolder?: string
  /** it still holds files of its own (Room.roomFiles: its Files list beside the folder button) */
  roomFiles?: true
  /** minutes before the fixed "now" of its last message (smaller: higher in the list) */
  ago: number
  last: string
}

export interface MockRooms {
  /** PUT /api/rooms/:id/hidden, in order */
  hidden: { roomId: string; hidden: boolean }[]
  /** POST /api/rooms/:id/leave, in order */
  left: string[]
  /** PATCH /api/rooms/:id bodies, in order */
  updated: { roomId: string; body: Record<string, unknown> }[]
  /** POST (true) and DELETE (false) /api/rooms/:id/pin, in order */
  pinned: { roomId: string; pinned: boolean }[]
}

/** Several rooms of every kind for the specs of the rooms' "⋯" and hidden rooms: GET /api/rooms and each room's own
 * reads (one message from the first other person, the members, no AI), and the changes a person makes to a room of
 * theirs (hide or show it, leave a group chat, its notification level, its name), answered as the server would,
 * contract-shaped.
 * The signed-in owner (olga) is in all of them. */
export async function routeRooms(page: Page, specs: MockRoomSpec[]): Promise<MockRooms> {
  reportBrowserAnswers(page)
  const state: MockRooms = { hidden: [], left: [], updated: [], pinned: [] }
  const NOW = Date.parse('2026-11-07T09:00:00.000Z')
  const when = (ago: number) => new Date(NOW - ago * 60_000).toISOString()
  const live = new Map(specs.map((s) => [s.id, { ...s, own: null as null | 'all' | 'mentions' | 'off' }]))
  const msgId = (i: number) => `019a5f00-0000-7000-8000-${String(900 + i).padStart(12, '0')}`
  const roomOf = (s: MockRoomSpec & { own: null | 'all' | 'mentions' | 'off' }, i: number) => {
    const byDefault = s.kind === 'team' || s.kind === 'all' ? 'mentions' : 'all'
    const level = s.own ?? byDefault
    return {
      id: s.id, kind: s.kind, name: s.name, canRename: s.kind === 'group', managerId: s.kind === 'group' ? 'olga' : null,
      groupId: s.kind === 'team' ? `019a5f00-0000-7000-8000-${String(800 + i).padStart(12, '0')}` : null,
      memberCount: s.peers.length + 1, peers: s.peers.slice(0, 4), lastSeq: 3, unreadCount: s.unread ?? 0, threadsUnread: s.threads ?? 0, nextThreadId: null,
      mentioned: !!s.mentioned, lastReadSeq: 3 - Math.min(3, s.unread ?? 0),
      lastMessage: { id: msgId(i), seq: 3, author: s.peers[0] ?? null, excerpt: s.last, fileCount: 0, deleted: false, createdAt: when(s.ago) },
      muted: !!s.muted || level === 'off', notify: { own: s.own, byDefault, level }, createdAt: when(600), activityAt: when(s.ago),
      ...(s.hidden ? { hidden: true } : {}),
      ...(s.pinnedAt ? { pinnedAt: s.pinnedAt } : {}),
      ...(s.groupFolder ? { groupFolder: s.groupFolder } : {}),
      ...(s.roomFiles ? { roomFiles: true } : {}),
    }
  }
  const all = () => [...live.values()].map((s) => roomOf(s, specs.findIndex((x) => x.id === s.id))).sort((a, b) => b.activityAt.localeCompare(a.activityAt))
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(/\/api\/rooms(\/|\?|$)/, async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const method = req.method()
    if (method === 'GET' && path === '/api/rooms') return route.fulfill(json({ items: all(), alerts: { threadReplies: true, quietHours: { on: false, start: '22:00', end: '08:00', weekends: false }, timeZone: 'Asia/Seoul' } }))
    const m = /^\/api\/rooms\/([^/]+)(?:\/(messages|members|ai|read|hidden|leave|pin|files))?$/.exec(path)
    const s = m && live.get(m[1]!)
    if (!m || !s) return route.fulfill(json({ error: { code: 'not_found', message: 'not in this mock' } }, 404))
    const i = specs.findIndex((x) => x.id === s.id)
    const what = m[2]
    if (method === 'GET' && !what) return route.fulfill(json(roomOf(s, i)))
    if (method === 'GET' && what === 'messages') {
      const author = s.peers[0] ?? { id: 'olga', name: 'Olga' }
      return route.fulfill(json({ items: [{ id: msgId(i), roomId: s.id, seq: 3, authorKind: 'user', author, askedBy: null, visibility: 'room', body: s.last, replyTo: null, mentions: [], files: [], createdAt: when(s.ago), editedAt: null, deletedAt: null }], nextCursor: null }))
    }
    if (method === 'GET' && what === 'members') return route.fulfill(json({ items: [{ id: 'olga', name: 'Olga' }, ...s.peers].map((user) => ({ user, joinedAt: when(600) })) }))
    if (method === 'GET' && what === 'ai') return route.fulfill(json({ answering: 0, mine: [] }))
    // the room's Files list: its one message has no file
    if (method === 'GET' && what === 'files') return route.fulfill(json({ items: [], nextCursor: null }))
    if (method === 'POST' && what === 'read') return route.fulfill(json({ lastReadSeq: 3, unreadCount: 0, mentioned: false }))
    if (method === 'PUT' && what === 'hidden') {
      const b = req.postDataJSON() as { hidden: boolean }
      state.hidden.push({ roomId: s.id, hidden: b.hidden })
      if (b.hidden && s.kind === 'group') return route.fulfill(json({ error: { code: 'forbidden', message: 'leave it instead' } }, 403))
      s.hidden = b.hidden
      // hiding unpins it, as the server does
      if (b.hidden) delete s.pinnedAt
      return route.fulfill(json(roomOf(s, i)))
    }
    // "상단에 고정" / "고정 해제" (server/src/rooms/service.ts pin): a hidden room is refused, as the server does
    if (what === 'pin' && (method === 'POST' || method === 'DELETE')) {
      state.pinned.push({ roomId: s.id, pinned: method === 'POST' })
      if (method === 'POST' && s.hidden) return route.fulfill(json({ error: { code: 'conflict', message: 'hidden' } }, 409))
      if (method === 'POST' && !s.pinnedAt) s.pinnedAt = new Date(Math.max(Date.now(), ...[...live.values()].map((x) => (x.pinnedAt ? Date.parse(x.pinnedAt) + 1 : 0)))).toISOString()
      if (method === 'DELETE') delete s.pinnedAt
      return route.fulfill(json(roomOf(s, i)))
    }
    if (method === 'POST' && what === 'leave') {
      state.left.push(s.id)
      live.delete(s.id)
      return route.fulfill({ status: 204, body: '' })
    }
    if (method === 'PATCH' && !what) {
      const b = req.postDataJSON() as Record<string, unknown>
      state.updated.push({ roomId: s.id, body: b })
      if ('notifyLevel' in b) s.own = (b.notifyLevel as typeof s.own) ?? null
      if ('name' in b) s.name = (b.name as string | null) ?? null
      return route.fulfill(json(roomOf(s, i)))
    }
    return route.fulfill(json({ error: { code: 'not_found', message: 'not in this mock' } }, 404))
  })
  return state
}
