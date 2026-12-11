// A shared chat's people messages (docs/decisions/20261210-shared-chat-group-chat.md; the server's
// chat/people-messages.ts): what people write to each other in a group chat with Trina in it. They never start Trina and
// are never part of the conversation's branch (store/chats.ts threads); the chat page merges the two by time
// (lib/groupChat.ts mergeTimeline). Here: each open chat's people messages (newest page first, older pages on scroll),
// the ones on their way from this window (the same clientId posts once; no connection or an update in progress: they wait
// and go by themselves; a refusal keeps them with "send again"), edits and deletes, and the live changes (chat.people:
// a new one, an edit, a delete, my "read by N").
import { create } from 'zustand'
import { uuidv7, type Attachment, type PeopleMessage, type ReplyQuote, type ReplyTo, type ServerEventData } from '@mycel/shared/api'
import { api, API, ApiError, errorText, isNetworkError } from '../lib/api'
import { connectionDown, whenConnected } from '../lib/connectionWait'
import { waitForUpdate, waitsForUpdate } from '../lib/serverUpdating'
import { currentLocale, t } from '../i18n'

/** a people message as the page shows it: one from the server, or mine on its way (`local`) */
export type ViewPeople = PeopleMessage & { local?: { clientId: string; state: 'sending' | 'failed'; error?: string; replyTo?: ReplyTo } }

/** the ids a message's files go by (uploads of mine in the chat, team files: the same as a message to Trina) */
const idsOf = (atts: readonly Attachment[] | undefined) => (atts ?? []).map((a) => a.id)

export interface PeopleView {
  items: ViewPeople[]
  nextCursor: string | null
  loaded: boolean
  loading: boolean
  error: unknown
}

interface SendInput {
  chatId: string
  author: { id: string; name: string }
  content: string
  mentions?: string[]
  replyTo?: ReplyTo
  /** the answer it is a comment under; null: on the chat itself (docs/decisions/20261211-comments-under-answers.md) */
  answerId?: string | null
  /** the quote as I see it now, shown on the message while it is on its way */
  quote?: ReplyQuote
  /** its photos and files (uploaded already: the box sends once they are); shown on the message while it is on its way */
  attachments?: Attachment[]
}

interface State {
  byChat: Record<string, PeopleView>
  load: (chatId: string) => Promise<void>
  loadOlder: (chatId: string) => Promise<void>
  send: (o: SendInput) => Promise<void>
  sendAgain: (chatId: string, clientId: string) => Promise<void>
  dropLocal: (chatId: string, clientId: string) => void
  edit: (chatId: string, id: string, content: string, mentions?: string[]) => Promise<void>
  remove: (chatId: string, id: string) => Promise<void>
  handleEvent: (ev: ServerEventData<'chat.people'>) => void
  reset: () => void
}

export const EMPTY_PEOPLE: PeopleView = { items: [], nextCursor: null, loaded: false, loading: false, error: null }
const byTime = (a: ViewPeople, b: ViewPeople) => (a.local && !b.local ? 1 : !a.local && b.local ? -1 : a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1)
/** the list with one message added or replaced (a sent one takes its local stand-in's place) */
const withOne = (items: ViewPeople[], m: PeopleMessage, clientId?: string) => [...items.filter((x) => x.id !== m.id && (!clientId || x.local?.clientId !== clientId)), m].sort(byTime)

