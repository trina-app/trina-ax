// The one password field of the app: the sign-in, setup, invite, team link and password change pages (pages/Auth.tsx),
// the desktop app's setup (pages/OpenApp.tsx) and every "enter your password again" step (pages/admin/common.tsx
// ReauthInput: the step-up's first method, a passkey, the authenticator app, a phone number, a handover). Before, the
// password-again step was a bare field without the eye button, unlike the sign-in page (owner, 2026-12-15: "비번 치는
// 칸도 너무 이상하잖아").
import clsx from 'clsx'
import { Eye, EyeOff } from 'lucide-react'
import { useState, type Ref } from 'react'
import { useT } from '../i18n'
import { Field, IconButton, inputCls } from './ui'

/**
 * Typing a new password once (invite, team link, setup) or twice (password change): the eye button shows what was
 * typed and Caps Lock is named, which catches a typo better than typing blind twice. `caps` goes on the password
 * inputs' onKeyDown and onKeyUp; the row goes under the last password field.
 */
export function usePasswordReveal() {
  const [show, setShow] = useState(false)
  const [capsOn, setCapsOn] = useState(false)
  const caps = (e: React.KeyboardEvent) => setCapsOn(e.getModifierState?.('CapsLock') ?? false)
  return { show, capsOn, caps, toggle: () => setShow((v) => !v) }
}

/** A password field with its eye button inside, at the field's right edge (before, the button had a row of its own
 * under the field, which pushed a phone's button under the keyboard: QA TC-272). `reveal` is shared by the fields of
 * one form, so one tap shows both of a password change; `eye` is false on the second of them (one button is enough).
 * `onKeyDown` runs after the Caps Lock check. */
export function PasswordField({ label, hint, error, reveal, eyeTestId, eye = true, inputRef, onKeyDown, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> & { label: string; hint?: string; error?: string | null; reveal: ReturnType<typeof usePasswordReveal>; eyeTestId?: string; eye?: boolean; inputRef?: Ref<HTMLInputElement>; 'data-testid': string }) {
  const t = useT()
  const { show, caps, toggle } = reveal
  const name = show ? t('auth.hidePassword') : t('auth.showPassword')
  const button = eye ? (
    <IconButton label={name} aria-pressed={show} onClick={toggle} className="mr-0.5 max-md:mr-0" data-testid={eyeTestId}>
      {show ? <EyeOff size={16} /> : <Eye size={16} />}
    </IconButton>
  ) : undefined
  return (
    <Field label={label} hint={hint} error={error ?? undefined} aside={button}>
      <input {...props} ref={inputRef} className={clsx(inputCls, eye && 'pr-11')} type={show ? 'text' : 'password'} onKeyDown={(e) => { caps(e); onKeyDown?.(e) }} onKeyUp={caps} autoCapitalize="none" spellCheck={false} />
    </Field>
  )
}
