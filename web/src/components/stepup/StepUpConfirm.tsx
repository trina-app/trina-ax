// "본인 확인하기" beside an inline error line that keeps only its words (a dialog's red line under its form), for a refusal
// of the admin step-up outside Admin (lib/stepUpRefusal.ts): it opens "Confirm it's you", then `onConfirmed` (the same
// change again). Nothing for any other error. Where the line is an ErrorNote, its `error` does the same.
import { useT } from '../../i18n'
import { confirmThenRetry, isStepUpRefusal } from '../../lib/stepUpRefusal'
import { Button } from '../ui'

export function StepUpConfirm({ error, onConfirmed, testId = 'step-up-confirm' }: { error: unknown; onConfirmed?: () => void; testId?: string }) {
  const t = useT()
  if (!isStepUpRefusal(error)) return null
  return (
    <Button type="button" size="sm" variant="secondary" onClick={() => confirmThenRetry(onConfirmed)} data-testid={testId}>
      {t('stepUp.confirm')}
    </Button>
  )
}
