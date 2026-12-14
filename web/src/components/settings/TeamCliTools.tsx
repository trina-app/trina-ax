// Settings › Connectors › Team CLI tools (docs/AGENTS/plan/20261211-0342-team-cli-admin.md): read-only, the team's CLI
// tools this person may ask the AI to use (GET /api/team-cli-tools: their access rule names them, the team's dev
// environment is on, never a guest). One row each: the tool, what it is for, whose token it runs as, and "Ask … to use
// it" (Home's box with a first line in it, nothing sent). Nothing at all when there are none. An owner or admin manages
// them in Admin › Connected apps › CLI tools.
import { useEffect, useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { API, type TeamCliMemberTool } from '@mycel/shared/api'
import { api } from '../../lib/api'
import { aiName } from '../../lib/tabs'
import { useT } from '../../i18n'
import { Button } from '../ui'
import { ConnectionRow, connectionLogo } from '../integrations/ConnectionRow'
import { LogoTile } from '../integrations/ConnectorsView'
import { cliLine, cliLogo } from '../integrations/TeamCliAdmin'

export function TeamCliTools() {
  const t = useT()
  const navigate = useNavigate()
  const headingId = useId()
  const [items, setItems] = useState<TeamCliMemberTool[]>([])
  // an older server has no such list: nothing shows
  useEffect(() => { api.call(API.myTeamCliTools).then((r) => setItems(r.items), () => {}) }, [])
  if (!items.length) return null
  const ai = aiName(t)
  return (
    <section aria-labelledby={headingId} data-testid="team-cli-tools">
      <h3 id={headingId} className="mb-1 text-title-sm font-semibold">{t('teamCli.membersTitle')}</h3>
      <p className="text-sm text-muted">{t('teamCli.membersDesc', { ai })}</p>
      <ul className="mt-2">
        {items.map((x) => (
          <ConnectionRow key={x.id} testId="team-cli-tool" data={{ 'data-id': x.id }} className="border-b border-line last:border-b-0" wrap
            logo={<LogoTile src={cliLogo(x.id)} className={connectionLogo} />} name={x.name}
            line={t(cliLine(x.id))}
            more={<span className="mt-0.5 block text-xs text-faint" data-testid="team-cli-tool-runs-as">{x.addedBy ? t('teamCli.memberRunsAs', { vendor: x.vendor, name: x.addedBy }) : t('teamCli.memberRunsAsGone', { vendor: x.vendor })}</span>}
            end={<Button size="sm" className="shrink-0" onClick={() => navigate(`/?prompt=${encodeURIComponent(t('teamCli.askPrompt', { name: x.name }))}`)} data-testid="team-cli-tool-ask">{t('teamCli.askShort', { ai })}</Button>} />
        ))}
      </ul>
    </section>
  )
}
