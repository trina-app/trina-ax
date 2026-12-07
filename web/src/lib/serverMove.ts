// The hosting service moving this team's server to a bigger one (a team that paid on the small shared server). The
// server reads it from the control plane's notices.json and gives it with GET /api/managed/notices (serverMove), which
// components/ManagedNoticesBanner.tsx reads every POLL_MS; it is known BEFORE the move stops the server (the control
// plane says "waiting" from the payment on and stops the server at least 5 minutes later), so when the connection drops
// the banner can say why (components/Layout.tsx ConnectionBanner) instead of "check your internet connection". The
// app reconnects by itself as for any dropped connection.
import { create } from 'zustand'
import { serverMoveUnderway, type ServerMoveInfo } from '@mycel/shared/api'

/** how often the notices (and this state) are read: shorter than the control plane's 5-minute heads-up before the stop */
export const SERVER_MOVE_POLL_MS = 2 * 60_000

export const useServerMove = create<{ move: ServerMoveInfo | null }>(() => ({ move: null }))

/** an answer of GET /api/managed/notices: undefined (an older or self-hosted server) counts as no move */
export function noteServerMove(m: ServerMoveInfo | null | undefined) {
  useServerMove.setState({ move: m ?? null })
}

/** a move is on its way now (waiting or moving, not late) */
export function useServerMoving(now = Date.now()): boolean {
  const move = useServerMove((s) => s.move)
  return serverMoveUnderway(move, now)
}
