// The service worker (tab 5 PWA; web/scripts/product-pages.ts fills the product name in at build): caches only hashed static files (/assets/*, /vendor/chunk-*). index.html, /api
// and the WebSocket always go to the network. The offline document is self-contained, with table text and the
// same bounded recovery-language policy as the app (injected at build). It reads origin storage in the page,
// never stores account content in this worker or its cache, and also works with an empty static cache.
// One cache per build: its name carries a hash of the build's file names (product-pages.ts), so a new build is a new
// worker, and activating it deletes every other cache: only the current build's files stay (one cache never pruned
// grew by about 15 MB a release). A tab still on the old build that asks for one of its files then gets the server's
// 404 and reloads once (web/src/lib/chunk-reload.ts).
const CACHE = 'mycel-static-__STATIC_BUILD__'
const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="mycel-offline" content="navigation-v1"><title>__PRODUCT_NAME_HTML__</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",system-ui,sans-serif;background:#fcfbf8;color:#14110f;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}
@media (prefers-color-scheme:dark){body{background:#0e0c0b;color:#f6f2ea}}button{margin-top:16px;padding:8px 16px;border-radius:8px;border:0;background:#e8521a;color:#14110f;font-size:15px}</style></head>
<body><main><h1 id="title" style="font-size:20px">__OFFLINE_TITLE__</h1><p id="hint">__OFFLINE_HINT__</p><button id="retry">__OFFLINE_RETRY__</button></main><script>__OFFLINE_SCRIPT__</script></body></html>`

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})

// hashed names only: /assets/* (Vite) and /vendor/chunk-* (the vendor entry files keep their names and revalidate)
const HASHED_VENDOR = /^\/vendor\/(chunk|asset)-[a-z0-9]+\.\w+$/
const isStatic = (url) => url.origin === self.location.origin && (url.pathname.startsWith('/assets/') || HASHED_VENDOR.test(url.pathname))

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname === '/api') return
  if (isStatic(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        const hit = await cache.match(req)
        if (hit) return hit
        const res = await fetch(req)
        if (res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {})
        return res
      })(),
    )
    return
  }
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => new Response(OFFLINE_HTML, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })),
    )
  }
})

// Push payloads contain opaque IDs and an event code only. Re-read the current session's
// opt-in, event preferences and own inbox before displaying anything; a stale device/account
// delivery, revoked permission, logged-out browser or offline server fails closed.
let pushEpoch = 0
const pushPending = new Set()
// chat.answer_done: an answer in my own AI chat needs me ("AI answers"); a click opens that chat (its id from the signed-in
// fetch of the notice, never from the payload)
// chat.shared: someone shared a chat with me by name ("Chats shared with me"); the title is who shared it and a click opens
// the chat, both from the signed-in fetch of the notice (never the chat's title, never from the payload)
const PUSH_PREF = { 'schedule.success': 'scheduleSuccess', 'schedule.failure': 'scheduleFailure', 'connection.reconnect': 'connectionReconnect', 'chat.answer_done': 'chatAnswers', 'chat.shared': 'chatShares', 'file.shared': 'fileShares', 'file.access_requested': 'fileShares', 'access.requested': 'fileShares' }
// room.dm / room.mention: a message or an @mention in a room. No switch of their own here: each room's level decides on
// the server, which sends the push only while that level still asks for it (docs/DECISIONS.md "대화방 알림 설정"; a room
// at its own level alerts even with the default 받지 않음, whose older switch roomMessages is then false)
const ROOM_CODES = new Set(['room.dm', 'room.mention'])
// owner.lead_joined: someone joined with the owner's lead link (팀장 넘기기). No switch: the server sends it only while
// the card still holds; a click opens Home, where the card is
const HOME_CODES = new Set(['owner.lead_joined'])
// owner.reauth_locked: the owner's password check locked after too many wrong tries; a click opens the Inbox. Shown
// even once read: whoever holds a stolen session could mark it read to keep it off the owner's other devices
const ACCOUNT_CODES = new Set(['owner.reauth_locked'])
// room_app.paused: an app in a room the person manages paused for the day. No switch: the server sends it only while the
// app is still paused and the person still in its room; a click opens that room (its id from the signed-in fetch of the
// notice, roomApp.roomId, never from the payload)
const APP_CODES = new Set(['room_app.paused'])
// file.shared: someone shared a file, or several in one press, with me by name (docs/decisions/20261116-file-share-everyone.md).
// The server sends it only while unread, outside quiet hours and while a file of it still opens for me; the generic line
// only (never who or which file); a click opens the file's link page (/f/<id>) or the press's list (/f/batch/<id>), the
// id from the signed-in fetch of the notice, never from the payload
// file.access_requested: someone asked to open a file I answer for (docs/decisions/20261116-file-share-push-gaps.md):
// shown only while the signed-in notice says I may still answer it; the generic line only (never the file, the asker or
// the note); a click opens that request in Activity (/activity?n=<id>, the id the signed-in fetch answered with)
// access.requested: someone asked to open a chat or project I answer for (docs/decisions/
// 20261116-chat-project-ask-access.md): as a file's request, shown only while the signed-in notice says I may still answer
// it, the generic line only, a click opens it in Activity
// All three follow "File sharing" (fileShares, PUSH_PREF)
const FILE_CODES = new Set(['file.shared', 'file.access_requested', 'access.requested'])
// chat.message: a person's message in a chat shared with people. No switch here: the server decided the room default,
// quiet hours and the chat's mute, and sends it only while they still ask for it; a click opens the chat at the message
// (its ids from the signed-in fetch of the notice, chatMessage, never from the payload)
// chat.thread_reply: a reply in a thread I follow under an AI answer of a shared chat. No switch here either: it rings
// for a mention of me whatever "Replies in threads I'm part of" says, and for a plain reply only with it on, which the
// server decides per notice (chat/threads.ts chatThreadWanted); a click opens that thread, its ids from the signed-in
// fetch of the notice (never the reply, the chat's title or the payload)
const CHAT_MESSAGE_CODES = new Set(['chat.message'])
const THREAD_CODES = new Set(['chat.thread_reply'])
const pushWanted = (preferences, code) => CHAT_MESSAGE_CODES.has(code) || THREAD_CODES.has(code) || ROOM_CODES.has(code) || HOME_CODES.has(code) || ACCOUNT_CODES.has(code) || APP_CODES.has(code) || (Object.hasOwn(PUSH_PREF, code) && preferences[PUSH_PREF[code]] === true)
const opaqueId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value)
// A room notice's title: who and where ("민준 · #마케팅 › 스레드", a DM "민준"; names only, never the message's text), from
// the signed-in fetch of the notice (shared plainLabel's rule again: one plain line, no control or bidirectional
// characters, at most 120 characters). '' when the server does not say (an older one): the product's name then.
const roomTitle = value => {
  if (typeof value !== 'string') return ''
  const line = value.replace(/(?!\u200d)\p{Cf}/gu, '').replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim()
  const chars = [...line]
  return chars.length > 120 ? chars.slice(0, 119).join('').trimEnd() + '…' : line
}

// Store opaque deduplication receipts, never notification text, prompts, file names or tokens.
// IndexedDB is separate from the static-only asset cache. Keep at most 512 receipts for 24h.
function pushReceipt(id, remember = false) {
  return new Promise((resolve, reject) => {
    const opened = indexedDB.open('mycel-push-receipts', 1)
    opened.onupgradeneeded = () => opened.result.createObjectStore('shown', { keyPath: 'id' })
    opened.onerror = () => reject(new Error('push receipt unavailable'))
    opened.onsuccess = () => {
      const db = opened.result, tx = db.transaction('shown', remember ? 'readwrite' : 'readonly'), store = tx.objectStore('shown')
      let seen = false
      const request = remember ? store.getAll() : store.get(id)
      request.onsuccess = () => {
        if (!remember) { seen = !!request.result && request.result.at > Date.now() - 86400000; return }
        const previous = request.result.sort((a, b) => b.at - a.at)
        for (let i = 0; i < previous.length; i++) if (i >= 511 || previous[i].at <= Date.now() - 86400000) store.delete(previous[i].id)
        store.put({ id, at: Date.now() })
      }
      tx.oncomplete = () => { db.close(); resolve(seen) }
      tx.onerror = tx.onabort = () => { db.close(); reject(new Error('push receipt unavailable')) }
    }
  })
}

// A room notice while the app is open in a window here: that page makes the room sound itself (web/src/lib/roomSound.ts,
// one sound a device), so the notice is shown silently when a page says it takes care of it (also when this device's
// sound is off). No page, or no answer within PAGE_ASK_MS (a page from before this, a frozen tab): the system's sound.
const PAGE_ASK_MS = 400
async function pageSounds() {
  if (typeof MessageChannel === 'undefined') return false
  const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter(client => typeof client.postMessage === 'function' && new URL(client.url).origin === self.location.origin)
  if (!windows.length) return false
  const ports = []
  const asked = new Promise(resolve => {
    let left = windows.length
    const timer = setTimeout(() => resolve(false), PAGE_ASK_MS)
    const answer = yes => { if (yes || --left === 0) { clearTimeout(timer); resolve(yes) } }
    for (const client of windows) {
      try {
        const channel = new MessageChannel()
        ports.push(channel.port1)
        channel.port1.onmessage = event => answer(event.data?.type === 'room-sound.answer' && event.data.handled === true)
        client.postMessage({ type: 'room-sound.ask' }, [channel.port2])
      } catch { answer(false) }
    }
  })
  // answered or out of time: no port stays open
  try { return await asked } finally { for (const port of ports) port.close() }
}

// An installed web app with no window open here: a dot on its icon (the Badging API, no number: the worker does not know
// the count). The first window that opens sets the exact count, keeps the dot while rooms have unread messages the count
// leaves out, or clears it (web/src/store/sessionMarkers.ts). With a window open the page keeps the count itself. Never fails a push: a browser without it, or one that refuses, is fine.
async function badgeDot() {
  try {
    if (typeof self.navigator?.setAppBadge !== 'function') return
    const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(client => new URL(client.url).origin === self.location.origin)
    if (!windows.length) await self.navigator.setAppBadge()
  } catch { /* the badge is a nicety */ }
}

self.addEventListener('message', event => {
  if (event.data?.type !== 'push.invalidate' || !event.source?.url || new URL(event.source.url).origin !== self.location.origin) return
  pushEpoch++
  // the account changed: its notices go (the window clears a dot on the icon itself, lib/push.ts setPushSession: a
  // Chromium with clearAppBadge in workers but no handler for it kills this process and the tab with it, QA TC-7344)
  event.waitUntil(self.registration.getNotifications().then(items => { for (const item of items) item.close() }))
})

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload
    try { payload = event.data?.json() } catch { return }
    if (!payload || !opaqueId(payload.notificationId) || !opaqueId(payload.subscriptionId) || !(Object.hasOwn(PUSH_PREF, payload.code) || ROOM_CODES.has(payload.code) || HOME_CODES.has(payload.code) || ACCOUNT_CODES.has(payload.code) || APP_CODES.has(payload.code) || FILE_CODES.has(payload.code) || CHAT_MESSAGE_CODES.has(payload.code) || THREAD_CODES.has(payload.code))) return
    const tag = `notification:${payload.subscriptionId}:${payload.notificationId}`, generation = pushEpoch
    if (pushPending.has(tag)) return
    pushPending.add(tag)
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000)
    try {
      if (await pushReceipt(tag)) return
      const get = async path => {
        const response = await fetch(path, { credentials: 'include', cache: 'no-store', redirect: 'error', signal: controller.signal })
        if (!response.ok) throw new Error('push no longer available')
        return response.json()
      }
      const [settings, preferences, item] = await Promise.all([get('/api/push'), get('/api/notification-preferences'), get(`/api/notifications/${payload.notificationId}`)])
      if (generation !== pushEpoch || !settings.configured || !settings.enabled || settings.subscriptionId !== payload.subscriptionId || !pushWanted(preferences, payload.code) || item.id !== payload.notificationId || item.code !== payload.code || (item.readAt !== null && !ACCOUNT_CODES.has(payload.code))) return
      // The authenticated server selects generic table text in the recipient's current account/team language.
      const title = settings.messages?.title, body = settings.messages?.bodies?.[payload.code]
      if (typeof title !== 'string' || !title || typeof body !== 'string' || !body) return
      // a room notice opens its room: the id comes from the signed-in fetch of the notice, never from the payload
      const roomId = item.link === 'room' && opaqueId(item.room?.id) ? item.room.id : undefined
      // an app's paused notice opens the app's room while the person is still in it (the same signed-in fetch)
      const appRoomId = !roomId && APP_CODES.has(payload.code) && item.link === 'room' && opaqueId(item.roomApp?.roomId) ? item.roomApp.roomId : undefined
      // a reply in a thread opens that thread (its root's id, from the same signed-in fetch)
      const threadId = roomId && opaqueId(item.room?.thread) ? item.room.thread : undefined
      // the message itself (a mention, a reply): the room goes to it and picks it out (pages/Room.tsx ?m=)
      const messageId = roomId && opaqueId(item.room?.message) ? item.room.message : undefined
      // an AI chat's answer opens its chat while the person may still open it (the same signed-in fetch); a chat they
      // can no longer open lands on the start page (the Inbox never lists these notices)
      const chatId = !roomId && (payload.code === 'chat.answer_done' || payload.code === 'chat.shared' || CHAT_MESSAGE_CODES.has(payload.code)) && item.link === 'chat' && opaqueId(item.chatId) ? item.chatId : undefined
      // a person's message in a chat shared with people: the chat opens at it (the same signed-in fetch); gone: nothing shown
      const chatMessageId = chatId && CHAT_MESSAGE_CODES.has(payload.code) && opaqueId(item.chatMessage?.messageId) ? item.chatMessage.messageId : undefined
      if (CHAT_MESSAGE_CODES.has(payload.code) && !chatMessageId) return
      // a people message (the authenticated notice says so): its own path, /c/<chat>/p/<id> (chat/message-notices.ts)
      const chatPeople = !!chatMessageId && item.chatMessage?.people === true
      // a chat thread's reply opens that thread while the person still sees it (the same signed-in fetch)
      const chatThread = payload.code === 'chat.thread_reply' && item.link === 'chat_thread' && item.chatThread?.gone !== true && opaqueId(item.chatThread?.chatId) && opaqueId(item.chatThread?.rootId) ? item.chatThread : undefined
      // a connection that needs a sign-in again opens its own page, where "Sign in again" is (the same signed-in fetch;
      // the Inbox row's link) while it is still the person's: a Google app's page or the connection's. Google Drive's and
      // a removed one's (no connection in the notice): the Inbox, as before
      const reconnect = payload.code === 'connection.reconnect' && item.link === 'connections'
      const connectorId = reconnect && opaqueId(item.connection?.googleApp) ? item.connection.googleApp : undefined
      const connectionId = reconnect && !connectorId && opaqueId(item.connection?.id) ? item.connection.id : undefined
      // a file shared with me: its link page, or the press's list (the same signed-in fetch; gone: the start page)
      const fileShare = payload.code === 'file.shared' && item.link === 'file' && item.fileShare?.gone !== true ? item.fileShare : undefined
      const fileBatch = fileShare && opaqueId(fileShare.batchId) ? fileShare.batchId : undefined
      const fileLink = fileShare && !fileBatch && opaqueId(fileShare.linkId) ? fileShare.linkId : undefined
      // a request to open my file: only while I may still answer it (answered meanwhile, by me or someone else: nothing
      // shown); a click opens that notice (its id from the same signed-in fetch)
      const fileRequest = payload.code === 'file.access_requested' && item.link === 'file' && item.fileShare?.canAnswer === true && item.fileShare.state === 'pending' && opaqueId(item.id) ? item.id : undefined
      if (payload.code === 'file.access_requested' && !fileRequest) return
      // a request to open my chat or project: the same, from the notice's accessRequest
      const accessRequest = payload.code === 'access.requested' && item.accessRequest?.canAnswer === true && item.accessRequest.state === 'pending' && opaqueId(item.id) ? item.id : undefined
      if (payload.code === 'access.requested' && !accessRequest) return
      const silent = (payload.code.startsWith('room.') || CHAT_MESSAGE_CODES.has(payload.code)) && await pageSounds().catch(() => false)
      if (generation !== pushEpoch) return
      // a room notice says who and where in its title; the body is the message's first line when the server sends it
      // (the person's "show message preview" is on, a message the whole room sees), else the generic line
      // no longer shared with me (gone): the generic line, no name
      const sharer = payload.code === 'chat.shared' && item.chatShared?.gone !== true ? roomTitle(item.chatShared?.name) : ''
      const sharedBy = sharer && typeof settings.messages?.chatSharedBy === 'string' ? settings.messages.chatSharedBy.slice(0, 200) : ''
      const shownTitle = (roomId && roomTitle(item.room?.label)) || (sharedBy && sharer) || title
      const preview = roomId && typeof item.room?.preview === 'string' ? item.room.preview.replace(/[\p{Cc}\u2028\u2029]/gu, ' ').trim().slice(0, 200) : ''
      // "Mark as read" (Chrome, Edge, Android; Safari shows no buttons): the message's place in its room, from the same
      // signed-in fetch; the label in the person's language from /api/push
      const seq = roomId && Number.isSafeInteger(item.room?.seq) && item.room.seq >= 0 ? item.room.seq : undefined
      const markRead = typeof settings.messages?.markRead === 'string' && settings.messages.markRead ? settings.messages.markRead.slice(0, 40) : ''
      const actions = seq !== undefined && markRead ? [{ action: 'read', title: markRead }] : []
      // the light tile (owner 2026-11-16: every app icon is the light tile), so a push never shows the browser's own or a dark icon
      await self.registration.showNotification(shownTitle, { icon: '/icons/icon-192.png', body: preview || (sharer && sharedBy) || body, tag, renotify: false, silent, ...(actions.length ? { actions } : {}), data: roomId ? { notificationId: payload.notificationId, roomId, ...(threadId ? { threadId } : {}), ...(messageId ? { messageId } : {}), ...(seq !== undefined ? { seq } : {}) } : { notificationId: payload.notificationId, ...(chatId ? { chatId } : {}), ...(chatMessageId ? { chatMessageId, ...(chatPeople ? { chatPeople: true } : {}) } : {}), ...(chatThread ? { chatId: chatThread.chatId, chatThreadId: chatThread.rootId } : {}), ...(appRoomId ? { roomId: appRoomId } : {}), ...(connectionId ? { connectionId } : {}), ...(connectorId ? { connectorId } : {}), ...(fileBatch ? { fileBatch } : fileLink ? { fileLink } : fileRequest ? { fileRequest } : accessRequest ? { fileRequest: accessRequest } : {}), ...(HOME_CODES.has(payload.code) || (payload.code === 'file.shared' && !fileBatch && !fileLink) || (payload.code === 'chat.answer_done' && !chatId) ? { home: true } : {}) } })
      if (generation !== pushEpoch) {
        for (const item of await self.registration.getNotifications({ tag })) item.close()
        return
      }
      // shown, and no page made the sound (a silent notice means a window is open and counts for itself)
      if (!silent) await badgeDot()
      await pushReceipt(tag, true)
    } catch { /* No content or transport errors are logged from a push delivery. */ }
    finally { clearTimeout(timer); pushPending.delete(tag) }
  })())
})

/** "Mark as read" on a room notification: my read position in the room (or the thread) moves to the message, as opening
 * it would, and nothing opens. The ids and the place come from the signed-in notice stored at show time. A failure
 * (signed out, the room left) changes nothing; the notice stays unread in the Inbox. */
async function markRead(data) {
  const roomId = data?.roomId, threadId = data?.threadId, seq = data?.seq
  if (!opaqueId(roomId) || !Number.isSafeInteger(seq) || seq < 0) return
  const path = opaqueId(threadId) ? `/api/rooms/${roomId}/messages/${threadId}/thread/read` : `/api/rooms/${roomId}/read`
  try {
    await fetch(path, { method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error', headers: { 'content-type': 'application/json', 'x-mycel-csrf': '1' }, body: JSON.stringify({ seq }) })
  } catch {}
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  if (event.action === 'read') { event.waitUntil(markRead(event.notification.data)); return }
  event.waitUntil((async () => {
    // The payload cannot choose a URL or open a chat whose access has since changed. A room notice opens its room (the
    // id stored at show time from the authenticated notice; the room page checks membership again).
    const roomId = event.notification.data?.roomId, threadId = event.notification.data?.threadId, messageId = event.notification.data?.messageId, chatId = event.notification.data?.chatId, chatThreadId = event.notification.data?.chatThreadId
    const chatMessageId = event.notification.data?.chatMessageId, chatPeople = event.notification.data?.chatPeople === true
    const connectionId = event.notification.data?.connectionId, connectorId = event.notification.data?.connectorId
    const fileBatch = event.notification.data?.fileBatch, fileLink = event.notification.data?.fileLink, fileRequest = event.notification.data?.fileRequest
    const at = opaqueId(messageId) ? `?m=${messageId}` : ''
    const target = new URL(opaqueId(roomId) ? (opaqueId(threadId) ? `/rooms/${roomId}/t/${threadId}${at}` : `/rooms/${roomId}${at}`) : opaqueId(chatId) ? (opaqueId(chatThreadId) ? `/c/${chatId}/t/${chatThreadId}` : opaqueId(chatMessageId) ? `/c/${chatId}/${chatPeople ? 'p' : 'm'}/${chatMessageId}` : `/c/${chatId}`)
      : opaqueId(fileBatch) ? `/f/batch/${fileBatch}` : opaqueId(fileLink) ? `/f/${fileLink}` : opaqueId(fileRequest) ? `/activity?n=${fileRequest}`
      : opaqueId(connectionId) ? `/settings/connectors/mcp/${connectionId}` : opaqueId(connectorId) ? `/settings/connectors/${connectorId}`
      : event.notification.data?.home === true ? '/' : '/settings/notifications', self.location.origin).href
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = clients.find(client => new URL(client.url).origin === self.location.origin)
    if (existing) { await existing.navigate(target); await existing.focus() }
    else await self.clients.openWindow(target)
  })())
})
