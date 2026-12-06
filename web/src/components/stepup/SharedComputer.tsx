// "This is a shared computer" (server/src/auth/mfa.ts): a step-up with the authenticator remembers this device unless it
// is ticked (trustDevice false). Off by default; only in a browser: the desktop and phone apps are one person's own.
import clsx from 'clsx'
import type { ReactNode } from 'react'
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
      <CheckRow checked={checked} onChange={onChange} testId="step-up-shared">{t('stepUp.shared')}</CheckRow>
    </div>
  )
}

/** A checkbox with its words, the box on the first line of text (16 px box, 20 px line): one look for every tick of the
 * step-up (QA 2026-12-05: the boxes sat above or below their text). */
export function CheckRow({ checked, onChange, testId, children, className }: { checked: boolean; onChange: (v: boolean) => void; testId: string; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('flex cursor-pointer items-start gap-2.5 text-sm leading-5 text-ink', className)} data-testid={testId}>
      <input type="checkbox" className="m-0 mt-0.5 size-4 shrink-0 accent-[var(--c-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={`${testId}-check`} />
      <span className="min-w-0">{children}</span>
    </label>
  )
}
