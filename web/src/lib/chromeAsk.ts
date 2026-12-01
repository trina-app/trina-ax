// Admin › Members' "Ask everyone to set up <app> in Chrome" (docs/decisions/20261130-chrome-extension-guide.md): a short
// how-to in the Everyone room's box, as a draft the owner or admin reads, changes and sends themselves (store/rooms.ts
// prefillRoomDraft). Nothing is sent by itself; a draft already in that box stays as it is. The team has no
// announcement system: the Everyone room is where the whole team reads such a message.
import { PRODUCT } from '@mycel/shared'
import { chromeStoreUrl } from '@mycel/shared/chrome-native'
import type { useT } from '../i18n'
import { aiName } from './tabs'
import { prefillRoomDraft, useRooms } from '../store/rooms'
import { toast } from '../store/ui'
import { useSession } from '../store/session'
import { teamAddressShown } from './team-address'

type T = ReturnType<typeof useT>

/** The address colleagues open: the team's own (an office app's page may be at 127.0.0.1 or a LAN address), else this page's. */
function teamHost(): string {
  const st = useSession.getState().status
  return (st.kind === 'signed-in' ? teamAddressShown(st.me.team.address) : null) ?? window.location.host
}

/** The message, in the admin's language (they read it before sending). */
export function chromeAskMessage(t: T, host: string): string {
  return t('chromeGuide.askMessage', { product: PRODUCT.displayName, ai: aiName(t), store: chromeStoreUrl('chrome'), host })
}

/** The Everyone room with the message in its box, or a notice why not (no such room for this person). */
export async function askTeamForChrome(t: T, navigate: (to: string) => void, host = teamHost()): Promise<void> {
  if (!useRooms.getState().loaded) await useRooms.getState().loadRooms().catch(() => {})
  const everyone = useRooms.getState().rooms.find((r) => r.kind === 'all')
  if (!everyone) {
    toast({ level: 'warn', text: t('chromeGuide.askNoRoom', { room: t('rooms.all') }) })
    return
  }
  const put = prefillRoomDraft(everyone.id, chromeAskMessage(t, host))
  navigate(`/rooms/${everyone.id}`)
  toast({ level: 'info', text: t(put ? 'chromeGuide.askReady' : 'chromeGuide.askDraftKept', { room: everyone.name ?? t('rooms.all') }), ms: 9000 })
}
