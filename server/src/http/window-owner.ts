// The window a request speaks for (x-mycel-window, a long-poll's windowId) belongs to the sign-in that first used it
// (realtime/hub.ts claimWindow; docs/decisions/20261201-window-session-binding.md): another sign-in of the same person
// never starts a turn in it, polls its calls, answers them or checks a computer's apps through it.
import type { Context } from 'hono'
import { WINDOW_HEADER } from '@mycel/shared/api'
import type { AppEnv } from './env'
import type { AuthInfo } from '../services'
import { fail } from './errors'
import { WINDOW_OF_ANOTHER_SIGN_IN, type Hub } from '../realtime/hub'

export const WINDOW_RE = /^[A-Za-z0-9_-]{8,64}$/

/** This window id, which this sign-in owns now (claimed when nobody does); another sign-in's: a clear 403. */
export function ownWindow(hub: Pick<Hub, 'claimWindow'>, auth: AuthInfo, windowId: string): string {
  if (!hub.claimWindow(auth.user.id, windowId, auth.session.id)) fail('forbidden', WINDOW_OF_ANOTHER_SIGN_IN)
  return windowId
}

/** The window a request came from (x-mycel-window) when this sign-in owns it; no header (or not an id): null. */
export function windowOf(c: Context<AppEnv>, hub: Pick<Hub, 'claimWindow'>, auth: AuthInfo): string | null {
  const w = c.req.header(WINDOW_HEADER)
  return w && WINDOW_RE.test(w) ? ownWindow(hub, auth, w) : null
}
