// The chat's one line under an answer that worked on a website with none of the person's sign-ins (lib/chromeTip.ts says
// when; docs/decisions/20261130-chrome-extension-guide.md): "Trina can use your own Chrome, with the sites you're signed
// in to." with Set up (the three steps, ChromeSetupSheet) and ✕. The first time it shows, when and under which answer are
// kept (prefs.chromeTip), so it stays under that answer on every device until closed and shows again at most once in 14
// days. Gone for good once a profile is linked.
import { Globe, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Step } from '@mycel/shared/api'
import { useT } from '../../i18n'
import { aiName } from '../../lib/tabs'
import { chromeTipState } from '../../lib/chromeTip'
import { useChromeLinks, watchChromeLinks } from '../../store/chromeLinks'
import { useSession } from '../../store/session'
import { IconButton, TextAction } from '../ui'
import { ChromeSetupSheet, useChromeGuideHere } from './ChromeSetupSheet'

export interface ChromeTipProps {
  answer: { id: string; status: string; createdAt: string; steps: readonly Pick<Step, 'tool'>[] }
  question: string | undefined
  newest: boolean
  /** the person's own chat of one, asked by them */
  ownChat: boolean
  confidential: boolean
}

export function ChromeTip({ answer, question, newest, ownChat, confidential }: ChromeTipProps) {
  const t = useT()
  const computer = useChromeGuideHere()
  const wanted = ownChat && !confidential && computer
  useEffect(() => (wanted ? watchChromeLinks() : undefined), [wanted])
  const links = useChromeLinks((s) => s.count)
  const tip = useSession((s) => (s.status.kind === 'signed-in' ? s.status.me.user.prefs?.chromeTip : undefined))
  const [open, setOpen] = useState(false)
  const [closed, setClosed] = useState(false)
  const state = chromeTipState({ answer, question, newest, ownChat, confidential, computer, links, tip, now: Date.now() })
  // the first time: kept when and where, so it stays here (and nowhere else) on every device
  useEffect(() => {
    if (state === 'new') void useSession.getState().updatePrefs({ chromeTip: { at: new Date().toISOString(), msg: answer.id } }).catch(() => {})
  }, [state, answer.id])
  if (!state || closed) return null
  const close = () => {
    setClosed(true)
    void useSession.getState().updatePrefs({ chromeTip: { at: tip?.at ?? new Date().toISOString(), msg: '' } }).catch(() => {})
  }
  return (
    <>
      <div role="note" className="mt-3 flex items-center gap-2 rounded-lg bg-subtle py-1 ps-3 pe-1 text-label text-muted" data-testid="chrome-tip">
        <Globe size={14} className="shrink-0 text-accent-text" aria-hidden />
        <span className="min-w-0 flex-1 py-1 text-pretty">{t('chromeGuide.tip', { ai: aiName(t) })}</span>
        <TextAction onClick={() => setOpen(true)} data-testid="chrome-tip-open">{t('chromeGuide.setUp')}</TextAction>
        <IconButton tip label={t('common.close')} className="touch-hit shrink-0" onClick={close} data-testid="chrome-tip-close">
          <X size={14} aria-hidden />
        </IconButton>
      </div>
      <ChromeSetupSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}
