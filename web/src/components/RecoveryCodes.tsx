// The ten recovery codes of two-step sign-in, shown once (server/src/auth/mfa.ts): at enrolment (pages/Auth.tsx
// MfaGate) and after "Make new codes" in Settings › Security. Copy and Download keep them outside the app; "I saved
// them" without either asks once, because they are never shown again.
import { Check, Copy, Download } from 'lucide-react'
import { useState } from 'react'
import { PRODUCT } from '@mycel/shared'
import { saveBlob } from '../lib/api'
import { formatDateTime } from '../lib/format'
import { recoveryCodesFileName, recoveryCodesText } from '../lib/recoveryCodes'
import { useLocale, useT } from '../i18n'
import { useMe } from '../store/session'
import { Button, confirmDialog, useCopy } from './ui'

type Kept = 'copied' | 'downloaded' | null

/** Whether the codes were copied or downloaded, and `leave()`: true when the person may leave them (kept, or they said
 * so after the question). A dialog around the codes uses it for its own close (Esc, ×) too. */
export function useRecoveryKeep() {
  const t = useT()
  const [kept, setKept] = useState<Kept>(null)
  const leave = async () => kept !== null || confirmDialog({ title: t('mfa.recoveryUnsavedTitle'), body: t('mfa.recoveryUnsavedBody'), confirm: t('mfa.recoveryUnsavedGo'), cancel: t('mfa.recoveryUnsavedBack') })
  return { kept, setKept, leave }
}

export function RecoveryCodes({ codes, onDone, doneLabel, keep }: { codes: string[]; onDone: () => void; doneLabel?: string; keep?: ReturnType<typeof useRecoveryKeep> }) {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  const { copied, copy } = useCopy(2500)
  const own = useRecoveryKeep()
  const { kept, setKept, leave } = keep ?? own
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
  const done = async () => {
    if (await leave()) onDone()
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
      <Button type="button" variant="primary" className="w-full" onClick={() => void done()} data-testid="mfa-recovery-done">
        {doneLabel ?? t('mfa.recoveryDone')}
      </Button>
    </div>
  )
}
