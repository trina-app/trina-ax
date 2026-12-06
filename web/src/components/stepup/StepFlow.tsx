// The steps of adding a two-step method (AuthenticatorSetup.tsx: get the app, add the account, enter the code;
// Sms.tsx SmsSetup: the number, the code): every step named, the one on screen marked, the ones before it filled. The
// same bars as the welcome steps' progress (pages/Welcome.tsx Progress), so a step flow looks one way in the app. Two or
// three short names fit a phone's width, so they show there too.
import clsx from 'clsx'
import { useT } from '../../i18n'

export function StepFlow({ steps, at, testId }: { steps: string[]; at: number; testId?: string }) {
  const t = useT()
  return (
    <ol className={clsx('grid gap-2', steps.length === 2 ? 'grid-cols-2' : 'grid-cols-3')} aria-label={t('stepUp.setup.steps')} data-testid={testId} data-at={at}>
      {steps.map((label, i) => (
        <li key={label} className="min-w-0" aria-current={i === at ? 'step' : undefined} data-step-state={i < at ? 'done' : i === at ? 'current' : 'next'}>
          <span aria-hidden className={clsx('block h-1.5 rounded-full', i <= at ? 'bg-accent' : 'bg-hover')} />
          <span className={clsx('mt-1.5 block text-xs break-keep', i === at ? 'font-medium text-ink' : 'text-faint')}>
            {label}
            {i < at && <span className="sr-only"> · {t('common.done')}</span>}
          </span>
        </li>
      ))}
    </ol>
  )
}
