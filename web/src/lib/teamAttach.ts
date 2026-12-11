// Team files on their way into a composer ("Ask AI about this" / "Add to current chat" on the file screen and in the
// file preview, drag from the file screen, the preview or a message). Only paths travel here; the composer attaches
// them through POST /api/attachments/team-file, where the server checks the person's access as for any attach.
// Also what a composer keeps while it is not on screen: its chips (per person and draft, so files can be collected
// one at a time from the file screen) and the chat a new-chat draft created for them. Attached chips and draft chats
// are also kept in this tab's sessionStorage (a reload keeps them; another tab or browser never sees them). Signing
// out forgets all of it.
import type { Attachment } from '@mycel/shared/api'
import { SIGNED_OUT } from './localData'
import { newChatPath } from './newChat'

/** What a composer reports after attaching handed-over paths. */
export interface AttachResult { added: number; failed: number; error?: string }
type Listener = (paths: string[]) => Promise<AttachResult>

/** drag-and-drop type carrying a team-relative path (file screen / preview / message -> composer) */
export const TEAM_FILE_DRAG_TYPE = 'application/x-mycel-team-file'

const queued = new Map<string, { paths: string[]; done: ((r: AttachResult) => void)[] }>()
const mounted = new Map<string, Listener>()
const LAST_CHAT_KEY = 'mycel.lastChat'
let lastChat: { userId: string; chatId: string } | null = null

const session = (): Storage | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

/** Hand paths to the composer of `draftId` (a chat id, or "new"): now if it is on screen, else when it opens. */
export function sendToComposer(draftId: string, paths: string[]): Promise<AttachResult> {
  const live = mounted.get(draftId)
  if (live) return live(paths)
  return new Promise((done) => {
    const q = queued.get(draftId) ?? { paths: [], done: [] }
    q.paths.push(...paths)
    q.done.push(done)
    queued.set(draftId, q)
  })
}

/** Files from this device (a share from another app on the phone, components/ShareInSheet.tsx) and a text for the
 * box, on their way into the composer of `draftId`: now if it is on screen, else when it opens. Nothing is sent: the
 * box uploads the files as if the person had picked them, and the text goes into the box. */
type FilesListener = (files: File[], text: string | null) => void
const filesQueued = new Map<string, { files: File[]; text: string | null }>()
const filesMounted = new Map<string, FilesListener>()
export function handFilesToComposer(draftId: string, files: File[], text: string | null): void {
  const live = filesMounted.get(draftId)
  if (live) return live(files, text)
  const q = filesQueued.get(draftId)
  filesQueued.set(draftId, { files: [...(q?.files ?? []), ...files], text: [q?.text, text].filter(Boolean).join('\n') || null })
}
export function registerComposerFiles(draftId: string, fn: FilesListener): () => void {
  filesMounted.set(draftId, fn)
  const waiting = filesQueued.get(draftId)
  if (waiting) {
    filesQueued.delete(draftId)
    fn(waiting.files, waiting.text)
  }
  return () => {
    if (filesMounted.get(draftId) === fn) filesMounted.delete(draftId)
  }
}

/** A composer registers itself; paths queued for it are handed over right away. Returns the unregister function. */
export function registerComposer(draftId: string, fn: Listener): () => void {
  mounted.set(draftId, fn)
  const waiting = queued.get(draftId)
  if (waiting?.paths.length) {
    queued.delete(draftId)
    void fn(waiting.paths).then((r) => waiting.done.forEach((d) => d(r)))
  }
  return () => {
    if (mounted.get(draftId) === fn) mounted.delete(draftId)
  }
}

/** The composer on screen now (a chat, or a new-chat draft), else null. */
export function composerOnScreen(): string | null {
  for (const id of mounted.keys()) return id
  return null
}

/** The last chat the person had open (for "Add to current chat" from the file screen; kept for this tab). */
export function rememberChat(userId: string, chatId: string) {
  lastChat = { userId, chatId }
  try { session()?.setItem(LAST_CHAT_KEY, JSON.stringify(lastChat)) } catch { /* storage blocked */ }
}
function lastOpenChat(userId: string): string | null {
  if (!lastChat) {
    try {
      const v = JSON.parse(session()?.getItem(LAST_CHAT_KEY) ?? 'null')
      if (v && typeof v.userId === 'string' && typeof v.chatId === 'string') lastChat = v
    } catch { /* nothing kept */ }
  }
  return lastChat && lastChat.userId === userId ? lastChat.chatId : null
}

/** "Ask AI about this": a new chat with the files attached. `navigate` takes it to 트리나's tab (a phone in 드라이브
 * switches to it: useTeamAttach, screenHistory.openOnAi). */
