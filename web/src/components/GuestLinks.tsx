// A place's guest links nobody has used yet (QA audit 12-02 B3; docs/decisions/20261202-files-sharing-p1.md): under
// "Invite a guest" in the project's Share dialog, so whoever made a link sees it again, makes a new copy of a lost one or
// cancels one, and each link no longer holds one of the plan's guest places unseen for 7 days. Only when there is one.
// Each row: who it is for (the maker's words, else "Guest link"), until when it works (and who made it, for the owner and
// admins, who see every link into the place), "Copy new link" (the old address is never kept, so a new link replaces
// it in the same write: POST /api/guest-invites/:id/renew) and ✕ (DELETE /api/guest-invites/:id: its place is free
// again). GET /api/guest-invites lists them; a refusal (someone who may not invite here) shows nothing.
import { Copy, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { PendingGuestLink } from '@mycel/shared/api'
import { api, API, errorText } from '../lib/api'
import { formatShortDate } from '../lib/format'
import { useLocale, useT } from '../i18n'
import { toast } from '../store/ui'
import { absoluteUrl } from './handover/LeadInvite'
import { useCopyLink } from './ShareCopyLink'
import { ListHeading, ListRow } from './list/List'
import { Button, IconButton } from './ui'

export function GuestLinks({ place }: { place: { kind: 'room' | 'project'; id: string } }) {
  const t = useT()
  const [items, setItems] = useState<PendingGuestLink[] | null>(null)
  const load = useCallback(() => {
    api.call(API.listGuestLinks, { query: { kind: place.kind, id: place.id } }).then((r) => setItems(r.items), () => setItems(null))
  }, [place.kind, place.id])
  useEffect(load, [load])
  if (!items?.length) return null
  return (
    <section aria-labelledby="guest-links-title" data-testid="guest-links">
      <ListHeading id="guest-links-title">{t('guest.links.title')}</ListHeading>
      <p className="mt-0.5 text-xs break-keep text-faint">{t('guest.links.holds')}</p>
      <ul className="-mx-2 mt-1 max-sm:-mx-1">
        {items.map((l) => <GuestLinkRow key={l.id} link={l} onChanged={load} />)}
      </ul>
    </section>
  )
}

function GuestLinkRow({ link: l, onChanged }: { link: PendingGuestLink; onChanged: () => void }) {
  const t = useT()
  const locale = useLocale()
  const copy = useCopyLink()
  const [busy, setBusy] = useState<'renew' | 'cancel' | null>(null)
  const name = l.guestName || t('guest.links.noName')
  const date = formatShortDate(l.expiresAt, locale)
  const renew = async () => {
    if (busy) return
    setBusy('renew')
    try {
      const r = await api.call(API.renewGuestLink, { params: { id: l.id } })
      // copied, or refused by the browser (its own toast shows the link): the old one is gone either way
      if (await copy(absoluteUrl(r.url))) toast({ level: 'success', text: t('guest.links.renewed') })
      onChanged()
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
      onChanged()
    } finally {
      setBusy(null)
    }
  }
  const cancel = async () => {
    if (busy) return
    setBusy('cancel')
    try {
      await api.call(API.cancelGuestLink, { params: { id: l.id } })
      toast({ level: 'success', text: t('guest.links.cancelled') })
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setBusy(null)
      onChanged()
    }
  }
  return (
    <ListRow
      name={name}
      meta={l.mine || !l.createdBy ? t('guest.links.until', { date }) : t('guest.links.byUntil', { name: l.createdBy.name, date })}
      li={{ 'data-testid': 'guest-link-row', 'data-id': l.id }}
      actions={
        <span className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="ghost" busy={busy === 'renew'} disabled={!!busy} onClick={() => void renew()} title={t('guest.links.renewTip')} data-testid="guest-link-renew">
            <Copy size={14} aria-hidden /> {t('guest.links.renew')}
          </Button>
          <IconButton label={t('guest.links.cancelLabel', { name })} disabled={!!busy} onClick={() => void cancel()} className="touch-hit shrink-0" data-testid="guest-link-cancel">
            <X size={14} aria-hidden />
          </IconButton>
        </span>
      }
    />
  )
}
