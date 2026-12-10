// "방 사람에게 공유" for a room's side chat (✦; docs/decisions/20261202-side-chat-share-room.md): its creator shares it
// with the people of the room it was opened beside, and only them (they read the room already; guests never see it;
// whoever leaves the room loses it). The server's own check and key, as the Share dialog's (ChatShareDialog.tsx "Share
// in one press"): the dialog asks what the room's people would see that they could not before (POST …/audience/preview
// {room: true}) and shows it in place (components/ShareWarning.tsx); Share sends the preview's key and the server saves
// only with the key of what they would see now (else it answers "confirm" and the dialog shows that, Share again
// saves). Shared already: who sees it and Stop sharing. Anyone else in it: who shared it with whom, read only.
import { useCallback, useEffect, useState } from 'react'
import type { Chat, ChatAudience, ShareCheck } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'
import { api, API, ApiError, errorText, isConnectionError } from '../../lib/api'
import { keepFaces } from '../../lib/sharedChat'
import { isPrivateChannel } from '../../lib/rooms'
import { useChats } from '../../store/chats'
import { useRooms } from '../../store/rooms'
import { toast } from '../../store/ui'
import { useRoomTitle } from '../rooms/RoomIcon'
import { Button, ErrorNote, Modal, Skeleton } from '../ui'
import { GreyLine, ShareWarning, shareAtStake, shareGreyLine } from '../ShareWarning'

/** The side chat's room in the words of its header ("#Design", or a DM's person), from my rooms; null while unknown. */
export function useSideRoomLabel(roomId: string | null | undefined, fallback?: string): string | null {
  const room = useRooms((s) => (roomId ? s.rooms.find((r) => r.id === roomId) : undefined))
  const title = useRoomTitle()
  // "#" only for a channel: a DM is its person, an unnamed group chat its people ("QA Member, QA Owner": QA 12-03 NEW-B-4
  // read "#QA Member, …" as a channel)
  if (room) return room.kind === 'dm' || (room.kind === 'group' && !isPrivateChannel(room)) ? title(room) : `#${title(room)}`
  return fallback ? `#${fallback}` : null
}

type Check = { check: ShareCheck; key: string; again: boolean }

export function SideChatShareDialog({ chat, onClose, returnTo }: { chat: Pick<Chat, 'id' | 'title'> & Partial<Pick<Chat, 'sideRoomId' | 'shared'>>; onClose: () => void; returnTo?: HTMLElement | null }) {
  const t = useT()
  const locale = useLocale()
  const [audience, setAudience] = useState<ChatAudience | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [check, setCheck] = useState<Check | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const room = audience?.room
  const label = useSideRoomLabel(room?.id ?? chat.sideRoomId, room?.name || undefined) ?? t('chat.roomShare.thisRoom')
  const editable = !!audience?.canEdit && !!room
  const sharedNow = !!room?.shared

  const fail = (e: unknown) => setError(e instanceof ApiError && !isConnectionError(e) && e.status < 500 ? errorText(e, locale, t('chat.share.saveFailed')) : t('chat.share.saveFailed'))
  useEffect(() => {
    let live = true
    api.call(API.getChatAudience, { params: { id: chat.id } }).then((a) => { if (live) setAudience(a) }, (e) => { if (live) setLoadError(e) })
    return () => { live = false }
  }, [chat.id])
  // the check, once the dialog knows it may share (not shared yet)
  useEffect(() => {
    if (!editable || sharedNow) return
    let live = true
    api.call(API.previewChatAudience, { params: { id: chat.id }, body: { subjects: [], room: true } })
      .then((r) => { if (live) setCheck({ check: r.check, key: r.previewKey, again: false }) }, (e) => { if (live) fail(e) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.id, editable, sharedNow])

  const saved = useCallback((c: Chat) => {
    const before = useChats.getState().chats.find((x) => x.id === c.id)
    useChats.getState().upsertChat(keepFaces(before, c))
  }, [])
  const share = async () => {
    if (busy || !check) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.call(API.putChatAudience, { params: { id: chat.id }, body: { subjects: [], room: true, ...(check.key ? { confirmKey: check.key } : {}) } })
      if (r.status === 'confirm') { setCheck({ check: r.check, key: r.confirmKey, again: true }); return }
      saved(r.chat)
      onClose()
      toast({ level: 'success', text: t('chat.roomShare.done', { room: label }), ms: 8_000 })
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const stop = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.call(API.putChatAudience, { params: { id: chat.id }, body: { subjects: [], room: false } })
      if (r.status === 'saved') saved(r.chat)
      onClose()
      toast({ level: 'success', text: t('chat.roomShare.stopped'), ms: 8_000 })
    } catch (e) { fail(e) } finally { setBusy(false) }
  }

  const n = room?.members ?? 0
  const stake = check && shareAtStake(check.check)
  const grey = check && !stake ? shareGreyLine(t, check.check) : null
  const footer = !audience ? null : editable && !sharedNow ? (
    <>
      <Button onClick={onClose} data-testid="side-share-cancel">{t('common.cancel')}</Button>
      <Button variant="primary" onClick={() => void share()} busy={busy} disabled={!check} data-testid="side-share-confirm">{t('chat.roomShare.share')}</Button>
    </>
  ) : editable && sharedNow ? (
    <>
      <Button variant="ghost-danger" onClick={() => void stop()} busy={busy} className="mr-auto" data-testid="side-share-stop">{t('chat.roomShare.stop')}</Button>
      <Button onClick={onClose} data-testid="side-share-close">{t('common.close')}</Button>
    </>
  ) : <Button onClick={onClose} data-testid="side-share-close">{t('common.close')}</Button>

  return (
    <Modal open onClose={onClose} title={t('chat.roomShare.title')} footer={footer} returnTo={returnTo} width={440}>
      <div className="space-y-3 text-sm leading-6 break-keep text-ink" data-testid="side-share-dialog">
        {!audience && !loadError && <Skeleton lines={2} />}
        {!!loadError && <ErrorNote>{errorText(loadError, locale, t('error.network'))}</ErrorNote>}
        {audience && !room && <p className="text-muted" data-testid="side-share-gone">{t('chat.shareBlocked.sideGone')}</p>}
        {audience && room && editable && !sharedNow && <p data-testid="side-share-body">{t('chat.roomShare.body', { room: label, n })}</p>}
        {audience && room && sharedNow && (
          <p data-testid="side-share-shared">{editable ? t('chat.roomShare.bodyShared', { room: label, n }) : t('chat.roomShare.bodyMember', { room: label, n, name: audience.by.name })}</p>
        )}
        {/* the room's guests are in its name but not in the number (they never see the chat): said once */}
        {audience && room && room.guests ? <p className="text-muted" data-testid="side-share-guests">{t('chat.roomShare.guestsNote', { n: room.guests })}</p> : null}
        {editable && !sharedNow && check?.again && <p className="text-muted" data-testid="side-share-again">{t('chat.roomShare.changed')}</p>}
        {editable && !sharedNow && check && stake && <ShareWarning check={check.check} names={label} grey={false} compact testId="side-share-warning" />}
        {editable && !sharedNow && grey && <GreyLine text={grey} testId="side-share-grey" />}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  )
}
