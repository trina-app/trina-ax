// Before an owner or admin connects Google for the whole team (a Drive shared with the team, a team Gmail, Calendar,
// Docs or Sheets; DriveShares.tsx and GoogleAppTeam.tsx only): owners and admins of a team that connected a Google
// Workspace account for the whole team must use two-step sign-in (server/src/auth/mfa.ts teamWorkspaceGoogleConnected,
// policy 'google', docs/decisions/20261205-admin-mfa-team-workspace-only.md); a consumer @gmail.com account does not
// turn it on, and the account is not known before Google opens, so the line says "a Google Workspace account". A
// person's own Drive or Google app does not turn it on, so their own connection rows do not show it. Shown only to an owner or admin who has no authenticator yet, so the
// code step right after connecting is no surprise. Members never see it (they are not asked).
import type { Me } from '@mycel/shared/api'
import { useT } from '../../i18n'
import { useMe } from '../../store/session'

/** this person is an owner or admin without an authenticator, on a server that asks for codes at all */
export function googleMfaNoticeFor(me: Me | null | undefined): boolean {
  if (!me || (me.user.role !== 'owner' && me.user.role !== 'admin')) return false
  return !!me.session.mfaPolicy && !me.session.mfa?.enrolled
}

export function GoogleMfaNote() {
  const t = useT()
  const me = useMe()
  if (!googleMfaNoticeFor(me)) return null
  return <p className="border-l-2 border-warn py-1 pl-3 text-sm text-muted" role="note" data-testid="google-mfa-note">{t('google.mfaNotice')}</p>
}
