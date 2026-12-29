// "Suggest to team" under a skill the AI kept on its own (docs/decisions/20261229-team-skill-offer.md): the server
// offered it (Step.skill.teamOffer 'open', once per skill). One plain line, the button and a close. The button opens the
// "Suggest as skill" dialog with the skill's text, so the person reads what goes before a reviewer does (a taken name
// goes as an edit to that skill there). Sent or closed: the step records it and the line goes, also after a reload.
import { X } from 'lucide-react'
import { createContext, useContext, useState } from 'react'
import type { Step } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { useT } from '../../i18n'
import SuggestSkillDialog from '../SuggestSkillDialog'
import { Tooltip } from '../Tooltip'

/** Is the offer line shown under this step? Only an open offer on a skill that is still there. */
export const teamOfferOpen = (step: Step): boolean => step.skill?.teamOffer === 'open' && step.skill.change !== 'deleted' && !step.undone

/** The answer a step row is in: the person's own answer, once it ended (Messages.tsx). Absent while it streams (the
 * turn's last save of its steps would write the offer back as open: review of #1583), on someone else's answer and in a
 * step list on its own: no offer line there. */
export const StepAnswerScope = createContext<{ chatId: string; messageId: string } | null>(null)

export function StepTeamOffer({ step }: { step: Step }) {
  const t = useT()
  const scope = useContext(StepAnswerScope)
  const [done, setDone] = useState(false)
  const [open, setOpen] = useState(false)
  if (done || !scope || !teamOfferOpen(step)) return null
  const skill = step.skill!
  const record = (outcome: 'sent' | 'dismissed') => {
    setDone(true)
    // (the line is gone in this window either way; a failed record only brings it back after a reload)
    void api.call(API.setStepTeamOffer, { params: { id: scope.chatId, messageId: scope.messageId }, body: { stepId: step.id, outcome } }).catch(() => undefined)
  }
  // the skill's folder name: the dialog reads its header for the name people see
  const folder = skill.path.replace(/\/SKILL\.md$/, '').split('/').pop() ?? ''
  return (
    <div className="ml-6 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-muted" data-testid="skill-team-offer">
      <span className="min-w-0">{t('skill.teamOfferLine')}</span>
      <button type="button" onClick={() => setOpen(true)} className="touch-hit shrink-0 font-medium text-accent-text hover:underline" data-testid="skill-team-offer-send">
        {t('skill.teamOffer')}
      </button>
      <Tooltip label={t('common.close')}>
        <button type="button" onClick={() => record('dismissed')} aria-label={t('common.close')}
          className="touch-hit shrink-0 rounded-sm p-0.5 text-faint hover:bg-hover hover:text-ink" data-testid="skill-team-offer-close">
          <X size={12} aria-hidden />
        </button>
      </Tooltip>
      {open && <SuggestSkillDialog source={{ kind: 'file', path: skill.path }} initialName={folder} onSent={() => record('sent')} onClose={() => setOpen(false)} />}
    </div>
  )
}
