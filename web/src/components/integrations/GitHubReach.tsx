// What a GitHub connection signed in through the server's GitHub App can see (docs/INTEGRATIONS.md "GitHub"): GitHub
// lets the app's token reach only accounts and organizations where the app is installed, and signing in never installs
// it. So the connection's page says, from GitHub's own answer (GET /api/integrations/:id/github-reach), where it reaches,
// or that it reaches nothing yet, with the one button to GitHub's installation page. An organization's owner installs it
// there, or GitHub sends them the member's request. No picker of our own (docs/decisions/20261120-github-connector.md).
import { useRef, useState } from 'react'
import { API, type GitHubReach as Reach, type Integration } from '@mycel/shared/api'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import { useCachedRead } from '../../store/listCache'
import { Button } from '../ui'
import { ExtLink } from './AppDetail'
import { Note } from './GoogleAppConnector'

const readReach = (id: string, fresh = false) => api.call(API.githubReach, { params: { id }, query: fresh ? { fresh: '1' } : {} })

/** Only for a connected GitHub connection; nothing while it reads, and nothing when GitHub did not answer (the page's
 * details still link to the installation page). `manage`: the reader signs it in (its own, or a team one they manage).
 * Anyone else uses someone else's sign-in: installing on their own account would change nothing for it, so they get
 * only the line of where it reaches, no install button and no warning. */
export function GitHubReach({ i, manage }: { i: Integration; manage: boolean }) {
  const t = useT()
  // Check again asks GitHub now, past the server's one-minute keep: the person may have just installed the app there
  const fresh = useRef(false)
  const read = useCachedRead<Reach>(`github-reach:${i.id}`, () => { const f = fresh.current; fresh.current = false; return readReach(i.id, f) })
  const [checking, setChecking] = useState(false)
  const r = read.data
  if (!r) return null
  const again = async () => {
    setChecking(true)
    fresh.current = true
    try { await read.reload(true) } finally { setChecking(false) }
  }
  const where = r.installations.map((x) => x.all ? t('connectors.github.reachAll', { account: x.account })
    : x.repos === null ? t('connectors.github.reachChosen', { account: x.account }) : t('connectors.github.reachCount', { account: x.account, n: x.repos }))
  if (r.more) where.push(t('connectors.github.reachMore'))
  const none = r.installations.length === 0
  if (none && !manage) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="connector-github-reach" data-state={none ? 'none' : 'some'}>
      <Note tone={none ? 'warn' : undefined} testId="connector-github-reach-line">
        {none ? t('connectors.github.reachNone') : t('connectors.github.reachSome', { list: where.join(', ') })}
      </Note>
      {manage && r.installUrl && (
        <ExtLink href={r.installUrl} name={t(none ? 'connectors.github.install' : 'connectors.github.addMore')} testId="connector-github-install">
          {t(none ? 'connectors.github.install' : 'connectors.github.addMore')}
        </ExtLink>
      )}
      <Button size="sm" busy={checking} onClick={() => void again()} data-testid="connector-github-reach-recheck">{t('connectors.github.recheck')}</Button>
    </div>
  )
}
