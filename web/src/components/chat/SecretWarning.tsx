// A service's key typed into a box whose text reaches the AI (docs/INTEGRATIONS.md "Connecting from a chat"): the
// message box, an ask_user card's answer, editing a sent message and editing a waiting one. Before sending text that is
// almost surely a key or token (shared/src/secrets.ts hasLikelyKey: a known key prefix, a private key, a JWT, a value
// labelled as a key or token), the box says that a message goes to the AI provider and stays in the chat, and points to
// the connect card. Never for a password or a verification code (owner 2026-12-02: the AI types the ones a person gives,
// like Claude). "Send anyway" sends it as it is; "Edit" goes back to the text; a changed text asks
// again. Not the broader hasSecret of titles: a commit hash, a Google Docs link or a generated folder name must not
// hold a message back.
import { ShieldAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { findLikelySecrets, secretLabel } from '@mycel/shared'
import { useT } from '../../i18n'
import { Button } from '../ui'

/** a label that names a password, not a key or token ("password", "DB_PASSWORD", "pwd", "비밀번호", "kata sandi") */
const PASSWORD_LABEL = /(?:^|[\s_.-])(?:password|passwd|passphrase|pwd)$|(?<![a-z])(?:password|passwd|passphrase|pwd)$|^(?:비밀번호|비번|패스워드|암호|kata\s?sandi)$/iu
/** the label right before a labelled value ("API_KEY=" → "API_KEY") */
const LABEL_BEFORE = /((?:api|access|private|secret|auth)\s+key|kata\s?sandi|비밀번호|비번|패스워드|암호|토큰|인증키|[A-Za-z][A-Za-z0-9_.-]*)["'`]?\s*[:=]\s*["'`]?$/iu

/**
 * Whether the text holds a service's key or token, almost surely: what shared/src/secrets.ts findLikelySecrets finds (a
 * known key or token prefix, a private key, a JWT, "Bearer <token>", a value after a label naming a key or token), never a
 * password (a value labelled as one, a password in an address or a Basic header) and never a code.
 */
export function hasLikelyKey(text: string): boolean {
  return findLikelySecrets(text).some((s) => {
    if (s.kind === 'url-credentials' || s.kind === 'basic-auth') return false
    if (s.kind !== 'labelled') return true
    const label = LABEL_BEFORE.exec(text.slice(0, s.start))?.[1]
    return !!label && secretLabel(label) && !PASSWORD_LABEL.test(label)
  })
}

/** Whether sending this text waits for "Send anyway": it is almost surely a service's key or token. */
export const holdForSecret = (text: string): boolean => hasLikelyKey(text)

/** One box's hold: `pass(anyway)` says whether `text` may go now and shows the warning (`held`) when it may not;
 * "Send anyway" calls the box's send with `pass(true)` or sends directly after `release()`. A changed text ends it. */
export function useSecretHold(text: string) {
  const [held, setHeld] = useState(false)
  useEffect(() => setHeld(false), [text])
  return {
    held,
    pass: (anyway = false) => {
      if (!anyway && holdForSecret(text)) {
        setHeld(true)
        return false
      }
      setHeld(false)
      return true
    },
    release: () => setHeld(false),
  }
}

export function SecretWarning({ onSendAnyway, onEdit }: { onSendAnyway: () => void; onEdit: () => void }) {
  const t = useT()
  return (
    <div role="alert" className="mb-2 flex flex-wrap items-start gap-x-2 gap-y-2 rounded-2xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn" data-testid="secret-warning">
      <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
      {/* at least ~14rem for the text: on a phone the buttons go to their own line */}
      <p className="min-w-0 flex-[1_1_14rem]">{t('composer.secretWarning')}</p>
      <div className="ml-auto flex shrink-0 gap-2">
        <Button size="sm" variant="ghost" onClick={onSendAnyway} data-testid="secret-send-anyway">
          {t('composer.sendAnyway')}
        </Button>
        <Button size="sm" onClick={onEdit} data-testid="secret-edit">
          {t('composer.secretEdit')}
        </Button>
      </div>
    </div>
  )
}
