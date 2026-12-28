// The ten recovery codes of two-step verification, shown once (server/src/auth/mfa.ts): at the first setup of the admin
// step-up (components/stepup/StepUp.tsx) and after "Make new codes" in Settings › Security. Copy, Download and Print keep
// them outside the app. With `savedCheck` the person ticks "I saved them" before Continue; without it, "I saved them"
// without a copy or download first says once, in place, that they are never shown again (a second press goes on).
import { Check, Copy, Download, Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { PRODUCT } from '@mycel/shared'
import { saveBlob } from '../lib/api'
import { clientKind } from '../lib/desktop'
import { formatDateTime } from '../lib/format'
import { recoveryCodesFileName, recoveryCodesText } from '../lib/recoveryCodes'
import { useLocale, useT } from '../i18n'
import { useMe } from '../store/session'
import { Button, useCopy } from './ui'
import { CheckRow } from './stepup/SharedComputer'
import { FlowActions } from './stepup/FlowActions'

type Kept = 'copied' | 'downloaded' | null

/**
 * The codes just made by the step-up's setup, held outside the screen (pages/admin/AdminLayout.tsx shows them while
 * set): confirming the authenticator steps the sign-in up, so the next read of the account would open the admin page and
 * codes kept in the screen's own state would be gone with it (re-QA 12-03 NEW-C-2). They stay here, in this tab's memory
 * only, until "I saved them"; `next` is where the person was heading (unused: the admin page asked for is under them).
 */
export const useShownRecoveryCodes = create<{ codes: string[] | null; next: string | null; userId: string | null; show: (codes: string[], next: string | null, userId: string) => void; clear: () => void; reset: () => void }>((set) => ({
  codes: null,
  next: null,
  userId: null,
  show: (codes, next, userId) => { markCodesOnScreen(userId); set({ codes, next, userId }) },
  clear: () => { unmarkCodesOnScreen(); set({ codes: null, next: null, userId: null }) },
  reset: () => { unmarkCodesOnScreen(); set({ codes: null, next: null, userId: null }) },
}))

/** Recovery codes on screen, not yet saved with "I saved them" (QA 2026-12-05): only a mark with whose they were, in
 * this tab's session storage (never the codes: they exist only on that screen, and the server keeps only their hashes).
 * After a reload the codes are gone; the mark lets the app say so and offer new ones (LostRecoveryCodes). */
const SHOWN_KEY = 'mycel.recoveryCodesOnScreen'
export function markCodesOnScreen(userId: string) {
  try { sessionStorage.setItem(SHOWN_KEY, userId) } catch { /* private window: nothing to say after a reload */ }
}
export function unmarkCodesOnScreen() {
  try { sessionStorage.removeItem(SHOWN_KEY) } catch { /* nothing kept */ }
}
/** whose recovery codes were on screen when this tab reloaded (they cannot be shown again), else null */
export function codesLostOnReload(): string | null {
  try { return sessionStorage.getItem(SHOWN_KEY) } catch { return null }
}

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

/** The codes as a page to print (a new window with only them; nothing leaves the browser). Only in a browser: the
 * desktop and phone apps send a new window to the system browser. */
function printCodes(title: string, text: string) {
  const w = window.open('', '_blank', 'width=600,height=700')
  if (!w) return false
  const pre = w.document.createElement('pre')
  pre.textContent = text
  pre.style.font = '14px/1.6 ui-monospace, Menlo, monospace'
  w.document.title = title
  w.document.body.appendChild(pre)
  w.focus()
  w.print()
  return true
}

export function RecoveryCodes({ codes, onDone, doneLabel, keep, savedCheck }: { codes: string[]; onDone: () => void; doneLabel?: string; keep?: ReturnType<typeof useRecoveryKeep>; savedCheck?: boolean }) {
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
  const [saved, setSaved] = useState(false)
  const printable = savedCheck && clientKind() === 'web'
  const onPrint = () => {
    if (printCodes(t('mfa.recoveryFileTitle', { app: PRODUCT.displayName }), text())) setKept('downloaded')
  }
  const done = () => {
    if (savedCheck) { if (saved) onDone(); return }
    if (leave()) onDone()
  }
  return (
    <div className="space-y-3" data-testid="mfa-recovery">
      <ul className="grid grid-cols-2 gap-x-2 gap-y-1.5 rounded-lg bg-subtle px-2 py-3 font-mono text-sm" aria-label={t('mfa.recoveryListLabel')} data-testid="mfa-recovery-codes">
        {codes.map((c) => <li key={c} className="text-center tabular-nums select-all">{c}</li>)}
      </ul>
      <div className={printable ? 'grid grid-cols-2 gap-2 sm:grid-cols-3' : 'grid grid-cols-2 gap-2'}>
        <Button type="button" variant="secondary" onClick={() => void onCopy()} data-testid="mfa-recovery-copy">
          {copied ? <Check size={15} className="text-ok" aria-hidden /> : <Copy size={15} aria-hidden />}
          {t(copied ? 'common.copied' : 'mfa.recoveryCopy')}
        </Button>
        <Button type="button" variant="secondary" onClick={onDownload} data-testid="mfa-recovery-download">
          <Download size={15} aria-hidden />
          {t('mfa.recoveryDownload')}
        </Button>
        {printable && (
          <Button type="button" variant="secondary" onClick={onPrint} data-testid="mfa-recovery-print">
            <Printer size={15} aria-hidden />
            {t('mfa.recoveryPrint')}
          </Button>
        )}
      </div>
      {/* always there (a live region), no room of its own while empty */}
      <p className="text-xs text-muted empty:sr-only" role="status" data-testid="mfa-recovery-kept">
        {kept === 'copied' ? t('mfa.recoveryCopied') : kept === 'downloaded' ? t('mfa.recoveryDownloaded') : ''}
      </p>
      {savedCheck && (
        <CheckRow checked={saved} onChange={setSaved} testId="mfa-recovery-saved">{t('mfa.recoverySaved')}</CheckRow>
      )}
      {!savedCheck && warned && <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="mfa-recovery-unsaved">{t('mfa.recoveryUnsavedBody')}</p>}
      <FlowActions cancel={false}>
        <Button type="button" variant="primary" onClick={done} disabled={savedCheck && !saved} data-testid="mfa-recovery-done">
          {savedCheck ? doneLabel ?? t('mfa.continue') : warned ? t('mfa.recoveryUnsavedGo') : doneLabel ?? t('mfa.recoveryDone')}
        </Button>
      </FlowActions>
    </div>
  )
}
