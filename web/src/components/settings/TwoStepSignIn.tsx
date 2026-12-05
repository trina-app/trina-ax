// Settings › Security › Two-step verification (server/src/auth/mfa.ts, docs/AGENTS/plan/20261205-0035-admin-step-up-mfa.md):
// for an owner or admin where the admin step-up is on (Me.session.stepUp), the ways they confirm it's them before Admin,
// listed like Google's 2-Step Verification page:
// - Google 2-Step Verification, when a Google login is linked: used by itself when Google asks for its own second step;
// - Text message (hosted servers where texts are on, or a number already added): "•••• 1234", Change or Remove, "paused"
//   while the hosting service is off, and one muted line that it is the weaker way (stepup/Sms.tsx);
// - Authenticator app: Add (QR code, a code from the app, the recovery codes: stepup/AuthenticatorSetup.tsx) or Remove;
// - Recovery codes: how many are left, "Make new codes" (the old ones stop working, the new ones are shown once);
// - Trusted devices: the devices that don't ask again while used (30 days after the last use), "Forget all".
// Adding, removing and new codes need a stepped-up sign-in: without one, the step-up comes first, in a dialog
// (stepup/StepUp.tsx). There is no default method: the step-up opens on the one used last on the device.
import { KeyRound, MessageSquare, MonitorSmartphone, ShieldCheck, Smartphone } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { MfaTrustedDevice } from '@mycel/shared/api'
import { deviceLabel } from '../../lib/userAgent'
import { api, API, errorText } from '../../lib/api'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { useMe, useSession } from '../../store/session'
import { Badge, Button, Modal } from '../ui'
import { destructive } from '../../lib/destructive'
import { PhoneListGroup, PhoneListRow } from '../phone/PhoneList'
import { RecoveryCodes, useRecoveryKeep, useShownRecoveryCodes } from '../RecoveryCodes'
import { AuthenticatorSetup } from '../stepup/AuthenticatorSetup'
import { StepUp } from '../stepup/StepUp'
import { masked, SmsSetup } from '../stepup/Sms'
import { SettingRow } from './SettingRow'

/** at or below this many codes left the count is a warning */
export const RECOVERY_LOW = 3

type Action = 'add' | 'remove' | 'renew' | 'add-sms' | 'remove-sms'