export function askAiAbout(paths: string[], navigate: (to: string) => void): Promise<AttachResult> {
  const r = sendToComposer('new', paths)
  navigate(newChatPath())
  return r
}

/** Where "Add to current chat" goes: the composer on screen, else the chat the person came from (null: nowhere). A
 * draft id ("new", "project:<id>") means a chat that is not created yet. `cameFrom`, on a phone (useTeamAttach): the
 * chat right under the screen in its stack, or null, never one left earlier on another screen (phone review 12-11: a
 * file opened from 드라이브 offered a chat made hours before). Without it (a computer, whose file screen sits beside
 * the chats): the last chat opened in this tab. */
export const currentChatTarget = (userId: string, cameFrom?: string | null): string | null => composerOnScreen() ?? (cameFrom !== undefined ? cameFrom : lastOpenChat(userId))

/** "Add to current chat": into the composer on screen, or into the last chat opened (which is then shown). Resolves
 * once the server has taken (or refused) the files; null when there is no chat to add to. */
export function addToCurrentChat(userId: string, paths: string[], navigate: (to: string) => void, cameFrom?: string | null): Promise<AttachResult> | null {
  const here = composerOnScreen()
  if (here) return sendToComposer(here, paths)
  const chat = currentChatTarget(userId, cameFrom)
  if (!chat) return null
  const r = sendToComposer(chat, paths)
  navigate(`/c/${chat}`)
  return r
}

// ---------------- what a composer keeps while it is not on screen ----------------
const stashes = new Map<string, unknown[]>()
const draftChats = new Map<string, Promise<string>>()
const key = (userId: string, draftId: string) => `${userId}:${draftId}`
const CHIPS_PREFIX = 'mycel.chips:'
const DRAFT_CHAT_PREFIX = 'mycel.draftChat:'
/** whether a draft's chat was made shared (a team project's) or private: '1' / '0' (docs/DECISIONS.md "Team project
 * chats shared by default"; the "Only me" switch shows the draft chat's own state) */
const DRAFT_SHARED_PREFIX = 'mycel.draftShared:'
const draftShared = new Map<string, boolean>()

/** An attached chip as kept across a reload (only finished ones: the server has the attachment). */
export interface SavedChip { id: string; source: 'upload' | 'team'; name: string; size: number | null; path?: string; attachment: Attachment }
export function saveChips(userId: string, draftId: string, chips: SavedChip[]) {
  try {
    if (chips.length) session()?.setItem(CHIPS_PREFIX + key(userId, draftId), JSON.stringify(chips))
    else session()?.removeItem(CHIPS_PREFIX + key(userId, draftId))
  } catch { /* storage full or blocked */ }
}
export function loadChips(userId: string, draftId: string): SavedChip[] {
  try {
    const v = JSON.parse(session()?.getItem(CHIPS_PREFIX + key(userId, draftId)) ?? '[]')
    return Array.isArray(v) ? v.filter((c) => c && typeof c.id === 'string' && c.attachment && typeof c.attachment.id === 'string') : []
  } catch {
    return []
  }
}

/** The chips a composer had for this draft (attached or still uploading), or []. */
export const readStash = <T>(userId: string, draftId: string): T[] => (stashes.get(key(userId, draftId)) as T[] | undefined) ?? []
export function writeStash<T>(userId: string, draftId: string, items: T[]) {
  if (items.length) stashes.set(key(userId, draftId), items)
  else stashes.delete(key(userId, draftId))
}
/** the boxes showing each draft: usually one; a room's side chat shows one draft in two (the room page's panel and the
 * one beside a file in the viewer) */
const stashSubs = new Map<string, Set<(items: unknown[]) => void>>()
const tell = (k: string, items: unknown[]) => {
  for (const f of [...(stashSubs.get(k) ?? [])]) f(items)
}
/** Change one chip of a draft, on screen or not (an upload finishing after the person left the page and came back
 * goes to the composer showing that draft now). */
export function patchStash<T extends { id: string }>(userId: string, draftId: string, id: string, patch: Partial<T>) {
  const k = key(userId, draftId)
  const cur = stashes.get(k) as T[] | undefined
  if (!cur) return
  const next = cur.map((x) => (x.id === id ? { ...x, ...patch } : x))
  stashes.set(k, next)
  tell(k, next)
}
/** A box's own change to its chips (added, removed, sent): kept, and every other box showing the draft hears it. */
export function shareStash<T>(userId: string, draftId: string, items: T[]) {
  writeStash(userId, draftId, items)
  tell(key(userId, draftId), items)
}
/** The boxes showing a draft hear about changes to its chips. Returns the unsubscribe function. */
export function subscribeStash<T>(userId: string, draftId: string, fn: (items: T[]) => void): () => void {
  const k = key(userId, draftId)
  const f = fn as (items: unknown[]) => void
  const subs = stashSubs.get(k) ?? new Set()
  stashSubs.set(k, subs)
  subs.add(f)
  return () => {
    subs.delete(f)
    if (!subs.size && stashSubs.get(k) === subs) stashSubs.delete(k)
  }
}

