// Settings › Security › Two-step sign-in (server/src/auth/mfa.ts, docs/decisions/20261202-admin-mfa-opt-in.md): for a
// person the server asks for a code (Me.session.mfa) it says the authenticator is on, how many recovery codes are left,
// and makes ten new ones after the password again or a Google check (POST /api/me/mfa/recovery-codes, admin-reauth);
// the old ones stop working, the new ones are shown once (components/RecoveryCodes.tsx). For an owner or admin who is
// not asked (Me.session.mfaPolicy 'personal', no authenticator yet) it offers "Set up": the password again (or a Google
// check), then the QR code, a code from the app, the recovery codes. Once set up, it stays: removing it is a reset by the owner (Admin › Members) or `mfa-reset`
// on the server. Trusted devices: the devices where "Trust this device for 30 days" was ticked at the code step (GET
// /api/me/mfa/trusted-devices), and "Forget trusted devices", after which every one of them asks for the code again.
import { KeyRound, MonitorSmartphone, ShieldCheck, ShieldOff } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { MfaEnrolment, MfaTrustedDevice } from '@mycel/shared/api'
import { deviceLabel } from '../../lib/userAgent'
import { api, API, errorText } from '../../lib/api'
import { useLocale, useT } from '../../i18n'
import { toast } from '../../store/ui'
import { useMe, useSession } from '../../store/session'
import { passwordRefusal, ReauthDialog, type ReauthProof } from '../../pages/admin/common'
import { Badge, Button, Modal } from '../ui'
import { PhoneListGroup, PhoneListRow } from '../phone/PhoneList'
import { RecoveryCodes, useRecoveryKeep } from '../RecoveryCodes'
import { MfaCodeForm } from '../MfaCodeForm'
import { SettingRow } from './SettingRow'

/** at or below this many codes left the count is a warning */
export const RECOVERY_LOW = 3

