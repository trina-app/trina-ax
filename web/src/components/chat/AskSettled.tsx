// A question the AI asked on a card, once the person answered it: the question, then what they chose, kept where it was
// asked in the answer (lib/answerFlow.ts askSettled), like an answered question in Claude Code's transcript. Nothing to
// press: the card was answered (the open card is AskCard.tsx). The words come from the step (Step.answer: option labels,
// typed words only as "answered", server chat/ask-record.ts askStepAnswer).
import { Check, MessageCircleQuestion } from 'lucide-react'
import { chatPlaceWords } from '@mycel/shared'
import type { Step } from '@mycel/shared/api'
import { askLines } from '../../lib/answerFlow'
import { useLocale, useT } from '../../i18n'

export function AskSettled({ step, className }: { step: Step; className?: string }) {
  const t = useT()
  const locale = useLocale()
  const lines = askLines(step.answer ?? '')
  if (!lines.length) return null
  return (
    <div className={`rounded-2xl border border-line px-4 py-2.5 ${className ?? ''}`} role="group" aria-label={t('chat.cardAnswered')} data-testid="ask-settled" data-step-id={step.id}>
      <ul className="space-y-1.5">
        {lines.map((l, i) => (
          <li key={i} className="min-w-0 text-sm">
            {l.question && (
              <p className="flex min-w-0 items-start gap-1.5 text-ink" data-testid="ask-settled-question">
                <MessageCircleQuestion size={14} className="mt-[3px] shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 break-words whitespace-pre-wrap [overflow-wrap:anywhere]">{chatPlaceWords(l.question, locale)}</span>
              </p>
            )}
            <p className="flex min-w-0 items-start gap-1.5 text-muted" data-testid="ask-settled-answer">
              <Check size={14} className="mt-[3px] shrink-0 text-faint" aria-hidden />
              <span className="min-w-0 break-words whitespace-pre-wrap [overflow-wrap:anywhere]">{chatPlaceWords(l.answer, locale)}</span>
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}
