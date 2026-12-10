// The quiet "Hide" of a Home onboarding card (the member welcome card, the 7-day goal, "Ready in your team"): small
// muted words, not a ✕, the same on every card (owner 2026-11-20: every Home onboarding card can be closed). On a phone
// it is a full 44px target. The goal and "Ready in your team" keep their hide in the person's preferences on the server
// (prefs.goalCard, prefs.preparedCard: the same on every device, the app and the browser alike), with an undo toast and
// a way back (HomeCardsShowAgain: Settings › Profile, and Admin › Home for the goal). The My setup card keeps its own
// record (store/memberWelcome.ts) and its own way back in Settings › Profile, any time (MySetupShowAgain: "Show the welcome tour again").
import clsx from 'clsx'
import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useT, type MessageKey } from '../../i18n'
import { useMe, useSession } from '../../store/session'
import { useMemberWelcome } from '../../store/memberWelcome'
import { toast } from '../../store/ui'
import { isGuestMe } from '../../lib/guests'

export function CardHide({ onClick, label, testId, className, disabled }: { onClick: () => void; label: string; testId: string; className?: string; disabled?: boolean }) {
  const t = useT()
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} className={clsx('touch-hit shrink-0 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-hover hover:text-ink disabled:opacity-60 max-md:min-h-11', className)} data-testid={testId}>
      {t('common.hide')}
    </button>
  )
}

/** The Home cards a person can hide for good, by their preference key. */
export type HomeCard = 'goalCard' | 'preparedCard'
const SHOW: Record<HomeCard, MessageKey> = { goalCard: 'homeCards.showGoal', preparedCard: 'homeCards.showPrepared' }
const HIDDEN: Record<HomeCard, MessageKey> = { goalCard: 'homeCards.hiddenGoal', preparedCard: 'homeCards.hiddenPrepared' }

/** Whether the person hid this card, and the hide (kept on the server, an undo toast that brings it back). */
export function useCardHidden(card: HomeCard): { hidden: boolean; hide: () => void } {
  const t = useT()
  const hidden = useMe()?.user.prefs?.[card] === 'hidden'
  const set = (v: 'hidden' | null) => useSession.getState().updatePrefs({ [card]: v })
  const hide = () => void set('hidden').then(
    (ok) => {
      // false: signed out meanwhile, or a newer pick took its place (nothing to say)
      if (!ok) return
      toast({ level: 'info', text: t(HIDDEN[card]), action: { label: t('common.undo'), run: () => void set(null).catch(() => toast({ level: 'error', text: t('error.network') })) } })
    },
    () => toast({ level: 'error', text: t('error.network') }),
  )
  return { hidden, hide }
}

function forgetOldGoalDismissals() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k?.startsWith('mycel.teamGoalDone.')) localStorage.removeItem(k)
    }
  } catch { /* storage blocked: nothing kept there */ }
}

/** One quiet row per hidden Home card that brings it back ("Show the team goal on Home again"); nothing when none is
 * hidden. `cards`: which ones this place offers. */
export function HomeCardsShowAgain({ cards, testId = 'home-cards-show', className }: { cards: readonly HomeCard[]; testId?: string; className?: string }) {
  const t = useT()
  const prefs = useMe()?.user.prefs
  const [busy, setBusy] = useState(false)
  const hidden = cards.filter((c) => prefs?.[c] === 'hidden')
  if (!hidden.length) return null
  const show = (c: HomeCard) => {
    setBusy(true)
    // the reached goal hidden in this browser by an earlier version (GoalCard.tsx readDone) comes back too
    if (c === 'goalCard') forgetOldGoalDismissals()
    void useSession.getState().updatePrefs({ [c]: null }).then(
      (ok) => { if (ok) toast({ level: 'success', text: t('homeCards.back') }) },
      () => toast({ level: 'error', text: t('error.network') }),
    ).finally(() => setBusy(false))
  }
  return (
    <section className={clsx('space-y-2', className)} data-testid={testId}>
      {hidden.map((c) => (
        <button key={c} type="button" disabled={busy} onClick={() => show(c)} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 text-left text-sm hover:bg-hover disabled:opacity-60" data-testid={`${testId}-${c}`}>
          <RotateCcw size={15} className="shrink-0 text-faint" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t(SHOW[c])}</span>
        </button>
      ))}
    </section>
  )
}

/** Settings › Profile: "Show the welcome tour again", any time (not for a guest, who has no card): the My setup card
 * comes back on Home with its rows as they are (PATCH /api/me/welcome { again }; a hidden one, a finished one, one whose
 * days are over), and Home opens. The same quiet row as HomeCardsShowAgain's. */
export function MySetupShowAgain({ className }: { className?: string }) {
  const t = useT()
  const me = useMe()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  if (!me || isGuestMe(me)) return null
  const again = () => {
    setBusy(true)
    void useMemberWelcome.getState().again().then((ok) => {
      if (ok) navigate('/')
      else toast({ level: 'error', text: t('error.network') })
    }).finally(() => setBusy(false))
  }
  return (
    <section className={clsx('space-y-2', className)} data-testid="profile-my-setup">
      <button type="button" disabled={busy} onClick={again} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 text-left text-sm hover:bg-hover disabled:opacity-60" data-testid="profile-my-setup-show">
        <RotateCcw size={15} className="shrink-0 text-faint" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t('homeCards.welcomeAgain')}</span>
      </button>
    </section>
  )
}