export function TwoStepSignIn({ phone, frame }: { phone: boolean; frame?: (children: ReactNode, desc: string) => ReactNode }) {
  const t = useT()
  const locale = useLocale()
  const s = useMe()?.session.stepUp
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
  const on = !!s
  useEffect(() => {
    if (!on) return
    let live = true
    api.call(API.myTrustedDevices).then((r) => { if (live) setDevices(r.items) }).catch(() => { if (live) setDevices(null) })
    return () => { live = false }
  }, [on])
  if (!s) return null

  const fail = (e: unknown) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
  const renew = async () => {
    setRenewing(true)
    try {
      const r = await api.call(API.renewMfaRecoveryCodes)
      keep.setKept(null)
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
  const act = (a: Action) => {
    // the step-up's own setup may have added the app meanwhile (a person with no method yet)
    const now = useSession.getState().status
    const st = now.kind === 'signed-in' ? now.me.session.stepUp : undefined
    if (a === 'add' && !st?.methods.totp) setAdding(true)
    if (a === 'remove' && st?.methods.totp) void remove()
    if (a === 'renew') void renew()
    if (a === 'add-sms') setAddingSms(true)
    if (a === 'remove-sms' && st?.sms) void removeSms(st.sms.last4)
  }
  const run = (a: Action) => {
    if (!s.verified) setStepUpFor(a)
    else act(a)
  }

  const closeCodes = () => {
    if (!keep.leave()) return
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
              if (made.length) { keep.setKept(null); setCodes(made) }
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
      {codes && (
        <Modal open onClose={closeCodes} title={t('mfa.recoveryTitle')}>
          <p className="mb-3 text-sm text-muted">{t('settings.twoStep.newCodesSub')}</p>
          <RecoveryCodes codes={codes} keep={keep} onDone={closeCodes} />
        </Modal>
      )}
    </>
  )

  const forget = async () => {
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
  const trustedText = !devices?.length ? t('settings.twoStep.trustedNone')
    : devices.map((d) => `${deviceLabel(d.client, d.userAgent, t)}${d.current ? ` (${t('settings.twoStep.thisDevice')})` : ''}`).join(', ')
  const left = s.recoveryLeft
  const low = left <= RECOVERY_LOW
  const anyMethod = s.methods.totp || s.methods.google || !!s.sms
  // the text-message row: where a number may be added now, or one is there (paused or not)
  const smsRow = !!s.sms || !!s.smsAvailable
  const smsDesc = !s.sms ? t('settings.twoStep.smsDesc') : s.sms.broken ? `${masked(s.sms.last4)} · ${t('settings.twoStep.smsBroken')}`
    : `${masked(s.sms.last4)}${s.sms.paused ? ` · ${t('settings.twoStep.smsPaused')}` : ''}`
  const smsWarn = !!s.sms && (s.sms.paused || !!s.sms.broken)
  const leftText = t('settings.twoStep.left', { count: left })
  const appDesc = s.broken ? t('settings.twoStep.broken') : t('settings.twoStep.appDesc')
  const onBadge = <Badge tone="ok">{t('settings.twoStep.on')}</Badge>

  if (phone) {
    return (
      <>
        <PhoneListGroup title={t('settings.twoStep.title')} labelId="security-two-step-title" footer={t('settings.twoStep.desc')} testId="security-two-step">
          {s.googleLinked && (
            <PhoneListRow icon={<ShieldCheck size={16} />} wrap
              title={<span className="block min-w-0"><span className="block">{t('settings.twoStep.google')}</span><span className="block text-xs text-faint">{t('settings.twoStep.googleDesc')}</span></span>}
              value={s.methods.google ? t('settings.twoStep.on') : undefined} testId="two-step-google" />
          )}
          {smsRow && (
            <PhoneListRow icon={<MessageSquare size={16} />} wrap
              title={<span className="block min-w-0"><span className="block">{t('settings.twoStep.sms')}</span><span className={smsWarn ? 'block text-xs text-warn' : 'block text-xs text-faint'} data-testid="two-step-sms-desc">{smsDesc}</span><span className="block text-xs text-faint" data-testid="two-step-sms-warning">{t('settings.twoStep.smsWarning')}</span></span>}
              value={t(s.sms ? 'settings.twoStep.remove' : 'settings.twoStep.add')}
              onClick={() => run(s.sms ? 'remove-sms' : 'add-sms')} testId="two-step-sms" />
          )}
          {smsRow && s.sms && s.smsAvailable && (
            <PhoneListRow icon={<MessageSquare size={16} />} title={t('settings.twoStep.smsChange')} onClick={() => run('add-sms')} testId="two-step-sms-change" />
          )}
          <PhoneListRow icon={<Smartphone size={16} />}
            title={<span className="block min-w-0"><span className="block truncate">{t('settings.twoStep.app')}</span>{s.broken && <span className="block text-xs text-warn">{appDesc}</span>}</span>}
            value={t(s.methods.totp ? 'settings.twoStep.remove' : 'settings.twoStep.add')}
            onClick={() => run(s.methods.totp ? 'remove' : 'add')} testId="two-step-app" />
          <PhoneListRow
            icon={<KeyRound size={16} />}
            title={<span className="block min-w-0"><span className="block truncate">{t('settings.twoStep.renew')}</span><span className={low ? 'block truncate text-xs text-warn' : 'block truncate text-xs text-faint'} data-testid="two-step-left">{leftText}</span></span>}
            onClick={anyMethod && !renewing ? () => run('renew') : undefined}
            disabled={!anyMethod}
            testId="two-step-renew"
          />
          <PhoneListRow
            icon={<MonitorSmartphone size={16} />}
            title={<span className="block min-w-0"><span className="block truncate">{t('settings.twoStep.forget')}</span><span className="block truncate text-xs text-faint" data-testid="two-step-trusted">{trustedText}</span></span>}
            onClick={devices?.length && !forgetting ? () => void forget() : undefined}
            testId="two-step-forget"
          />
        </PhoneListGroup>
        {dialogs}
      </>
    )
  }
  const rows = (
    // short controls (a state, one button) on the right, as Notifications' rows; a hairline between them
    <div className="divide-y divide-line" data-testid="security-two-step">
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
              <Button size="sm" onClick={() => run('remove-sms')} data-testid="two-step-sms-remove">{t('settings.twoStep.remove')}</Button>
            </span>
          ) : <Button size="sm" onClick={() => run('add-sms')} data-testid="two-step-sms-add">{t('settings.twoStep.add')}</Button>} />
      )}
      <SettingRow inline testId="two-step-app" title={t('settings.twoStep.app')} desc={<span className={s.broken ? 'text-warn' : undefined}>{appDesc}</span>}
        control={s.methods.totp ? (
          <span className="flex items-center gap-2">{!s.broken && onBadge}<Button size="sm" onClick={() => run('remove')} data-testid="two-step-remove">{t('settings.twoStep.remove')}</Button></span>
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
        desc={<span data-testid="two-step-trusted">{t('settings.twoStep.trustedDesc')} {trustedText}</span>}
        control={<Button size="sm" busy={forgetting} disabled={!devices?.length} onClick={() => void forget()} data-testid="two-step-forget">{t('settings.twoStep.forget')}</Button>}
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
