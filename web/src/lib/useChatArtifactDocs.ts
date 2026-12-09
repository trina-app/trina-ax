// The artifacts (made from templates, saved in Drive) an answer made or changed, for its cards in the chat
// (components/chat/Messages.tsx ArtifactCards; GET /api/chats/:id/artifact-docs; decision
// docs/decisions/20261209-artifacts-viewer.md). The list is asked for only when the answer has a finished artifact_doc
// step. The answers a chat shows at once (opening it) share one request; an answer that finishes a step later asks
// again, since a request made before that step could not have its artifact (an e2e caught a fast second answer
// showing the first one's list).
import { useEffect, useState } from 'react'
import type { ArtifactDocCard, Step } from '@mycel/shared/api'
import { api, API } from './api'

const isDocStep = (s: Step) => s.status === 'ok' && !!s.tool && (s.tool === 'artifact_doc' || s.tool.endsWith('__artifact_doc'))
/** finished artifact_doc steps of an answer (0: it has no artifact card) */
export const artifactDocSteps = (steps: readonly Step[] | undefined) => (steps ?? []).filter(isDocStep).length

/** answers that appear together (one render) share one request */
const SHARE_MS = 100
/** a chat's list is asked again after this long (reopening the chat, or a card shown again later) */
const KEEP_MS = 60_000
const lists = new Map<string, { keys: Set<string>; at: number; items: Promise<ArtifactDocCard[]> }>()

export function useChatArtifactDocs(chatId: string, messageId: string, steps: number): ArtifactDocCard[] {
  const [items, setItems] = useState<ArtifactDocCard[]>([])
  useEffect(() => {
    if (!steps) { setItems([]); return }
    const key = `${messageId}:${steps}`
    const at = Date.now()
    let e = lists.get(chatId)
    // a new answer's step, or a list kept too long: ask again (answers of one render share one request)
    if (!e || at - e.at > KEEP_MS || (!e.keys.has(key) && at - e.at > SHARE_MS)) {
      const entry = { keys: new Set<string>(), at, items: api.call(API.listChatArtifactDocs, { params: { id: chatId } }).then((r) => r.items) }
      // a failed request is not kept as an empty list: the next render asks again
      entry.items.catch(() => { if (lists.get(chatId) === entry) lists.delete(chatId) })
      e = entry
      lists.set(chatId, e)
      if (lists.size > 50) lists.delete(lists.keys().next().value!)
    }
    e.keys.add(key)
    let live = true
    e.items.then((all) => { if (live) setItems(all.filter((d) => d.messageId === messageId)) }, () => {})
    return () => { live = false }
  }, [chatId, messageId, steps])
  return items
}

/** Tests only: forget every list. */
export const resetChatArtifactDocs = () => lists.clear()
