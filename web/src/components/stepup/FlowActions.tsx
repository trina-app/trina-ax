// The buttons of one step of the step-up and its setups (StepUp.tsx, AuthenticatorSetup.tsx, Sms.tsx, RecoveryCodes.tsx):
// in a dialog, the dialog's own footer row as every other dialog's (ui.tsx ModalFooter): the way back on the left, else
// Cancel beside the one main button on the right. On a page (the Admin step-up) the main button is as wide as the column
// and the way back is a quiet row under it. A submit button names its form (`form`), since the footer is outside it.
import { ChevronLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '../../i18n'
import { Button, ModalFooter, useModalClose } from '../ui'
import { FlowLink } from './FlowLink'

export interface FlowBack { label: string; onClick: () => void; testId: string }

export function FlowActions({ back, cancel = true, children }: {
  back?: FlowBack
  /** false: nothing to cancel (recovery codes already made) */
  cancel?: boolean
  children?: ReactNode
}) {
  const t = useT()
  const close = useModalClose()
  if (!close) {
    return (
      <div className="space-y-3">
        {children && <div className="grid">{children}</div>}
        {back && <FlowLink icon={<ChevronLeft size={15} aria-hidden />} label={back.label} onClick={back.onClick} testId={back.testId} />}
      </div>
    )
  }
  return (
    <ModalFooter>
      {back ? <Button variant="ghost" className="mr-auto" onClick={back.onClick} data-testid={back.testId}>{back.label}</Button>
        : cancel && <Button variant="ghost" onClick={close} data-testid="flow-cancel">{t('common.cancel')}</Button>}
      {children}
    </ModalFooter>
  )
}
