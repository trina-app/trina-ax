// What of a message to the AI the person typed (server/src/chat/typed-text.ts, re-audit 2026-12-03b P2-5). Every send
// says it (store/chats.ts SendInput.provenance is required, so a new caller cannot leave it out):
//   - typed: the person wrote all of it in a box (the message box with nothing the app put in it, ⌘K, a side chat);
//   - app: the app wrote it and sends it as it is (a suggestion chip, "Ask the AI to fix", a demo question, the welcome
//     steps' question): nothing of it is typed (SendMessageBody.notTyped);
//   - prefilled: the app put `base` in the box (a skill form's message, a suggestion, a link's prompt, a recovered
//     draft) and the person may have changed it: only what they changed or added is typed, worked out by the server
//     with the same function as an Edit (SendMessageBody.prefill, typedAfterEdit).
import { readDraft, writeDraft } from './localData'

export type Provenance = { kind: 'typed' } | { kind: 'app' } | { kind: 'prefilled'; base: string }
export const TYPED: Provenance = { kind: 'typed' }
export const APP: Provenance = { kind: 'app' }
/** the box holds `base` written by the app ('' : nothing of the app's) */
export const prefilled = (base: string): Provenance => (base.trim() ? { kind: 'prefilled', base } : TYPED)

/** What the send body carries for it. */
export function provenanceBody(p: Provenance | undefined): { notTyped?: true; prefill?: string } {
  if (!p || p.kind === 'typed') return {}
  return p.kind === 'app' ? { notTyped: true } : { prefill: p.base }
}

/** The app's part of several messages sent as one (store/sendQueue.ts combine): each one's base, or all of an app one. */
export function combinedProvenance(parts: readonly { content: string; provenance?: Provenance }[]): Provenance {
  const bases = parts.map((p) => (p.provenance?.kind === 'app' ? p.content : p.provenance?.kind === 'prefilled' ? p.provenance.base : '')).filter((b) => b.trim())
  return prefilled(bases.join('\n\n'))
}

/** A provenance read back from storage (an older page kept none: typed, as it was sent then). */
export function storedProvenance(v: unknown): Provenance {
  const p = v as Provenance | undefined
  if (p?.kind === 'app') return APP
  if (p?.kind === 'prefilled' && typeof p.base === 'string') return prefilled(p.base)
  return TYPED
}

/** Where a message box's base is kept next to its draft (lib/localData.ts writeDraft): the box and every other place
 * that writes a chat's draft (lib/reload-guard.ts) keep it there. */
export const draftBaseKey = (draftId: string) => `${draftId}:base`

/** The app's words of a message: '' for typed, all of it for app, its base for prefilled. */
export const writtenOf = (p: Provenance, content: string): string => (p.kind === 'app' ? content : p.kind === 'prefilled' ? p.base : '')

/** Put the app's own text in a chat box's draft (it opens with it): its base goes with it, so it is sent as the app's,
 * never as typed. Nothing when the person already has a draft there. */
export function writeAppDraft(userId: string, draftId: string, text: string): void {
  if (readDraft(userId, draftId)) return
  writeDraft(userId, draftId, text)
  writeDraft(userId, draftBaseKey(draftId), text)
}

/** Put words in a chat box's draft with the app's part of them as its base (`base`, '' for typed): the two always go
 * together, so the box sends them as they were, never the app's as typed (store/chats.ts keepWaitingWords). */
export function writeDraftWithBase(userId: string, draftId: string, text: string, base: string): void {
  writeDraft(userId, draftId, text)
  writeDraft(userId, draftBaseKey(draftId), base)
}

/** Empty a chat box's draft and its base only while they still hold exactly `text` and `base` (what was put there by
 * writeDraftWithBase): anything the person changed since stays. True when they were emptied. */
export function clearDraftIfStill(userId: string, draftId: string, text: string, base: string): boolean {
  if (readDraft(userId, draftId) !== text || readDraft(userId, draftBaseKey(draftId)) !== base) return false
  clearDraft(userId, draftId)
  return true
}

/** Empty a chat box's draft and its base, as a send does (components/chat/Composer.tsx): for a question sent another way
 * in place of what was in the box (a demo suggestion, components/demo/FreeRoam.tsx). */
export function clearDraft(userId: string, draftId: string): void {
  writeDraft(userId, draftId, '')
  writeDraft(userId, draftBaseKey(draftId), '')
}
