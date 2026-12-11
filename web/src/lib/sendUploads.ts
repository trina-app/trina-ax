// Uploads handed over from a message box to a message sent while they were still on their way (docs/decisions/
// 20261210-send-while-uploading.md). The box (components/chat/ComposerFiles.tsx) starts every upload; pressing Send in
// the middle moves the running ones here, so they go on when the box is emptied or its page is left, and the message
// (store/chats.ts, store/peopleMessages.ts) is posted once all of its files are up. A failed one keeps its File, so
// Retry uploads it again. Kept in this tab only: closing or reloading it while one runs asks first (`beforeunload`), and
// the page does not reload by itself after an update meanwhile (lib/busy.ts).
import { create } from 'zustand'
import type { Attachment } from '@mycel/shared/api'
import { api, API, errorText } from './api'
import { markBusy } from './busy'
import { SIGNED_OUT } from './localData'
import { cancelUpload, unreadableFile, uploadFile, type UploadProgress } from './upload'
import { storagePlansUrl } from '../components/StoragePlansLink'
import { currentLocale, t } from '../i18n'

export interface SendUpload {
  id: string
  /** the chat the file is uploaded into */
  chatId: string
  name: string
  size: number
  mime: string
  status: 'uploading' | 'done' | 'failed'
  progress: UploadProgress | null
  attachment?: Attachment
  error?: string
  /** a storage-full refusal: the plan page it names (StoragePlansLink.tsx) */
  plans?: string
  file?: File
  abort: AbortController
}

interface State {
  items: Record<string, SendUpload>
}

export const useSendUploads = create<State>(() => ({ items: {} }))

const set = (fn: (items: Record<string, SendUpload>) => Record<string, SendUpload>) => useSendUploads.setState((s) => ({ items: fn(s.items) }))

/** Running uploads of a box, taken over by the message it sends (their own upload goes on and reports here: `report`). */
export function adoptUploads(list: readonly Omit<SendUpload, 'mime'>[]) {
  set((items) => ({ ...items, ...Object.fromEntries(list.map((u) => [u.id, { ...u, mime: u.file?.type ?? '' }])) }))
}

/** An upload of a box reports its progress or its end (nothing here until it was handed over). */
export function reportUpload(id: string, patch: Partial<SendUpload>) {
  if (!useSendUploads.getState().items[id]) return
  set((items) => (items[id] ? { ...items, [id]: { ...items[id], ...patch } } : items))
}

export const sendUpload = (id: string): SendUpload | undefined => useSendUploads.getState().items[id]

/** Let go of uploads: `stop` also stops one still running (the file taken out of its message, the message deleted). */
export function forgetUploads(ids: readonly string[], stop = false) {
  const items = useSendUploads.getState().items
  if (!ids.some((id) => items[id])) return
  if (stop) for (const id of ids) items[id]?.abort.abort()
  set((cur) => Object.fromEntries(Object.entries(cur).filter(([id]) => !ids.includes(id))))
}

/** A file taken out of its message before it was sent: its upload stops, and what a shared chat saved of it on the
 * server goes too (the box's ✕ does the same: components/chat/ComposerFiles.tsx). */
export function dropUpload(id: string) {
  const u = sendUpload(id)
  forgetUploads([id], true)
  const a = u?.status === 'done' ? u.attachment : undefined
  if (a && (a.source === 'team' || a.source === 'chat')) void api.call(API.discardAttachment, { params: { id: a.id } }).catch(() => {})
}

/** Sign-out (store/session.ts forgetPersonInTab): every handed-over upload stops, and nothing of them stays for the next
 * person in this tab. */
export function forgetSendUploads() {
  for (const u of Object.values(useSendUploads.getState().items)) u.abort.abort(SIGNED_OUT)
  useSendUploads.setState({ items: {} })
}

/** Settles once of these is uploading any more (each one done, failed or let go). */
export function uploadsSettled(ids: readonly string[]): Promise<void> {
  const busy = () => ids.some((id) => useSendUploads.getState().items[id]?.status === 'uploading')
  if (!busy()) return Promise.resolve()
  return new Promise((resolve) => {
    const off = useSendUploads.subscribe(() => {
      if (busy()) return
      off()
      resolve()
    })
  })
}

/** Upload a failed one again (its File is still here), into the same chat. */
export async function retryUpload(id: string): Promise<void> {
  const u = sendUpload(id)
  if (!u?.file || u.status === 'uploading') return
  const abort = new AbortController()
  const file = u.file
  const target = { kind: 'attachment', chatId: u.chatId, name: file.name } as const
  reportUpload(id, { status: 'uploading', progress: null, error: undefined, plans: undefined, abort })
  try {
    const r = await uploadFile(file, target, { client: api, signal: abort.signal, onProgress: (progress) => reportUpload(id, { progress }) })
    if (r.kind !== 'attachment') throw new Error('unexpected upload result')
    if (abort.signal.aborted) return
    // saved in a shared chat's project folder: the name it got there
    reportUpload(id, { status: 'done', attachment: r.attachment, ...(r.attachment.source === 'team' ? { name: r.attachment.name } : {}) })
  } catch (e) {
    // (stopped by a sign-out: the next person's session is not asked to drop this one's pieces)
    if (abort.signal.aborted) return abort.signal.reason === SIGNED_OUT ? undefined : void cancelUpload(file, target, api)
    reportUpload(id, { status: 'failed', error: unreadableFile(e) ? t('composer.unreadable') : errorText(e, currentLocale(), t('error.network')), plans: storagePlansUrl(e) })
  }
}

// while one runs: the tab asks before it closes or reloads, and does not reload by itself after an update
const stay = (e: BeforeUnloadEvent) => e.preventDefault()
let release: (() => void) | null = null
useSendUploads.subscribe((s) => {
  const on = Object.values(s.items).some((u) => u.status === 'uploading')
  if (on === !!release) return
  const win = typeof window === 'undefined' ? null : window
  if (on) {
    win?.addEventListener('beforeunload', stay)
    release = markBusy('upload')
  } else {
    win?.removeEventListener('beforeunload', stay)
    release?.()
    release = null
  }
})
