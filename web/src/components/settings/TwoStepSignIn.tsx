// Settings › Security › Two-step verification (server/src/auth/mfa.ts, docs/AGENTS/plan/20261205-0035-admin-step-up-mfa.md):
// for an owner or admin where the admin step-up is on (Me.session.stepUp), the ways they confirm it's them before Admin,
// listed like Google's 2-Step Verification page:
// - Passkeys (where this browser can make one, or one is there): each by its name and last use, Remove; Add makes one in
//   the press (stepup/Passkey.tsx); a blocked one (its counter went back) says so;
// - Google 2-Step Verification, when a Google login is linked: used by itself when Google asks for its own second step;
// - Text message (hosted servers where texts are on, or a number already added): "•••• 1234", Change or Remove, "paused"
//   while the hosting service is off, and one muted line that it is the weaker way (stepup/Sms.tsx);
// - Authenticator app: Add (QR code, a code from the app, the recovery codes: stepup/AuthenticatorSetup.tsx) or Remove;
// - Recovery codes: how many are left, "Make new codes" (the old ones stop working, the new ones are shown once);
// - Trusted devices: the devices that don't ask again (30 days after the check that trusted them), "Forget all".
// Adding, removing and new codes need a stepped-up sign-in: without one, the step-up comes first, in a dialog
// (stepup/StepUp.tsx). There is no default method: the step-up opens on the one used last on the device.
import { Fingerprint, KeyRound, MessageSquare, MonitorSmartphone, ShieldCheck, Smartphone } from 'lucide-react'
import clsx from 'clsx'
import { useEffect, useState, type ReactNode } from 'react'
import type { MfaTrustedDevice, Passkey } from '@mycel/shared/api'
import { deviceLabel } from '../../lib/userAgent'
import { api, API, errorText } from '../../lib/api'
import type { Locale } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'
import { formatRelative } from '../../lib/format'
import { toast } from '../../store/ui'
import { useMe, useSession } from '../../store/session'
import { Badge, Button, Modal } from '../ui'
import { destructive } from '../../lib/destructive'
import { PhoneListGroup, PhoneListRow } from '../phone/PhoneList'
import { markCodesOnScreen, RecoveryCodes, unmarkCodesOnScreen, useRecoveryKeep, useShownRecoveryCodes } from '../RecoveryCodes'
import { AuthenticatorSetup } from '../stepup/AuthenticatorSetup'
import { StepUp } from '../stepup/StepUp'
import { masked, SmsSetup } from '../stepup/Sms'
import { PasskeyNoteLine, usePasskeyAdd, usePasskeySupport } from '../stepup/Passkey'
import { SettingRow, settingDesc } from './SettingRow'

/** at or below this many codes left the count is a warning */
export const RECOVERY_LOW = 3

type Action = 'add' | 'remove' | 'renew' | 'add-sms' | 'remove-sms' | 'add-passkey' | `remove-passkey:${string}`

/** A trusted device as a person can tell it: "Chrome on macOS · used 2 hours ago (this device)". */
export function trustedDeviceName(d: MfaTrustedDevice, t: ReturnType<typeof useT>, locale: Locale, now = Date.now()): string {
  const when = t('settings.twoStep.usedWhen', { when: formatRelative(d.lastUsedAt ?? d.createdAt, locale, now) })
  return `${deviceLabel(d.client, d.userAgent, t)} · ${when}${d.current ? ` (${t('settings.twoStep.thisDevice')})` : ''}`
}

/** Remove has no border, in the box of the bordered buttons over it: the words line up */
const REMOVE_BOX = 'border border-transparent'

