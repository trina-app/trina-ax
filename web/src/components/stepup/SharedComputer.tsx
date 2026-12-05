// "This is a shared computer" (server/src/auth/mfa.ts): a step-up with the authenticator remembers this device unless it
// is ticked (trustDevice false). Off by default; only in a browser: the desktop and phone apps are one person's own.
import { clientKind } from '../../lib/desktop'
import { useT } from '../../i18n'
import { useMe } from '../../store/session'

export function SharedComputer({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  const client = useMe()?.session.client ?? clientKind()
  if (client !== 'web') return <p className="text-xs text-muted" data-testid="step-up-remembered">{t('stepUp.remembered')}</p>
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted" data-testid="step-up-remembered">{t('stepUp.remembered')}</p>
      <label className="flex items-start gap-2 text-sm text-ink" data-testid="step-up-shared">
        <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid="step-up-shared-check" />
        <span>{t('stepUp.shared')}</span>
      </label>
    </div>
  )
}