export const usePeopleMessages = create<State>((set, get) => {
  const patch = (chatId: string, f: (v: PeopleView) => PeopleView) => set((s) => ({ byChat: { ...s.byChat, [chatId]: f(s.byChat[chatId] ?? EMPTY_PEOPLE) } }))
  const localOf = (chatId: string, clientId: string) => get().byChat[chatId]?.items.find((x) => x.local?.clientId === clientId)
  const setLocal = (chatId: string, clientId: string, f: (m: ViewPeople) => ViewPeople) => patch(chatId, (v) => ({ ...v, items: v.items.map((x) => (x.local?.clientId === clientId ? f(x) : x)) }))

  const post = async (chatId: string, m: ViewPeople): Promise<void> => {
    const clientId = m.local!.clientId
    try {
      const ids = idsOf(m.attachments)
      const sent = await api.call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: m.content, clientId, ...(m.mentions.length ? { mentions: m.mentions } : {}), ...(m.local!.replyTo ? { replyTo: m.local!.replyTo } : {}), ...(ids.length ? { attachmentIds: ids } : {}), answerId: m.answerId ?? null } })
      patch(chatId, (v) => ({ ...v, items: withOne(v.items, sent, clientId) }))
    } catch (e) {
      if (!localOf(chatId, clientId)) return
      // Trina is updating: it waits and goes once the server is back, with the same clientId
      if (waitsForUpdate(e)) {
        await waitForUpdate()
        const still = localOf(chatId, clientId)
        return still ? post(chatId, still) : undefined
      }
      // no connection: it stays on its way and goes when the connection is back
      if (isNetworkError(e) && connectionDown()) {
        await whenConnected()
        const still = localOf(chatId, clientId)
        return still ? post(chatId, still) : undefined
      }
      // a refused send in plain words, never the bare "check the input" (QA 12-10)
      const error = e instanceof ApiError ? (e.code === 'validation' ? t('chat.notSentInvalid') : errorText(e, currentLocale(), t('error.network'))) : t('error.network')
      setLocal(chatId, clientId, (x) => ({ ...x, local: { ...x.local!, state: 'failed', error } }))
    }
  }

  return {
    byChat: {},

    async load(chatId) {
      patch(chatId, (v) => ({ ...v, loading: true }))
      try {
        const page = await api.call(API.listPeopleMessages, { params: { id: chatId }, query: {} })
        // the page wins; what came meanwhile stays (mine on their way, a send answered or an event that landed while the
        // page was on its way: newer than the page's oldest, or any when the page is the whole history)
        const oldest = page.items[0]?.createdAt
        patch(chatId, (v) => ({
          items: [...page.items, ...v.items.filter((x) => !page.items.some((p) => p.id === x.id) && (x.local || !page.nextCursor || !oldest || x.createdAt >= oldest))].sort(byTime),
          nextCursor: page.nextCursor, loaded: true, loading: false, error: null,
        }))
      } catch (e) {
        patch(chatId, (v) => ({ ...v, loaded: true, loading: false, error: e }))
      }
    },

    async loadOlder(chatId) {
      const v = get().byChat[chatId]
      if (!v?.nextCursor || v.loading) return
      patch(chatId, (x) => ({ ...x, loading: true }))
      try {
        const page = await api.call(API.listPeopleMessages, { params: { id: chatId }, query: { cursor: v.nextCursor } })
        patch(chatId, (x) => ({ ...x, items: [...page.items.filter((p) => !x.items.some((y) => y.id === p.id)), ...x.items].sort(byTime), nextCursor: page.nextCursor, loading: false }))
      } catch (e) {
        patch(chatId, (x) => ({ ...x, loading: false, error: e }))
      }
    },

    async send(o) {
      const clientId = `pm-${uuidv7()}`
      const m: ViewPeople = {
        id: `local:${clientId}`, chatId: o.chatId, author: { id: o.author.id, name: o.author.name }, content: o.content, mentions: o.mentions ?? [],
        ...(o.quote ? { replyTo: o.quote } : {}), ...(o.attachments?.length ? { attachments: o.attachments } : {}), createdAt: new Date().toISOString(), editedAt: null, canEdit: false, canDelete: false, answerId: o.answerId ?? null,
        local: { clientId, state: 'sending', ...(o.replyTo ? { replyTo: o.replyTo } : {}) },
      }
      patch(o.chatId, (v) => ({ ...v, items: [...v.items, m] }))
      await post(o.chatId, m)
    },

    async sendAgain(chatId, clientId) {
      const m = localOf(chatId, clientId)
      if (!m) return
      setLocal(chatId, clientId, (x) => ({ ...x, local: { ...x.local!, state: 'sending', error: undefined } }))
      await post(chatId, { ...m, local: { ...m.local!, state: 'sending', error: undefined } })
    },

    dropLocal(chatId, clientId) {
      patch(chatId, (v) => ({ ...v, items: v.items.filter((x) => x.local?.clientId !== clientId) }))
    },

    async edit(chatId, id, content, mentions) {
      const m = await api.call(API.editPeopleMessage, { params: { id: chatId, messageId: id }, body: { content, ...(mentions ? { mentions } : {}) } })
      patch(chatId, (v) => ({ ...v, items: withOne(v.items, m) }))
    },

    async remove(chatId, id) {
      const m = await api.call(API.deletePeopleMessage, { params: { id: chatId, messageId: id } })
      patch(chatId, (v) => ({ ...v, items: withOne(v.items, m) }))
    },

    handleEvent(ev) {
      const v = get().byChat[ev.chatId]
      // a chat not open in this window: read when it opens
      if (!v?.loaded) return
      // a new one I sent from this window is already here (by its stand-in or the answer to the POST)
      patch(ev.chatId, (x) => ({ ...x, items: withOne(x.items, ev.message) }))
    },

    reset() {
      set({ byChat: {} })
    },
  }
})

/** The comments of a chat (its people messages) under one answer, or on the chat itself (`answerId` null), oldest first
 * (docs/decisions/20261211-comments-under-answers.md). An older server's message (no answerId) counts as the chat's. */
export function commentsOf(items: readonly ViewPeople[], answerId: string | null): ViewPeople[] {
  return items.filter((p) => (p.answerId ?? null) === answerId)
}
