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
import { findLikelySecrets, koreanKeyLabelBefore, secretLabel } from '@mycel/shared'
import { useT } from '../../i18n'
import { Button } from '../ui'

/** the last words of a label that names a key or a token ("API_KEY", "accessToken", "x-api-key", "client_secret"); a
 * password label ("dbPassword", "pwd") is none of them */
const KEY_LAST = new Set(['token', 'secret', 'key', 'apikey', 'accesskey', 'privatekey', 'secretkey', 'authkey'])
const labelWords = (label: string) => label.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_.-]+/).filter(Boolean)
/** the label right before a labelled value, in Latin letters ("API_KEY=" -> "API_KEY") */
const LABEL_BEFORE = /([A-Za-z][A-Za-z0-9_.-]*(?:\s+key)?)["'`]?\s*[:=]\s*["'`]?$/

/** A label naming a key or a token, not a password. */
function keyLabel(label: string): boolean {
  if (!secretLabel(label)) return false
  const w = labelWords(label)
  return KEY_LAST.has(w[w.length - 1] ?? '') || KEY_LAST.has(w.slice(-2).join(''))
}

/**
 * Whether the text holds a service's key or token, almost surely: what shared/src/secrets.ts findLikelySecrets finds (a
 * known key or token prefix, a private key, a JWT, "Bearer <token>", a value after a label naming a key or token, also a
 * key or token inside an address), never a password (a value labelled as one, a password in an address or a Basic
 * header) and never a code.
 */
export function hasLikelyKey(text: string): boolean {
  return findLikelySecrets(text).some((s) => {
    // an address's password: held only when it is itself a key or a token ("https://user:ghp_…@github.com")
    if (s.kind === 'url-credentials') {
      const part = text.slice(s.start, s.end)
      return part !== text && hasLikelyKey(part.replace(/^[^:]*:/, '').replace(/@.*$/, ''))
    }
    if (s.kind === 'basic-auth') return false
    if (s.kind !== 'labelled') return true
    const before = text.slice(0, s.start)
    const label = LABEL_BEFORE.exec(before)?.[1]
    return (!!label && keyLabel(label)) || koreanKeyLabelBefore(before)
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