export function TwoStepSignIn({ phone, frame }: { phone: boolean; frame?: (children: ReactNode, desc: string) => ReactNode }) {
  const t = useT()
  const locale = useLocale()
  const session = useMe()?.session
  const mfa = session?.mfa
  const load = useSession((s) => s.load)
  const [asking, setAsking] = useState(false)
  const [settingUp, setSettingUp] = useState(false)
  // Set up asks for the password again (or a Google check) first, and starts the enrolment with it: a stolen session
  // cookie alone cannot put someone else's authenticator on the account (server/src/routes/auth.ts startMfaEnrolment)
  const [askingSetup, setAskingSetup] = useState(false)
  const [started, setStarted] = useState<MfaEnrolment | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  // the codes just made stay on screen while the account is read again (it is set up now): the dialogs come first
  const keep = useRecoveryKeep()
  const [devices, setDevices] = useState<MfaTrustedDevice[] | null>(null)
  const [forgetting, setForgetting] = useState(false)
  const enrolled = !!mfa?.enrolled
  useEffect(() => {
    if (!enrolled) return
    let live = true
    api.call(API.myTrustedDevices).then((r) => { if (live) setDevices(r.items) }).catch(() => { if (live) setDevices(null) })
    return () => { live = false }
  }, [enrolled])
  const close = () => {
    if (!keep.leave()) return
    setCodes(null)
    setSettingUp(false)
    // the count under the row (Me.session.mfa.recoveryLeft) is the server's: read again
    void load()
  }
  const codesDialog = codes && (
    <Modal open onClose={close} title={t('mfa.recoveryTitle')}>
      <p className="mb-3 text-sm text-muted">{t(mfa?.enrolled && !settingUp ? 'settings.twoStep.newCodesSub' : 'mfa.recoverySub')}</p>
      <RecoveryCodes codes={codes} keep={keep} onDone={close} />
    </Modal>
  )
  const startSetup = async (proof: ReauthProof): Promise<string | null> => {
    try {
      const e = await api.call(API.startMfaEnrolment, { body: { ...proof } })
      setAskingSetup(false)
      setStarted(e)
      setSettingUp(true)
      return null
    } catch (e) {
      const refused = passwordRefusal(e, locale)
      if (refused) return refused
      setAskingSetup(false)
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
      return null
    }
  }
  const setupDialog = (
    <>
      {askingSetup && (
        <ReauthDialog title={t('mfa.enrolTitle')} body={t('settings.twoStep.setUpBody')} confirm={t('settings.twoStep.setUp')} onClose={() => setAskingSetup(false)} onConfirm={startSetup} />
      )}
      {settingUp && started && !codes && (
        <Modal open onClose={() => { setSettingUp(false); setStarted(null) }} title={t('mfa.enrolTitle')}>
          <p className="mb-4 text-sm text-muted">{t('settings.twoStep.enrolSub')}</p>
          <MfaCodeForm enrol started={started} testId="two-step-setup-form" onDone={(made) => { keep.setKept(null); setCodes(made) }} />
        </Modal>
      )}
    </>
  )
  if (!mfa?.enrolled) {
    // (where everyone of them is asked, an owner or admin without one is at the code step, never here)
    if (session?.mfaPolicy !== 'personal' && !codes) return null
    // not set up: an owner or admin may add it (nobody asks them to by default)
    const off = (
      <>
        {phone ? (
          <PhoneListGroup title={t('settings.twoStep.title')} labelId="security-two-step-title" footer={t('settings.twoStep.descOff')} testId="security-two-step">
            <PhoneListRow icon={<ShieldOff size={16} />} title={t('settings.twoStep.app')} value={t('settings.twoStep.off')} onClick={() => setAskingSetup(true)} testId="two-step-setup" />
          </PhoneListGroup>
        ) : (
          (frame ?? ((c: ReactNode) => c))(
            <div className="divide-y divide-line" data-testid="security-two-step">
              <SettingRow inline testId="two-step-status" title={t('settings.twoStep.app')} desc={t('settings.twoStep.appDescOff')} control={<Button size="sm" onClick={() => setAskingSetup(true)} data-testid="two-step-setup">{t('settings.twoStep.setUp')}</Button>} />
            </div>,
            t('settings.twoStep.descOff'),
          )
        )}
        {setupDialog}
        {codesDialog}
      </>
    )
    return off
  }
  const forget = async () => {
    setForgetting(true)
    try {
      const r = await api.call(API.forgetTrustedDevices)
      setDevices([])
      toast({ level: 'success', text: t('settings.twoStep.forgotten', { count: r.forgotten }) })
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setForgetting(false)
    }
  }
  const trustedText = !devices?.length ? t('settings.twoStep.trustedNone')
    : devices.map((d) => `${deviceLabel(d.client, d.userAgent, t)}${d.current ? ` (${t('settings.twoStep.thisDevice')})` : ''}`).join(', ')
  const forgetButton = <Button size="sm" busy={forgetting} disabled={!devices?.length} onClick={() => void forget()} data-testid="two-step-forget">{t('settings.twoStep.forget')}</Button>
  const left = mfa.recoveryLeft
  const low = left <= RECOVERY_LOW
  const renew = async (proof: ReauthProof): Promise<string | null> => {
    try {
      const r = await api.call(API.renewMfaRecoveryCodes, { body: { ...proof } })
      keep.setKept(null)
      setAsking(false)
      setSettingUp(false)
      setCodes(r.recoveryCodes)
      return null
    } catch (e) {
      const refused = passwordRefusal(e, locale)
      if (refused) return refused
      setAsking(false)
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
      return null
    }
  }
  const leftText = t('settings.twoStep.left', { count: left })
  const status = <Badge tone="ok">{t('settings.twoStep.on')}</Badge>
  const dialogs = (
    <>
      {asking && (
        <ReauthDialog title={t('settings.twoStep.renewTitle')} body={t('settings.twoStep.renewBody')} confirm={t('settings.twoStep.renew')} onClose={() => setAsking(false)} onConfirm={renew} />
      )}
      {codesDialog}
    </>
  )
  if (phone) {
    return (
      <>
        <PhoneListGroup title={t('settings.twoStep.title')} labelId="security-two-step-title" footer={t('settings.twoStep.desc')} testId="security-two-step">
          <PhoneListRow icon={<ShieldCheck size={16} />} title={t('settings.twoStep.app')} value={t('settings.twoStep.on')} testId="two-step-status" />
          <PhoneListRow
            icon={<KeyRound size={16} />}
            title={<span className="block min-w-0"><span className="block truncate">{t('settings.twoStep.renew')}</span><span className={low ? 'block truncate text-xs text-warn' : 'block truncate text-xs text-faint'} data-testid="two-step-left">{leftText}</span></span>}
            onClick={() => setAsking(true)}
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
    // short controls (a state, one button) on the right, as Notifications' rows; a hairline between the two
    <div className="divide-y divide-line" data-testid="security-two-step">
      <SettingRow inline testId="two-step-status" title={t('settings.twoStep.app')} desc={t('settings.twoStep.appDesc')} control={status} />
      <SettingRow
        inline
        title={t('settings.twoStep.codes')}
        desc={<span className={low ? 'text-warn' : undefined} data-testid="two-step-left">{leftText}{low ? ` · ${t('settings.twoStep.lowHint')}` : ''}</span>}
        control={<Button size="sm" onClick={() => setAsking(true)} data-testid="two-step-renew">{t('settings.twoStep.renew')}</Button>}
      />
      <SettingRow
        inline
        title={t('settings.twoStep.trusted')}
        desc={<span data-testid="two-step-trusted">{t('settings.twoStep.trustedDesc')} {trustedText}</span>}
        control={forgetButton}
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
