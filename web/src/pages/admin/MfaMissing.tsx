// Admin › Members: the owners and admins who have not set up two-step sign-in yet (GET /api/admin/users mfaMissing;
// server/src/auth/mfa.ts). They are asked at their next sign-in and can reach nothing of the team before it, so a notice
// inside the app would wait unseen: "Copy reminder" gives a message to send them however the team talks (chat, mail,
// a messenger), with this team's address. The list goes once everyone has one. Where a team Google Workspace
// connection makes it required (Me.session.mfaPolicy 'google'), the line under the title says so.
import type { User } from '@mycel/shared/api'
import { useT } from '../../i18n'
import { useMe } from '../../store/session'
import { CopyButton } from '../../components/ui'
import { Card } from './common'

export function MfaMissing({ ids, people }: { ids: string[] | undefined; people: User[] }) {
  const t = useT()
  const me = useMe()
  const list = (ids ?? []).map((id) => people.find((u) => u.id === id)).filter((u): u is User => !!u)
  if (!list.length) return null
  const address = typeof location !== 'undefined' ? location.origin : ''
  const team = me?.team.name ?? ''
  return (
    <Card title={t('members.mfaMissing.title', { count: list.length })} desc={t(me?.session.mfaPolicy === 'google' ? 'members.mfaMissing.descGoogle' : 'members.mfaMissing.desc')} testId="members-mfa-missing">
      <ul className="divide-y divide-line">
        {list.map((u) => (
          <li key={u.id} className="flex items-center gap-3 py-2.5 text-sm" data-testid="mfa-missing-row">
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium">{u.name}</span> <span className="text-faint">@{u.username}</span>
              {u.id === me?.user.id && <span className="text-faint"> · {t('members.mfaMissing.you')}</span>}
            </span>
            {u.id !== me?.user.id && (
              <CopyButton showLabel label={t('members.mfaMissing.remind')} copiedLabel={t('members.mfaMissing.copied')}
                text={() => t('members.mfaMissing.message', { name: u.name, team, address, username: u.username })} testId={`mfa-remind-${u.username}`} />
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}
