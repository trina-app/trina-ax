// The app's connection banner (components/Layout.tsx, on every screen; the desktop and phone apps show the same web app).
import { Loader2, WifiOff } from 'lucide-react'
import { useEffect } from 'react'
import { useServerMoving } from '../lib/serverMove'
import { noteAnswer, useServerUpdating } from '../lib/serverUpdating'
import { useT } from '../i18n'
import { useMe } from '../store/session'
import { useUi } from '../store/ui'

/** "다시 연결하는 중…" while the socket is down; after 30 s "지금 연결이 안 돼요. 계속 다시 연결하고 있어요…" (answers on
 * screen stay). The one place that says it: a list that could not be read meanwhile waits quietly under it
 * (components/LoadError.tsx). The neutral surface, not amber or red: a dropped connection usually passes by itself, and
 * there is nothing to fix on this screen (docs/DECISIONS.md "How we show errors"). */
export function ConnectionBanner() {
  const t = useT()
  const conn = useUi((s) => s.conn)
  const owner = useMe()?.user.role === 'owner'
  // why it dropped, when we know: the hosting service is moving the server (known before the move, lib/serverMove.ts),
  // or the server (or the relay, for a hosted team) answered "updating" (lib/serverUpdating.ts)
  const moving = useServerMoving()
  const updating = useServerUpdating((s) => s.updating)
  const down = conn === 'reconnecting' || conn === 'offline'
  // the socket says only that it is down: one read of /api/health asks the relay or the server why (its "updating"
  // answer starts lib/serverUpdating.ts's wait, which ends once the server answers again)
  useEffect(() => { if (down) void probeHealth() }, [down, conn])
  if (!down) return null
  const offline = conn === 'offline'
  const known = moving ? 'moving' : updating ? 'updating' : null
  const text = known === 'moving' ? t('conn.moving') : known === 'updating' ? t('conn.updatingLine')
    // we do not know why: the connection; "tell the team owner" only to someone who is not the owner
    : offline ? t(owner ? 'conn.offlineOwner' : 'conn.offline') : t('conn.reconnecting')
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-line bg-subtle px-3 py-1.5 text-center text-xs font-medium text-muted" data-testid="conn-banner" data-state={conn} data-reason={known ?? undefined}>
      {offline && !known ? <WifiOff size={14} className="shrink-0" aria-hidden /> : <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden />}
      {text}
    </div>
  )
}

async function probeHealth() {
  try { noteAnswer(await fetch('/api/health', { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })) } catch { /* no answer at all: nothing more to know */ }
}
