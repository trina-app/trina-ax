// The ten recovery codes of two-step sign-in, shown once (server/src/auth/mfa.ts): at enrolment (pages/Auth.tsx
// MfaGate) and after "Make new codes" in Settings › Security. Copy and Download keep them outside the app; "I saved
// them" without either first says once, in place, that they are never shown again (a second press goes on).
import { Check, Copy, Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { PRODUCT } from '@mycel/shared'
import { saveBlob } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { recoveryCodesFileName, recoveryCodesText } from '../lib/recoveryCodes'
import { useLocale, useT } from '../i18n'
import { useMe } from '../store/session'
import { Button, useCopy } from './ui'

type Kept = 'copied' | 'downloaded' | null

/**
 * The codes just made at the sign-in code step, held above the page's routes (App.tsx): confirming the authenticator
 * verifies the sign-in, so the next read of the account (a language pick, a reconnect) ends the code step, and codes
 * kept in that screen's own state were gone with it, with "Page not found" at /mfa (re-QA 12-03 NEW-C-2). They stay
 * here, in this tab's memory only, until "I saved them"; `next` is where the person was heading.
 */
export const useShownRecoveryCodes = create<{ codes: string[] | null; next: string | null; userId: string | null; show: (codes: string[], next: string | null, userId: string) => void; clear: () => void; reset: () => void }>((set) => ({
  codes: null,
  next: null,
  userId: null,
  show: (codes, next, userId) => set({ codes, next, userId }),
  clear: () => set({ codes: null, next: null, userId: null }),
  reset: () => set({ codes: null, next: null, userId: null }),
}))

/** While codes not copied or downloaded are on screen, closing or reloading the tab asks first (they are not shown
 * again). */
function useAskBeforeLeaving(on: boolean) {
  useEffect(() => {
    if (!on) return
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [on])
}

/** Whether the codes were copied or downloaded, and `leave()`: true when the person may leave them (kept, or warned
 * once already); the first time without either it shows the warning instead. A dialog around the codes uses it for its
 * own close (Esc, ×) too. */
export function useRecoveryKeep() {
  const [kept, setKeptState] = useState<Kept>(null)
  const [warned, setWarned] = useState(false)
  const setKept = (k: Kept) => { setKeptState(k); setWarned(false) }
  const leave = () => {
    if (kept !== null || warned) return true
    setWarned(true)
    return false
  }
  return { kept, setKept, warned, leave }
}

export function RecoveryCodes({ codes, onDone, doneLabel, keep }: { codes: string[]; onDone: () => void; doneLabel?: string; keep?: ReturnType<typeof useRecoveryKeep> }) {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  const { copied, copy } = useCopy(2500)
  const own = useRecoveryKeep()
  const { kept, setKept, warned, leave } = keep ?? own
  useAskBeforeLeaving(kept === null)
  const [made] = useState(() => new Date().toISOString())
  const team = me?.team.name ?? PRODUCT.displayName
  const username = me?.user.username ?? ''
  const text = () => recoveryCodesText({
    title: t('mfa.recoveryFileTitle', { app: PRODUCT.displayName }), team, username, codes,
    made: formatDateTime(made, locale), note: t('mfa.recoveryFileNote'),
  })
  const onCopy = async () => {
    if (await copy(text())) setKept('copied')
  }
  const onDownload = () => {
    saveBlob(new Blob([text()], { type: 'text/plain;charset=utf-8' }), recoveryCodesFileName(team, username))
    setKept('downloaded')
  }
  const done = () => {
    if (leave()) onDone()
  }
  return (
    <div data-testid="mfa-recovery">
      <ul className="mb-3 grid grid-cols-2 gap-2 font-mono text-sm" aria-label={t('mfa.recoveryListLabel')} data-testid="mfa-recovery-codes">
        {codes.map((c) => <li key={c} className="select-all rounded-md border border-line px-2 py-1.5 text-center tabular-nums">{c}</li>)}
      </ul>
      <div className="mb-1 grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" onClick={() => void onCopy()} data-testid="mfa-recovery-copy">
          {copied ? <Check size={15} className="text-ok" aria-hidden /> : <Copy size={15} aria-hidden />}
          {t(copied ? 'common.copied' : 'mfa.recoveryCopy')}
        </Button>
        <Button type="button" variant="secondary" onClick={onDownload} data-testid="mfa-recovery-download">
          <Download size={15} aria-hidden />
          {t('mfa.recoveryDownload')}
        </Button>
      </div>
      <p className="mb-4 min-h-5 text-xs text-muted" role="status" data-testid="mfa-recovery-kept">
        {kept === 'copied' ? t('mfa.recoveryCopied') : kept === 'downloaded' ? t('mfa.recoveryDownloaded') : ''}
      </p>
      {warned && <p role="alert" className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="mfa-recovery-unsaved">{t('mfa.recoveryUnsavedBody')}</p>}
      <Button type="button" variant="primary" className="w-full" onClick={done} data-testid="mfa-recovery-done">
        {warned ? t('mfa.recoveryUnsavedGo') : doneLabel ?? t('mfa.recoveryDone')}
      </Button>
    </div>
  )
}
