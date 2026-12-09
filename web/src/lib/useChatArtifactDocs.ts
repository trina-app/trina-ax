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
const lists = new Map<string, { keys: Set<string>; at: number; items: Promise<ArtifactDocCard[]> }>()

export function useChatArtifactDocs(chatId: string, messageId: string, steps: number): ArtifactDocCard[] {
  const [items, setItems] = useState<ArtifactDocCard[]>([])
  useEffect(() => {
    if (!steps) { setItems([]); return }
    const key = `${messageId}:${steps}`
    let e = lists.get(chatId)
    if (!e || (!e.keys.has(key) && Date.now() - e.at > SHARE_MS)) {
      e = { keys: new Set(), at: Date.now(), items: api.call(API.listChatArtifactDocs, { params: { id: chatId } }).then((r) => r.items, () => []) }
      lists.set(chatId, e)
    }
    e.keys.add(key)
    let live = true
    void e.items.then((all) => { if (live) setItems(all.filter((d) => d.messageId === messageId)) })
    return () => { live = false }
  }, [chatId, messageId, steps])
  return items
}