/** The chat a new-chat draft created for its attachments (so chips kept for the draft are sent into that chat). */
export function draftChat(userId: string, draftId: string, create: () => Promise<string>): Promise<string> {
  const k = key(userId, draftId)
  let p = draftChatIfAny(userId, draftId)
  if (!p) {
    const made = create()
    p = made
    draftChats.set(k, made)
    made.then(
      (id) => {
        // only while it is still this box's draft: one dropped meanwhile (dropDraft) is not written back
        if (draftChats.get(k) !== made) return
        try { session()?.setItem(DRAFT_CHAT_PREFIX + k, id) } catch { /* storage blocked */ }
      },
      () => draftChats.get(k) === made && draftChats.delete(k),
    )
  }
  return p
}
export function draftChatIfAny(userId: string, draftId: string): Promise<string> | null {
  const k = key(userId, draftId)
  const have = draftChats.get(k)
  if (have) return have
  let id: string | null = null
  try { id = session()?.getItem(DRAFT_CHAT_PREFIX + k) ?? null } catch { /* storage blocked */ }
  if (!id) return null
  const p = Promise.resolve(id)
  draftChats.set(k, p)
  return p
}
export function forgetDraftChat(userId: string, draftId: string) {
  draftChats.delete(key(userId, draftId))
  draftShared.delete(key(userId, draftId))
  try {
    session()?.removeItem(DRAFT_CHAT_PREFIX + key(userId, draftId))
    session()?.removeItem(DRAFT_SHARED_PREFIX + key(userId, draftId))
  } catch { /* storage blocked */ }
}

/** Is `p` (draftChat's promise) still this draft's chat (not dropped or replaced meanwhile)? */
export const isDraftChat = (userId: string, draftId: string, p: Promise<string>): boolean => draftChats.get(key(userId, draftId)) === p

/** The draft's chat was made: whether it is a shared chat (Chat.shared). */
export function rememberDraftShared(userId: string, draftId: string, shared: boolean) {
  draftShared.set(key(userId, draftId), shared)
  try { session()?.setItem(DRAFT_SHARED_PREFIX + key(userId, draftId), shared ? '1' : '0') } catch { /* storage blocked */ }
}
/** Whether the draft's chat is shared: true / false, or null when there is no draft chat. A draft chat whose state was
 * not kept (made by an older build of this page) counts as shared: the safe side for "Only me". */
export function draftChatShared(userId: string, draftId: string): boolean | null {
  if (!draftChatIfAny(userId, draftId)) return null
  const k = key(userId, draftId)
  const have = draftShared.get(k)
  if (have !== undefined) return have
  let v: string | null = null
  try { v = session()?.getItem(DRAFT_SHARED_PREFIX + k) ?? null } catch { /* storage blocked */ }
  return v !== '0'
}

/** Drop a draft's chat and its chips (uploads still running stop): the next send makes a new chat. The chat already
 * made stays an empty chat of its own (the list leaves those out). */
export function dropDraft(userId: string, draftId: string) {
  for (const chip of readStash<{ abort?: AbortController }>(userId, draftId)) chip.abort?.abort()
  shareStash(userId, draftId, [])
  saveChips(userId, draftId, [])
  forgetDraftChat(userId, draftId)
}

/** Sign-out: nothing of the previous person's drafts, chips or last chat stays for the next one in this tab. An upload of
 * a chip stops too: one waiting for its turn would start with the next person's session. */
export function forgetTeamAttach() {
  queued.clear()
  for (const chips of stashes.values()) for (const chip of chips as { abort?: AbortController }[]) chip.abort?.abort(SIGNED_OUT)
  stashes.clear()
  draftChats.clear()
  draftShared.clear()
  lastChat = null
  const s = session()
  try {
    const keys: string[] = []
    for (let i = 0; i < (s?.length ?? 0); i++) {
      const k = s!.key(i)
      if (k && (k === LAST_CHAT_KEY || k.startsWith(CHIPS_PREFIX) || k.startsWith(DRAFT_CHAT_PREFIX) || k.startsWith(DRAFT_SHARED_PREFIX))) keys.push(k)
    }
    for (const k of keys) s!.removeItem(k)
  } catch { /* storage blocked */ }
}
