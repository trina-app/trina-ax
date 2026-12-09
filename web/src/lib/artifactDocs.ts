// Helpers of the artifact viewer /a/<id> (pages/ArtifactView.tsx; docs/decisions/20261209-artifacts-viewer.md): the
// pager's keys and the history row's words, kept apart from the page so they are tested on their own.
import type { ArtifactDocKind, ArtifactDocVersion } from '@mycel/shared/api'
import type { MessageKey } from '../i18n/ko'

/** The page a key moves to (← → / PageUp PageDown / Home End), or null when the key is not the pager's. */
export function pageForKey(key: string, at: number, count: number): number | null {
  if (count < 1) return null
  const clamp = (n: number) => Math.max(0, Math.min(count - 1, n))
  switch (key) {
    case 'ArrowLeft': case 'PageUp': return clamp(at - 1)
    case 'ArrowRight': case 'PageDown': case ' ': return clamp(at + 1)
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}

export const KIND_LABEL: Record<ArtifactDocKind, MessageKey> = { slides: 'artifactDoc.kind.slides', document: 'artifactDoc.kind.document', dashboard: 'artifactDoc.kind.dashboard', page: 'artifactDoc.kind.page' }

type Tr = (k: MessageKey, v?: Record<string, string | number>) => string
/** A history row's line under the version: "김지민 · '표를 차트로'", "박서준 · v2로 되돌림", or just who. */
export function historyWhat(v: ArtifactDocVersion, t: Tr): string {
  const who = v.askedBy?.name ?? t('artifactDoc.someone')
  if (v.restoredFrom) return t('artifactDoc.restoredLine', { who, v: v.restoredFrom })
  if (v.request) return t('artifactDoc.askedLine', { who, request: v.request })
  return who
}