export function TwoStepSignIn({ phone, frame }: { phone: boolean; frame?: (children: ReactNode, desc: string) => ReactNode }) {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  const s = me?.session.stepUp
  const userId = me?.user.id
  const refreshMe = useSession((x) => x.refreshMe)
  // an action waiting for the step-up (shown in a dialog first)
  const [stepUpFor, setStepUpFor] = useState<Action | null>(null)
  const [adding, setAdding] = useState(false)
  const [addingSms, setAddingSms] = useState(false)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [renewing, setRenewing] = useState(false)
  // the codes just made stay on screen while the account is read again: the dialogs come first
  const keep = useRecoveryKeep()
  const [devices, setDevices] = useState<MfaTrustedDevice[] | null>(null)
  const [forgetting, setForgetting] = useState(false)
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null)
  const passkeyHere = usePasskeySupport()
  const on = !!s
  const hasPasskey = !!s?.methods.passkey
  useEffect(() => {
    if (!on) return
    let live = true
    api.call(API.myTrustedDevices).then((r) => { if (live) setDevices(r.items) }).catch(() => { if (live) setDevices(null) })
    return () => { live = false }
  }, [on])
  // the passkeys, read again whenever the account says one was added or the last one went
  const [passkeysRead, setPasskeysRead] = useState(0)
  useEffect(() => {
    if (!on || !hasPasskey) { setPasskeys(null); return }
    let live = true
    api.call(API.myPasskeys).then((r) => { if (live) setPasskeys(r.items) }).catch(() => { if (live) setPasskeys(null) })
    return () => { live = false }
  }, [on, hasPasskey, passkeysRead])
  const addPasskey = usePasskeyAdd({
    onStepUpNeeded: () => setStepUpFor('add-passkey'),
    onCodes: (made) => {
      if (made.length) { keep.setKept(null); if (userId) markCodesOnScreen(userId); setCodes(made) }
      toast({ level: 'success', text: t('settings.twoStep.passkeyAdded') })
      setPasskeysRead((n) => n + 1)
      void refreshMe()
    },
  })
  if (!s) return null

  const fail = (e: unknown) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
  const renew = async () => {
    setRenewing(true)
    try {
      const r = await api.call(API.renewMfaRecoveryCodes)
      keep.setKept(null)
      if (userId) markCodesOnScreen(userId)
      setCodes(r.recoveryCodes)
    } catch (e) { fail(e) } finally { setRenewing(false) }
  }
  const remove = () => destructive({
    confirm: { title: t('settings.twoStep.removeTitle'), body: t('settings.twoStep.removeBody'), confirm: t('settings.twoStep.remove') },
    run: async () => {
      try {
        await api.call(API.removeMfaAuthenticator)
        return true
      } catch (e) {
        fail(e)
        return false
      } finally {
        void refreshMe()
      }
    },
    done: () => ({ text: t('settings.twoStep.removed'), level: 'success' }),
  })
  const removeSms = (last4: string) => destructive({
    confirm: { title: t('settings.twoStep.smsRemoveTitle'), body: t('settings.twoStep.smsRemoveBody', { number: masked(last4) }), confirm: t('settings.twoStep.remove') },
    run: async () => {
      try {
        await api.call(API.removeSms)
        return true
      } catch (e) {
        fail(e)
        return false
      } finally {
        void refreshMe()
      }
    },
    done: () => ({ text: t('settings.twoStep.smsRemoved'), level: 'success' }),
  })
  const removePasskey = (p: Passkey) => destructive({
    confirm: { title: t('settings.twoStep.passkeyRemoveTitle'), body: t('settings.twoStep.passkeyRemoveBody', { name: p.name }), confirm: t('settings.twoStep.remove') },
    run: async () => {
      try {
        await api.call(API.removePasskey, { params: { id: p.id } })
        return true
      } catch (e) {
        fail(e)
        return false
      } finally {
        setPasskeysRead((n) => n + 1)
        void refreshMe()
      }
    },
    done: () => ({ text: t('settings.twoStep.passkeyRemoved'), level: 'success' }),
  })
  const act = (a: Action) => {
    // the step-up's own setup may have added the app meanwhile (a person with no method yet)
    const now = useSession.getState().status
    const st = now.kind === 'signed-in' ? now.me.session.stepUp : undefined
    if (a === 'add' && !st?.methods.totp) setAdding(true)
    if (a === 'remove' && st?.methods.totp) void remove()
    if (a === 'renew') void renew()
    if (a === 'add-sms') setAddingSms(true)
    if (a === 'remove-sms' && st?.sms) void removeSms(st.sms.last4)
    if (a === 'add-passkey') void addPasskey.run()
    if (a.startsWith('remove-passkey:')) { const p = passkeys?.find((x) => `remove-passkey:${x.id}` === a); if (p) void removePasskey(p) }
  }
  const run = (a: Action) => {
    // the last try's line goes with the next press
    addPasskey.clear()
    if (!s.verified) setStepUpFor(a)
    else act(a)
  }

  const closeCodes = () => {
    if (!keep.leave()) return
    unmarkCodesOnScreen()
    setCodes(null)
    // the count under the row (Me.session.stepUp.recoveryLeft) is the server's: read again
    void refreshMe()
  }
  const dialogs = (
    <>
      {stepUpFor && (
        <Modal open onClose={() => { if (!useShownRecoveryCodes.getState().codes) setStepUpFor(null) }} title={t('stepUp.title')}>
          <StepUp embedded onDone={() => { const a = stepUpFor; setStepUpFor(null); act(a) }} />
        </Modal>
      )}
      {adding && (
        <Modal open onClose={() => setAdding(false)} title={t('mfa.enrolTitle')}>
          <AuthenticatorSetup testId="two-step-setup" onStepUpNeeded={() => { setAdding(false); setStepUpFor('add') }}
            onCodes={(made) => {
              setAdding(false)
              if (made.length) { keep.setKept(null); if (userId) markCodesOnScreen(userId); setCodes(made) }
              toast({ level: 'success', text: t('settings.twoStep.added') })
              void refreshMe()
            }} />
        </Modal>
      )}
      {addingSms && (
        <Modal open onClose={() => setAddingSms(false)} title={t(s.sms ? 'sms.changeTitle' : 'sms.enrolTitle')}>
          <SmsSetup testId="two-step-sms-setup" onStepUpNeeded={() => { setAddingSms(false); setStepUpFor('add-sms') }}
            onCodes={(made) => {
              setAddingSms(false)
              if (made.length) { keep.setKept(null); setCodes(made) }
              toast({ level: 'success', text: t(s.sms ? 'settings.twoStep.smsChanged' : 'settings.twoStep.smsAdded') })
              void refreshMe()
            }} />
        </Modal>
      )}
      {addPasskey.dialog}
      {codes && (
        <Modal open onClose={closeCodes} title={t('mfa.recoveryTitle')}>
          <p className="mb-3 text-sm text-muted">{t('settings.twoStep.newCodesSub')}</p>
          <RecoveryCodes codes={codes} keep={keep} onDone={closeCodes} />
        </Modal>
      )}
    </>
  )

  const forget = async () => {
    addPasskey.clear()
    setForgetting(true)
    try {
      const r = await api.call(API.forgetTrustedDevices)
      setDevices([])
      toast({ level: 'success', text: t('settings.twoStep.forgotten', { count: r.forgotten }) })
      // this sign-in's step-up ends with them
      void refreshMe()
    } catch (e) {
      fail(e)
    } finally {
      setForgetting(false)
    }
  }
  // each device by its browser and system and when it was last used ("Chrome on macOS · used 2 hours ago"), this one
  // marked: two of the same kind are told apart (QA 2026-12-05: "Web browser, Web browser")
  const trustedNames = (devices ?? []).map((d) => trustedDeviceName(d, t, locale))
  const trustedList = !trustedNames.length ? <span data-testid="two-step-trusted">{t('settings.twoStep.trustedNone')}</span> : (
    <ul className="space-y-0.5" data-testid="two-step-trusted">{trustedNames.map((n, i) => <li key={devices![i]!.id} className="[overflow-wrap:anywhere]" data-testid="two-step-trusted-device">{n}</li>)}</ul>
  )
  const left = s.recoveryLeft
  const low = left <= RECOVERY_LOW
  const anyMethod = !!s.methods.passkey || s.methods.totp || s.methods.google || !!s.sms
  // the passkeys' row: where this browser can make one, or one is there
  const passkeyRow = passkeyHere === true || hasPasskey
  /** "used 2 hours ago · synced · made at another address", or that it is blocked */
  const passkeyMeta = (p: Passkey) => p.suspect ? t('settings.twoStep.passkeyBlocked') : [t('settings.twoStep.usedWhen', { when: formatRelative(p.lastUsedAt ?? p.createdAt, locale) }),
    ...(p.synced ? [t('settings.twoStep.passkeySynced')] : []), ...(!p.here ? [t('settings.twoStep.passkeyElsewhere')] : [])].join(' · ')
  const passkeyAdd = passkeyHere === true
    ? <Button size="sm" busy={addPasskey.busy} onClick={() => run('add-passkey')} data-testid="two-step-passkey-add">{t('settings.twoStep.add')}</Button>
    : undefined
  // the text-message row: where a number may be added now, or one is there (paused or not)
  const smsRow = !!s.sms || !!s.smsAvailable
  const smsDesc = !s.sms ? t('settings.twoStep.smsDesc') : s.sms.broken ? `${masked(s.sms.last4)} · ${t('settings.twoStep.smsBroken')}`
    : `${masked(s.sms.last4)}${s.sms.paused ? ` · ${t('settings.twoStep.smsPaused')}` : ''}`
  const smsWarn = !!s.sms && (s.sms.paused || !!s.sms.broken)
  // here nothing needs confirming: a device that has one already is just said so
  const passkeyNote = addPasskey.note?.problem === 'exists' ? { ...addPasskey.note, text: t('settings.twoStep.passkeyExists') } : addPasskey.note
  const leftText = t('settings.twoStep.left', { count: left })
  const appDesc = s.broken ? t('settings.twoStep.broken') : t('settings.twoStep.appDesc')
  const onBadge = <Badge tone="ok">{t('settings.twoStep.on')}</Badge>

  if (phone) {
    return (
      <>
        {/* the rows with a description under the name show every line of it (wrap="all"): two lines cut the passkeys'
            and the trusted devices' at 390 px */}
        <PhoneListGroup title={t('settings.twoStep.title')} labelId="security-two-step-title" footer={t('settings.twoStep.desc')} testId="security-two-step">
          {passkeyRow && (
            <PhoneListRow icon={<Fingerprint size={16} />} wrap="all"
              title={<span className="block min-w-0"><span className="block">{t('settings.twoStep.passkeys')}</span><span className="block text-xs text-faint">{t('settings.twoStep.passkeysDesc')}</span>{passkeyNote && <span role={passkeyNote.calm ? undefined : 'alert'} className={passkeyNote.calm ? 'block text-xs text-ink' : 'block text-xs text-danger'} data-testid="two-step-passkey-error">{passkeyNote.text}</span>}</span>}
              value={passkeyHere ? t('settings.twoStep.add') : undefined}
              onClick={passkeyHere && !addPasskey.busy ? () => run('add-passkey') : undefined} testId="two-step-passkeys" />
          )}
          {(passkeys ?? []).map((p) => (
            <PhoneListRow key={p.id} icon={<Fingerprint size={16} />} wrap="all"
              title={<span className="block min-w-0"><span className="block [overflow-wrap:anywhere]">{p.name}</span><span className={p.suspect ? 'block text-xs text-warn' : 'block text-xs text-faint'}>{passkeyMeta(p)}</span></span>}
              value={t('settings.twoStep.remove')} onClick={() => run(`remove-passkey:${p.id}`)} testId="two-step-passkey" />
          ))}
          {s.googleLinked && (
            <PhoneListRow icon={<ShieldCheck size={16} />} wrap="all"
              title={<span className="block min-w-0"><span className="block">{t('settings.twoStep.google')}</span><span className="block text-xs text-faint">{t('settings.twoStep.googleDesc')}</span></span>}
              value={s.methods.google ? t('settings.twoStep.on') : undefined} testId="two-step-google" />
          )}
          {/* noun titles, the state and the action on the right (QA 2026-12-05: "Make new codes" and "Forget all" read as
              the rows' names) */}
          {smsRow && (
            <PhoneListRow icon={<MessageSquare size={16} />} wrap="all"
              title={<span className="block min-w-0"><span className="block">{t('settings.twoStep.sms')}</span><span className={smsWarn ? 'block text-xs text-warn' : 'block text-xs text-faint'} data-testid="two-step-sms-desc">{smsDesc}</span><span className="block text-xs text-faint" data-testid="two-step-sms-warning">{t('settings.twoStep.smsWarning')}</span></span>}
              value={s.sms ? `${t('settings.twoStep.on')} · ${t('settings.twoStep.remove')}` : t('settings.twoStep.add')}
              onClick={() => run(s.sms ? 'remove-sms' : 'add-sms')} testId="two-step-sms" />
          )}
          {smsRow && s.sms && s.smsAvailable && (
            <PhoneListRow icon={<MessageSquare size={16} />} title={t('settings.twoStep.smsChange')} onClick={() => run('add-sms')} testId="two-step-sms-change" />
          )}
          <PhoneListRow icon={<Smartphone size={16} />} wrap="all"
            title={<span className="block min-w-0"><span className="block truncate">{t('settings.twoStep.app')}</span>{s.broken && <span className="block text-xs text-warn">{appDesc}</span>}</span>}
            value={s.methods.totp ? (s.broken ? t('settings.twoStep.remove') : `${t('settings.twoStep.on')} · ${t('settings.twoStep.remove')}`) : t('settings.twoStep.add')}
            onClick={() => run(s.methods.totp ? 'remove' : 'add')} testId="two-step-app" />
          <PhoneListRow
            icon={<KeyRound size={16} />} wrap="all"
            title={<span className="block min-w-0"><span className="block">{t('settings.twoStep.codes')}</span><span className={low && anyMethod ? 'block truncate text-xs text-warn' : 'block truncate text-xs text-faint'} data-testid="two-step-left">{leftText}</span></span>}
            value={anyMethod ? t('settings.twoStep.renew') : undefined}
            onClick={anyMethod && !renewing ? () => run('renew') : undefined}
            disabled={!anyMethod}
            testId="two-step-renew"
          />
          <PhoneListRow
            icon={<MonitorSmartphone size={16} />} wrap="all"
            title={<span className="block min-w-0"><span className="block truncate">{t('settings.twoStep.trusted')}</span><span className="block text-xs text-faint">{trustedList}</span></span>}
            value={devices?.length ? t('settings.twoStep.forget') : undefined}
            onClick={devices?.length && !forgetting ? () => void forget() : undefined}
            testId="two-step-forget"
          />
        </PhoneListGroup>
        {/* the calm note in the passkeys' row is inside a button, where a live region is not read: said from here */}
        <span role="status" className="sr-only">{passkeyNote?.calm ? passkeyNote.text : ''}</span>
        {dialogs}
      </>
    )
  }
  const rows = (
    // short controls (a state, one button) on the right, as Notifications' rows; a hairline between them
    <div className="divide-y divide-line" data-testid="security-two-step">
      {passkeyRow && (
        // the passkeys under the whole row (`belowFull`), each with its Remove in the column of the rows' buttons
        <SettingRow inline belowFull testId="two-step-passkeys" title={t('settings.twoStep.passkeys')} desc={t('settings.twoStep.passkeysDesc')}
          below={<>
            <PasskeyNoteLine note={passkeyNote} className="text-meta" testId="two-step-passkey-error" />
            {!!passkeys?.length && (
              <ul className={clsx('mt-2 space-y-2', settingDesc)} data-testid="two-step-passkey-list">
                {passkeys.map((p) => (
                  <li key={p.id} className="flex items-center gap-4" data-testid="two-step-passkey">
                    <span className={p.suspect ? 'min-w-0 flex-1 text-warn [overflow-wrap:anywhere]' : 'min-w-0 flex-1 [overflow-wrap:anywhere]'}>{`${p.name} · ${passkeyMeta(p)}`}</span>
                    <Button size="sm" variant="ghost-danger" className={REMOVE_BOX} onClick={() => run(`remove-passkey:${p.id}`)} data-testid="two-step-passkey-remove">{t('settings.twoStep.remove')}</Button>
                  </li>
                ))}
              </ul>
            )}
          </>}
          control={passkeyAdd} />
      )}
      {s.googleLinked && (
        <SettingRow inline testId="two-step-google" title={t('settings.twoStep.google')} desc={t('settings.twoStep.googleDesc')} control={s.methods.google ? onBadge : undefined} />
      )}
      {smsRow && (
        <SettingRow inline testId="two-step-sms" title={t('settings.twoStep.sms')}
          desc={<><span className={smsWarn ? 'block text-warn' : 'block'} data-testid="two-step-sms-desc">{smsDesc}</span><span className="block text-xs text-faint" data-testid="two-step-sms-warning">{t('settings.twoStep.smsWarning')}</span></>}
          control={s.sms ? (
            <span className="flex items-center gap-2">
              {!s.sms.paused && !s.sms.broken && onBadge}
              {s.smsAvailable && <Button size="sm" onClick={() => run('add-sms')} data-testid="two-step-sms-change">{t('settings.twoStep.change')}</Button>}
              <Button size="sm" variant="ghost-danger" className={REMOVE_BOX} onClick={() => run('remove-sms')} data-testid="two-step-sms-remove">{t('settings.twoStep.remove')}</Button>
            </span>
          ) : <Button size="sm" onClick={() => run('add-sms')} data-testid="two-step-sms-add">{t('settings.twoStep.add')}</Button>} />
      )}
      <SettingRow inline testId="two-step-app" title={t('settings.twoStep.app')} desc={<span className={s.broken ? 'text-warn' : undefined}>{appDesc}</span>}
        control={s.methods.totp ? (
          <span className="flex items-center gap-2">{!s.broken && onBadge}<Button size="sm" variant="ghost-danger" className={REMOVE_BOX} onClick={() => run('remove')} data-testid="two-step-remove">{t('settings.twoStep.remove')}</Button></span>
        ) : <Button size="sm" onClick={() => run('add')} data-testid="two-step-add">{t('settings.twoStep.add')}</Button>} />
      <SettingRow
        inline
        title={t('settings.twoStep.codes')}
        desc={<span className={low && anyMethod ? 'text-warn' : undefined} data-testid="two-step-left">{leftText}{low && anyMethod ? ` · ${t('settings.twoStep.lowHint')}` : ''}</span>}
        control={<Button size="sm" busy={renewing} disabled={!anyMethod} onClick={() => run('renew')} data-testid="two-step-renew">{t('settings.twoStep.renew')}</Button>}
      />
      <SettingRow
        inline
        title={t('settings.twoStep.trusted')}
        desc={<span className="block">{trustedNames.length > 0 && <span className="block">{t('settings.twoStep.trustedDesc')}</span>}{trustedList}</span>}
        control={devices?.length ? <Button size="sm" busy={forgetting} onClick={() => void forget()} data-testid="two-step-forget">{t('settings.twoStep.forget')}</Button> : undefined}
      />
    </div>
  )
  return (
    <>
      {frame ? frame(rows, t('settings.twoStep.desc')) : rows}
      {dialogs}
    </>
  )
}
