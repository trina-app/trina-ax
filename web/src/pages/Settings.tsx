// The sections of the personal Settings dialog (components/settings/SettingsDialog.tsx): profile, language, theme and text size, password, signed-in devices, the sites the AI can open (the
// desktop app's in-app browser, and "Allow all websites" for the AI's web reads when the team allows it: BrowserSettings.tsx), what the AI remembers, what I allowed the AI in advance (AiAllowances.tsx), apps (the
// team address, every phone and desktop app with one way to get it, components/settings/AppList.tsx, and in a web browser
// only the guide to install the page as an app, components/settings/InstallGuide.tsx),
// about (version, license, source code), the member's own AI connections when the team allows them (the team's
// connections are made by the owner in Admin > AI connections), and Connectors (pages/Connectors.tsx: the person's own
// connections, with a connector's page under the section at /settings/connectors/<id>). Profile ends with "계정 삭제
// 요청", its own page under the profile (/settings/account/delete, components/settings/AccountDeletion.tsx).
// Phones (below 768 px; docs/AGENTS/plan/20261111-1748-phone-settings-rows.md): rows and switches like the iPhone's
// Settings, not a web page's buttons. Language and theme are checkmark lists; Security & devices is two rows that open
// pages under it (the password form, every signed-in device); Memory has its "+" in the bar, a row opens its edit sheet
// (forgetting one asks first) and "Forget all" is a red row; 트리나에게 허용한 것 also holds Browser and Dev environment
// sites (`fold`). On a phone itself (the phone app, or a phone's browser) Apps sends the Apps page to a computer instead
// of offering Mac and Windows files. Profile on a phone (QA TC-382): the photo centred, a tap on it changes it (the same
// choices: a new one, or take it away), the name, job title and email as rows of one group, the username and role as
// list rows, and Save in the bar (SettingsBar.tsx) once something changed: the same one Save of the same form.
import { HomeCardsShowAgain, MySetupShowAgain } from '../components/onboarding/CardHide'
import clsx from 'clsx'
import { rowName } from '../components/list/List'
import { Brain, KeyRound, Laptop, Loader2, LogOut, MessageSquareWarning, Monitor, Pencil, Plus, Send, ShieldAlert, Smartphone, Tablet, Trash2, X } from 'lucide-react'
import { lazy, useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { type Effort, type EngineId, type Memory, type Session, type TextSize, type Theme } from '@mycel/shared/api'
import { APP_DOWNLOADS, PROFILE_TITLE_MAX } from '@mycel/shared'
import { api, API, errorText, isApiError } from '../lib/api'
import ProblemReportSheet from '../components/ProblemReportSheet'
import { formatDateTime } from '../lib/format'
import { optimistic, optimisticPending } from '../lib/optimistic'
import { deviceKind, deviceLabel, groupDevices, type DeviceGroup } from '../lib/userAgent'
import { offeredDownloads, parseDownloads, type DownloadItem } from '../lib/downloads'
import { phoneApps, type AppClient } from '../lib/apps'
import { browser, canInstallIn, installGuideShown, isStandalone, platform } from '../lib/pwa'
import { LOCALES, useLocale, useT } from '../i18n'
import { memoryChanged } from '../store/live'
import { canChooseEngine, useMe, useMeStrict, useSession } from '../store/session'
import { useFreeRoam } from '../store/demo'
import { isGuestMe, meGuest } from '../lib/guests'
import { peekCached, rememberCached } from '../store/listCache'
import { useEngines } from '../store/engines'
import { EFFORTS, EFFORT_KEY, ENGINE_LABEL, engineModelLabel } from '../components/chat/EngineMenu'
import { PhoneChoiceRow } from '../components/phone/PhoneChoice'
import { LanguageSelect } from '../components/LanguageSelect'
import { toast } from '../store/ui'
import { ChangePasswordForm } from './Auth'
import { MyCredentials } from './admin/Credentials'
import { passwordRefusal, ReauthDialog, type ReauthProof } from './admin/common'
import { BrowserSettings } from './BrowserSettings'
import { browserTabShown, chromeLinkHere } from './settingsTabs'
import { browserSettingsBridge, clientKind, desktop, storeApp } from '../lib/desktop'
import { mobileApp } from '../lib/mobile'
import { pickTextSize, TEXT_SIZE_PERCENT, TEXT_SIZES, useTextSize } from '../lib/textSize'
import { teamAddressShown } from '../lib/team-address'
import { canShareText, shareText } from '../lib/share'
import { Badge, Button, CopyButton, EmptyState, Field, IconButton, Modal, Skeleton, confirmDialog, inputCls, noKeyRepeat, useCopy, useMediaQuery } from '../components/ui'
import { LoadError } from '../components/LoadError'
import { SourceCodeLinks, useServerSource } from '../components/SourceCodeLink'
import { Avatar } from '../components/Avatar'
import { PHOTO_ACCEPT, squarePhoto, type Photo } from '../lib/avatar'
import { Notifications } from '../components/settings/Notifications'
import { DevEnvSites } from '../components/settings/DevEnvSites'
import { AiAllowances } from '../components/settings/AiAllowances'
import { AccountDeletion, deletionRowText, useMyDeletionRequest } from '../components/settings/AccountDeletion'
import { InstallGuide } from '../components/settings/InstallGuide'
import { ComputerApps, PhoneApps, downloadsSourceOf } from '../components/settings/AppList'
import { MemoryForm } from '../components/settings/MemoryForm'
import { AutoMemoryRow } from '../components/settings/AutoMemoryRow'
import { MyExport } from '../components/settings/MyExport'
import { GoogleAccount } from '../components/settings/GoogleAccount'
import { TwoStepSignIn } from '../components/settings/TwoStepSignIn'
import { needsGoogleCheck } from '../lib/googleCheck'
import AiApps from './AiApps'
import { PhoneListGroup, PhoneListRow } from '../components/phone/PhoneList'
import { PhoneChecks } from '../components/phone/PhoneChecks'
import { SettingsBarAction, useSettingsBar } from '../components/settings/SettingsBar'
import { SettingRow } from '../components/settings/SettingRow'
import { MenuButton } from '../components/rooms/MenuButton'
import { useDevicePick, type DevicePick } from '../components/DevicePick'
import { useGoBack } from '../lib/back'
import MyUsage from '../components/settings/MyUsage'

/** Connectors and the pages under it (a connector's), loaded when the section opens */
const ConnectorsSettings = lazy(() => import('./Connectors').then((m) => ({ default: m.ConnectorsSettings })))

/** Settings › Security's "your password was reset" notice (audit 12-02 #80): 7 days, unless closed in this browser */
export const RESET_NOTICE_DAYS = 7
const RESET_CLOSED_KEY = 'mycel.resetNoticeClosed'
export const resetNoticeFresh = (at: string, now = Date.now()): boolean => now - Date.parse(at) < RESET_NOTICE_DAYS * 24 * 3600_000
export function resetNoticeClosed(at: string): boolean {
  try { return localStorage.getItem(RESET_CLOSED_KEY) === at } catch { return false }
}
function closeResetNotice(at: string) {
  try { localStorage.setItem(RESET_CLOSED_KEY, at) } catch { /* storage blocked: closed for this visit only */ }
}

/** What a phone's 트리나에게 허용한 것 holds besides its own list: the Browser and Dev environment sites sections, each
 * while the dialog shows it (SettingsDialog.tsx PHONE_FOLDED). */
export interface SettingsFold { browser: boolean; devEnvSites: boolean }

/** One section of the Settings dialog (components/settings/SettingsDialog.tsx, which owns the list, the address and
 * which sections there are): `tab` is one of settingsTabs(), or a page under a section ('account-delete' under the
 * profile, 'security-password' and 'security-devices' under 보안·기기, 'connector' under Connectors). */
export default function SettingsPane({ tab, fold }: { tab: string; fold?: SettingsFold }) {
  const me = useMeStrict()
  const browser = browserSettingsBridge()
  const phone = useMediaQuery('(max-width: 767.98px)')
  const freeRoam = useFreeRoam()
  const chrome = chromeLinkHere({ phone, phoneApp: !!mobileApp(), freeRoam })
  return (
    <>
      {tab === 'profile' && <Profile />}
      {tab === 'security' && <Security />}
      {tab === 'security-password' && <PasswordPage />}
      {tab === 'security-devices' && <Security all />}
      {tab === 'usage' && <MyUsage key={`${me.user.id}:${me.session.id}`} />}
      {/* the dialog decides whether the section is there (it stays after its switch is turned off) */}
      {tab === 'browser' && browserTabShown(Boolean(browser), me.team.webAllowAll, true, chrome) && <BrowserSettings bridge={browser} chrome={chrome} />}
      {tab === 'memory' && <Memories />}
      {tab === 'export' && !isGuestMe(me) && <MyExportSection />}
      {tab === 'allowances' && <AiAllowances key={`${me.user.id}:${me.session.id}`} folded={!!fold} />}
      {/* a phone: the sites the AI may open are parts of this page (Settings' list has no rows of their own for them) */}
      {tab === 'allowances' && fold?.browser && <BrowserSettings bridge={browser} part />}
      {tab === 'allowances' && fold?.devEnvSites && <DevEnvSites key={`dev-env:${me.user.id}:${me.session.id}`} part />}
      {tab === 'allowances' && fold && <FoldedPartScroll />}
      {/* Connectors and a connector's page: one element for both, so what is under way (a Google sign-in started from
          the list's +) stays when the page opens */}
      {(tab === 'connectors' || tab === 'connector') && <ConnectorsSettings key={`connectors:${me.user.id}:${me.session.id}`} />}
      {tab === 'ai-apps' && <AiApps key={`${me.user.id}:${me.session.id}`} />}
      {tab === 'dev-env-sites' && <DevEnvSites key={`${me.user.id}:${me.session.id}`} />}
      {tab === 'notifications' && <Notifications key={`${me.user.id}:${me.session.id}`} />}
      {tab === 'providers' && <MyCredentials />}
      {/* 앱 받기·정보: the apps to install, then about (one section: docs/decisions/20261210-remove-more-menu.md); a
          free-roam demo installs nothing (lib/freeRoam.ts) */}
      {tab === 'about' && (
        <>
          {!freeRoam && <Apps />}
          <About />
        </>
      )}
      {tab === 'account-delete' && <AccountDeletion key={`${me.user.id}:${me.session.id}`} />}
    </>
  )
}

/** A phone's 트리나에게 허용한 것 opened from an old address (/settings/browser, /settings/dev-env-sites: SettingsDialog.tsx
 * sends `state.part`): once that part is on the page (it loads its own data), it is scrolled to the top, so the address
 * lands where it said. A part that is not there for this person: the page stays at its top (its list of sites). */
function FoldedPartScroll() {
  const part = (useLocation().state as { part?: string } | null)?.part
  useEffect(() => {
    const sel = part === 'browser' ? '[data-testid="browser-settings"][data-part]' : part === 'dev-env-sites' ? '[data-testid="dev-env-sites"][data-part]' : null
    if (!sel) return
    let frame = 0
    const until = Date.now() + 3000
    const look = () => {
      // after the list above it has come (its rows would push the part down again)
      const el = document.querySelector('[data-testid="allowance-list"], [data-testid="allowances-empty"]') && document.querySelector<HTMLElement>(sel)
      if (el) return void el.scrollIntoView({ block: 'start' })
      if (Date.now() < until) frame = requestAnimationFrame(look)
    }
    frame = requestAnimationFrame(look)
    return () => cancelAnimationFrame(frame)
  }, [part])
  return null
}

/** `page`: the title is the section's own name, which a phone's bar already shows (SettingsDialog.tsx): there it is
 * kept for screen readers only. */
function Section({ title, children, desc, page }: { title: string; children: React.ReactNode; desc?: string; page?: boolean }) {
  return (
    <section className="mb-8">
      <h2 className={clsx('mb-1 text-title-sm font-semibold', page && 'max-md:sr-only')}>{title}</h2>
      {desc && <p className="mb-3 text-sm text-muted">{desc}</p>}
      <div className={clsx(!desc && 'mt-3', !desc && page && 'max-md:mt-0')}>{children}</div>
    </section>
  )
}

/** One setting, like Claude's Settings: what it is on the left, its control on the right, a hairline between rows (below
 * 768 px the control goes under its name): the shared settings row (components/settings/SettingRow.tsx), `divided`.
 * `framed`: a field with its own frame, no hairline under it on a phone. `quietHint`: on a phone the hint is for screen
 * readers only (an error still shows). `value`: a value to read, not a control (the username): it stays on the right on a
 * phone too. */
function Row({ label, hint, htmlFor, hintId, hintError, framed, quietHint, value, children }: { label: string; hint?: string; htmlFor?: string; hintId?: string; hintError?: boolean; framed?: boolean; quietHint?: boolean; value?: boolean; children: React.ReactNode }) {
  return <SettingRow divided id={htmlFor} title={label} desc={hint} descId={hintId} descError={hintError} quietDesc={quietHint} framed={framed} inline={value} control={children} />
}

function Profile() {
  const t = useT()
  const ids = useId()
  const locale = useLocale()
  const me = useMeStrict()
  // who sees the profile, and the role line: a guest is seen only by the people of their one place and is in no group
  // (lib/guests.ts), so no "No groups" for them
  // a guest: the people of their group chat and/or project, by name
  const named = (meGuest(me)?.places ?? []).filter((p) => p.name)
  const visible = !isGuestMe(me) ? t('profile.visible')
    : named.length === 2 ? t('profile.visibleGuestTwo', { place: named[0]!.name!, other: named[1]!.name! })
    : named.length === 1 ? t('profile.visibleGuest', { place: named[0]!.name! }) : t('profile.visibleGuestSome')
  const groupsLine = me.groups.map((g) => g.name).join(', ') || (isGuestMe(me) ? '' : t('settings.noGroups'))
  const signedIn = useSession((s) => s.signedIn)
  const setLocale = useSession((s) => s.setLocale)
  const setTheme = useSession((s) => s.setTheme)
  const [name, setName] = useState(me.user.name)
  const [title, setTitle] = useState(me.user.title ?? '')
  const [email, setEmail] = useState(me.user.email ?? '')
  // the photo: untouched (null), a new one waiting for Save, or taken away (also waiting for Save)
  const [photo, setPhoto] = useState<Photo | 'remove' | null>(null)
  const [photoNote, setPhotoNote] = useState<string | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const previewUrl = photo && photo !== 'remove' ? photo.url : null
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])
  // the "Delete account" row says the date and offers "Keep my account" while a deletion is pending (TC-1976); a request
  // that cannot be read leaves the plain link to the page
  const deletion = useMyDeletionRequest()
  const setDeletion = deletion.setValue
  // a free-roam demo (store/demo.ts): the name, title and email are the demo person's and stay as they are, and the
  // demo's account is never deleted (server/src/demo/guard.ts refuses all three); the photo and theme change, the language is the demo's own (no choice: the seed has one)
  const freeRoam = useFreeRoam()
  useEffect(() => { if (!freeRoam) api.call(API.myDeletionRequest).then(setDeletion, () => {}) }, [setDeletion, freeRoam])
  const deletionRow = deletionRowText(t, deletion.value, locale)
  // Everything here is saved with the one Save button (the other tabs' settings save at once): it shows once something
  // changed
  // the one-line status is no longer asked for here (kept on the account, shown nowhere)
  const profileChanged = name.trim() !== me.user.name || title.trim() !== (me.user.title ?? '')
  const changed = profileChanged || (email.trim() || null) !== (me.user.email ?? null) || photo !== null
  const hasPhoto = photo === 'remove' ? false : !!(photo || me.user.avatarVersion)
  const choose = async (file: File | undefined) => {
    if (!file) return
    setPhotoNote(null)
    const p = await squarePhoto(file)
    if (!p) return setPhotoNote(t('profile.photoProblem'))
    setPhoto(p)
  }
  // a phone: the photo's sheet starts from our device rows (components/DevicePick.tsx), never iOS's raw menu
  const device = useDevicePick({ onFiles: (f) => void choose(f[0]), accept: PHOTO_ACCEPT, testIds: 'profile-photo' })
  const emailChanged = (email.trim() || null) !== (me.user.email ?? null)
  // the email signs the account in: a change asks for the password again (or, without one, a Google check) before
  // anything is saved (server/src/routes/auth.ts updateMe)
  const [askEmail, setAskEmail] = useState(false)
  /** the words of a refused password, for the dialog (it stays open); null when saved or failed otherwise */
  const run = async (proof?: ReauthProof): Promise<string | null> => {
    setBusy(true)
    try {
      // the email first (the one field of the older call): a refused password leaves the rest unsaved too, for another
      // try in the dialog
      const next = emailChanged ? await api.call(API.updateMe, { body: { email: email.trim() || null, ...proof } }) : null
      setAskEmail(false)
      if (profileChanged) await api.call(API.updateMyProfile, { body: { name: name.trim(), title: title.trim() } })
      if (photo === 'remove') await api.call(API.deleteMyAvatar)
      else if (photo) await api.call(API.putMyAvatar, { query: { type: photo.type }, body: photo.blob })
      signedIn(next && !profileChanged && !photo ? next : await api.call(API.me))
      setPhoto(null)
      toast({ level: 'success', text: t('common.saved') })
      return null
    } catch (e) {
      const refused = passwordRefusal(e, locale)
      if (refused) return refused
      setAskEmail(false)
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
      return null
    } finally {
      setBusy(false)
    }
  }
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!changed || !name.trim() || busy) return
    if (emailChanged) return setAskEmail(true)
    await run()
  }
  const theme = me.user.prefs.theme ?? 'system'
  const phone = useMediaQuery('(max-width: 767.98px)')
  // a phone's Settings bar: Save goes there (the same submit of this form, by its id)
  const bar = useSettingsBar()
  const formId = `${ids}-form`
  const removePhoto = () => { setPhotoNote(null); setPhoto(me.user.avatarVersion && photo !== 'remove' ? 'remove' : null) }
  return (
    <>
      <Section title={t('settings.profile')} page>
        {/* noValidate: the server checks the email and its answer shows in the app's own style, not a browser popup */}
        <form id={formId} onSubmit={save} noValidate data-testid="profile-form">
          {phone ? (
            <>
              <PhonePhoto
                user={{ id: me.user.id, name, avatarVersion: photo === 'remove' ? undefined : me.user.avatarVersion }}
                previewUrl={previewUrl}
                hasPhoto={hasPhoto}
                note={photoNote}
                hintId={`${ids}-photo-hint`}
                pick={device}
                onRemove={removePhoto}
              />
              {/* the hints under the group: the email's and who sees what */}
              <PhoneSection className="mb-0">
                <PhoneListGroup footer={<span id={`${ids}-email-hint`}>{freeRoam ? t('demo.free.profileFixed') : t('settings.emailHint')} {visible}</span>} testId="profile-fields">
                  <PhoneField label={t('auth.name')} id={`${ids}-name`}>
                    <input id={`${ids}-name`} className={clsx(phoneFieldCls, freeRoam && 'text-muted')} value={name} readOnly={freeRoam} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" data-testid="profile-name" />
                  </PhoneField>
                  <PhoneField label={t('profile.title')} id={`${ids}-title`}>
                    <input id={`${ids}-title`} className={clsx(phoneFieldCls, freeRoam && 'text-muted')} value={title} readOnly={freeRoam} onChange={(e) => setTitle(e.target.value)} maxLength={PROFILE_TITLE_MAX} placeholder={freeRoam ? undefined : t('profile.titleHint')} data-testid="profile-title" />
                  </PhoneField>
                  <PhoneField label={t('settings.email')} id={`${ids}-email`}>
                    <input id={`${ids}-email`} className={clsx(phoneFieldCls, freeRoam && 'text-muted')} type="email" value={email} readOnly={freeRoam} onChange={(e) => setEmail(e.target.value)} aria-describedby={`${ids}-email-hint`} autoComplete="email" data-testid="profile-email" />
                  </PhoneField>
                </PhoneListGroup>
              </PhoneSection>
            </>
          ) : (
          <>
          <Row label={t('profile.photo')} hint={photoNote ?? t('profile.photoHint')} hintId={`${ids}-photo-hint`} hintError={!!photoNote} framed quietHint>
            <div className="flex items-center gap-3">
              {previewUrl ? (
                <img src={previewUrl} alt="" width={56} height={56} className="size-14 shrink-0 rounded-full object-cover" data-testid="profile-photo-preview" />
              ) : (
                <Avatar user={{ id: me.user.id, name, avatarVersion: photo === 'remove' ? undefined : me.user.avatarVersion }} size={56} />
              )}
              <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-1">
                <Button type="button" size="sm" onClick={() => pick.current?.click()} aria-describedby={`${ids}-photo-hint`} data-testid="profile-photo-pick">
                  {hasPhoto ? t('profile.photoChange') : t('profile.photoChoose')}
                </Button>
                {hasPhoto && (
                  <Button type="button" size="sm" variant="ghost" onClick={removePhoto} data-testid="profile-photo-remove">
                    {t('profile.photoRemove')}
                  </Button>
                )}
              </div>
            </div>
          </Row>
          <Row label={t('auth.name')} htmlFor={`${ids}-name`} framed>
            <input id={`${ids}-name`} className={clsx(inputCls, freeRoam && 'bg-subtle text-muted')} value={name} readOnly={freeRoam} onChange={(e) => setName(e.target.value)} maxLength={100} data-testid="profile-name" />
          </Row>
          <Row label={t('profile.title')} htmlFor={`${ids}-title`} framed>
            <input id={`${ids}-title`} className={clsx(inputCls, freeRoam && 'bg-subtle text-muted')} value={title} readOnly={freeRoam} onChange={(e) => setTitle(e.target.value)} maxLength={PROFILE_TITLE_MAX} placeholder={freeRoam ? undefined : t('profile.titleHint')} data-testid="profile-title" />
          </Row>
          <Row label={t('settings.email')} hint={freeRoam ? t('demo.free.profileFixed') : t('settings.emailHint')} htmlFor={`${ids}-email`} hintId={`${ids}-email-hint`} framed>
            <input id={`${ids}-email`} className={clsx(inputCls, freeRoam && 'bg-subtle text-muted')} type="email" value={email} readOnly={freeRoam} onChange={(e) => setEmail(e.target.value)} aria-describedby={`${ids}-email-hint`} data-testid="profile-email" />
          </Row>
          <p className="pt-3 text-xs text-muted" data-testid="profile-visible">{visible}</p>
          </>
          )}
          <input ref={pick} type="file" accept={PHOTO_ACCEPT} className="hidden" tabIndex={-1} aria-hidden data-testid="profile-photo-input" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = '' }} />
          {phone && device.inputs}
          {changed && !bar && (
            <div className="flex justify-end pt-3 max-sm:[&>button]:w-full">
              <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()} data-testid="profile-save">
                {t('common.save')}
              </Button>
            </div>
          )}
          {/* a phone: Save on the bar's right, where iOS puts it; it submits this form (its form attribute) */}
          {changed && bar && (
            <SettingsBarAction>
              <button type="submit" form={formId} disabled={busy || !name.trim()} aria-busy={busy || undefined} className="flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-semibold text-accent-text transition hover:bg-hover disabled:opacity-50" data-testid="profile-save">
                {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}
                {t('common.save')}
              </button>
            </SettingsBarAction>
          )}
        </form>
        {askEmail && (
          <ReauthDialog title={t('settings.emailReauthTitle')} body={t('settings.emailReauthBody')} confirm={t('common.save')} onClose={() => setAskEmail(false)} onConfirm={run} />
        )}
        {phone ? (
          // the username and the role to read, as list rows
          <PhoneSection className="mb-0">
            <PhoneListGroup testId="profile-account">
              <PhoneListRow title={t('auth.username')} badge={<span className="max-w-[60%] truncate text-sm text-muted" data-testid="profile-username">{me.user.username}</span>} />
              <PhoneListRow title={t('settings.role')} badge={<span className="max-w-[60%] text-right text-sm text-muted" data-testid="profile-role">{t(`role.${me.user.role}`)}{groupsLine && ` · ${groupsLine}`}</span>} />
            </PhoneListGroup>
          </PhoneSection>
        ) : (
        <div className="mt-2">
          <Row label={t('auth.username')} value>
            <span className="block truncate text-sm text-muted md:text-right" data-testid="profile-username">
              {me.user.username}
            </span>
          </Row>
          <Row label={t('settings.role')} value>
            {/* phones: the role in words, not a badge */}
            {phone ? (
              <span className="block text-sm text-muted md:text-right">
                {t(`role.${me.user.role}`)}{groupsLine && ` · ${groupsLine}`}
              </span>
            ) : (
              <span className="flex flex-wrap items-center gap-1.5 text-sm text-muted md:justify-end">
                <Badge>{t(`role.${me.user.role}`)}</Badge>{groupsLine && ` · ${groupsLine}`}
              </span>
            )}
          </Row>
          {/* a person deletes their own account, 7 days after asking (App Store review 5.1.1(v)); a phone has it as the
              page's last row */}
          {!phone && !freeRoam && <Row label={t('accountDeletion.row')} hint={deletionRow.hint}>
            {deletionRow.keep ? (
              <Button type="button" size="sm" busy={deletion.busy} onClick={() => void deletion.keep()} data-testid="account-deletion-keep">
                {t('accountDeletion.cancel')}
              </Button>
            ) : (
              <Link to="/settings/account/delete" className="block text-sm text-accent-text underline-offset-2 hover:underline max-md:flex max-md:min-h-11 max-md:items-center md:text-right" data-testid="account-deletion-link">
                {t('accountDeletion.request')}
              </Link>
            )}
          </Row>}
        </div>
        )}
      </Section>
      {/* a Home card the person hid (My setup, the team goal, "Ready in your team"): one quiet row each that brings it back */}
      <MySetupShowAgain className="mb-8 max-md:mb-12" />
      <HomeCardsShowAgain cards={['goalCard', 'preparedCard']} testId="profile-home-cards" className="mb-8 max-md:mb-12" />
      {/* a free-roam demo: no language choice. Its team (the seed) is written in one language, and another one gave a
          screen of two languages; the gate's start page picks the demo's language (demo-gate, ?lang=) */}
      {freeRoam ? null : phone ? (
        // a phone: one row "Language   한국어 ›" whose sheet holds the languages (owner 2026-11-16: no list of every language
        // on the page), as the AI row below and Team settings' default language
        <PhoneSection className="-mt-6" testId="profile-language-part">
          <PhoneListGroup footer={t('settings.languageHint')} testId="profile-language">
            <PhoneChoiceRow list title={t('settings.language')} testId="profile-locale" value={me.user.localeChoice ?? 'team'}
              options={(['team', ...LOCALES.map((l) => l.id)] as const).map((choice) => ({
                value: choice,
                label: choice === 'team' ? t('settings.languageTeam', { language: LOCALES.find((l) => l.id === me.team.defaultLocale)?.label ?? me.team.defaultLocale }) : LOCALES.find((l) => l.id === choice)!.label,
              }))}
              onChange={(choice) => void setLocale(choice === 'team' ? null : choice).catch((e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }))} />
          </PhoneListGroup>
        </PhoneSection>
      ) : (
      <Section title={t('settings.language')} desc={t('settings.languageHint')}>
        {/* one select, not a row of every language (owner 2026-11-16) */}
        <LanguageSelect className="md:w-64" label={t('settings.language')} testId="profile-locale" value={me.user.localeChoice ?? 'team'}
          teamDefault={t('settings.languageTeam', { language: LOCALES.find((l) => l.id === me.team.defaultLocale)?.label ?? me.team.defaultLocale })}
          onChange={(choice) => void setLocale(choice === 'team' ? null : choice).catch((e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }))} />
      </Section>
      )}
      {canChooseEngine(me) && <MyEngine />}
      {/* a phone: the theme as a checkmark list (its saving is the same setTheme as the buttons') */}
      {phone && <PhoneTheme theme={theme} />}
      {!phone && (
      <Section title={t('settings.theme')}>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('settings.theme')}>
          {(['system', 'light', 'dark'] as Theme[]).map((x) => (
            <button key={x} type="button" role="radio" aria-checked={theme === x} onClick={() => void setTheme(x).catch((e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }))} className={clsx('rounded-lg border px-3 py-2 text-sm max-md:min-h-11', theme === x ? 'border-accent bg-accent-soft font-medium' : 'border-line hover:bg-hover')}>
              {t(`settings.theme.${x}`)}
            </button>
          ))}
        </div>
      </Section>
      )}
      <TextSizeSetting />
      {phone && !freeRoam && (
        <PhoneSection className="-mt-6">
          <PhoneListGroup title={t('accountDeletion.row')} footer={deletionRow.hint}>
            {deletionRow.keep
              ? <PhoneListRow title={t('accountDeletion.cancel')} onClick={() => void deletion.keep()} disabled={deletion.busy} testId="account-deletion-keep" />
              : <PhoneListRow title={t('accountDeletion.request')} to="/settings/account/delete" testId="account-deletion-link" />}
          </PhoneListGroup>
        </PhoneSection>
      )}
    </>
  )
}

/** The profile's photo on a phone: the photo (or the first letter) centred, with "사진 바꾸기" ("사진 넣기" when there is
 * none) under it; one tap target for both. With a photo, a tap opens the photo choices as a sheet (a new one, or take it
 * away: the computer's two buttons); without one, it opens the photo picker. Nothing is saved before Save. */
function PhonePhoto({ user, previewUrl, hasPhoto, note, hintId, pick, onRemove }: { user: { id: string; name: string; avatarVersion?: number }; previewUrl: string | null; hasPhoto: boolean; note: string | null; hintId: string; pick: DevicePick; onRemove: () => void }) {
  const t = useT()
  const face = (
    <span className="flex flex-col items-center gap-2">
      {previewUrl ? (
        <img src={previewUrl} alt="" width={88} height={88} className="size-22 shrink-0 rounded-full object-cover" data-testid="profile-photo-preview" />
      ) : (
        <Avatar user={user} size={88} />
      )}
      <span className="text-sm font-medium text-accent-text">{hasPhoto ? t('profile.photoChange') : t('profile.photoAdd')}</span>
    </span>
  )
  return (
    <div className="flex flex-col items-center pt-2 pb-2" data-testid="profile-photo">
      {/* our sheet: 사진 보관함, 사진 찍기, 파일 (components/DevicePick.tsx), and 삭제 when there is a photo */}
      <MenuButton
        label={t(hasPhoto ? 'profile.photoChange' : 'profile.photoAdd')}
        tip={t('profile.photo')}
        heading={t('profile.photo')}
        icon={face}
        items={[
          ...pick.items,
          ...(hasPhoto ? [{ label: t('profile.photoRemove'), icon: <Trash2 size={18} aria-hidden />, onSelect: onRemove, danger: true, testId: 'profile-photo-remove' }] : []),
        ]}
        describedBy={hasPhoto ? undefined : hintId}
        buttonClassName="rounded-2xl! px-3! py-2! text-ink! hover:bg-hover"
        testId="profile-photo-pick"
      />
      {/* the size and kind of photo it takes, for screen readers; a photo it could not read says so */}
      <p id={hintId} className={note ? 'mt-1 text-center text-xs text-danger' : 'sr-only'} role={note ? 'alert' : undefined}>{note ?? t('profile.photoHint')}</p>
    </div>
  )
}

/** The look of a field in a phone's form group: no frame of its own (the row is its frame), the text to the row's end. */
const phoneFieldCls = 'min-w-0 flex-1 bg-transparent py-3 text-base text-ink outline-none placeholder:text-faint'

/** One field of a phone's form group (the profile): its name on the left, the field filling the rest, a hairline from
 * where the name starts (phone/PhoneList.tsx's rows); the row is marked while the field has the keyboard. */
function PhoneField({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <li className="group/row pl-4 focus-within:bg-hover">
      <span className="flex min-h-12 items-center gap-3 border-t border-line pr-4 group-first/row:border-t-0">
        <label htmlFor={id} className={clsx('w-28 shrink-0 leading-tight break-words', rowName())}>{label}</label>
        {children}
      </span>
    </li>
  )
}

/** A phone's part of a section in the phone list look (phone/PhoneList.tsx): from edge to edge of the screen, its first
 * group where the section starts. */
function PhoneSection({ children, testId, className }: { children: React.ReactNode; testId?: string; className?: string }) {
  return <div className={clsx('-mx-4 mb-8', className)} data-testid={testId}>{children}</div>
}

/** 테마 on a phone: a checkmark list. Picking one is the theme buttons' setTheme. */
function PhoneTheme({ theme }: { theme: Theme }) {
  const t = useT()
  const locale = useLocale()
  const setTheme = useSession((s) => s.setTheme)
  return (
    <PhoneSection className="-mt-6">
      <PhoneChecks title={t('settings.theme')} label={t('settings.theme')} testId="profile-theme" value={theme}
        options={(['system', 'light', 'dark'] as Theme[]).map((x) => ({ value: x, label: t(`settings.theme.${x}`), testId: `theme-${x}` }))}
        onChange={(x) => void setTheme(x).catch((e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }))} />
    </PhoneSection>
  )
}

/** 글자 크기, like a phone's Text Size: a slider from a small to a large letter, five steps (lib/textSize.ts). The line
 * under it reads at the chosen size. The whole app takes the size when the slider is let go, or at once with the keyboard
 * or a tap (its change event): taking it during a drag would move the slider under the pointer. 기본 is the way back (no
 * reset button). Saved to the account a moment after the last change, so a few quick steps are one save. */
function TextSizeSetting() {
  const t = useT()
  const locale = useLocale()
  const setTextSize = useSession((s) => s.setTextSize)
  // what the app uses (also when the account's size arrives while this is open), and what the slider points at
  const applied = useTextSize()
  const [size, setSize] = useState<TextSize>(applied)
  useEffect(() => setSize(applied), [applied])
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef<{ size: TextSize; timer: ReturnType<typeof setTimeout> } | null>(null)
  const save = (s: TextSize) => void setTextSize(s).catch((e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) }))
  const commit = (s: TextSize) => {
    setSize(s)
    pickTextSize(s)
    if (pending.current) clearTimeout(pending.current.timer)
    pending.current = { size: s, timer: setTimeout(() => { pending.current = null; save(s) }, 400) }
  }
  const latest = useRef(commit)
  latest.current = commit
  useEffect(() => {
    const el = input.current
    const onChange = () => latest.current(TEXT_SIZES[Number(el?.value)] ?? 'default')
    el?.addEventListener('change', onChange)
    return () => {
      el?.removeEventListener('change', onChange)
      // closing Settings right after a change still saves it
      const p = pending.current
      if (p) { clearTimeout(p.timer); save(p.size) }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const ticks = useId()
  const glyph = t('settings.textSize.glyph')
  // during a drag the line under the slider shows the size it points at
  const ratio = TEXT_SIZE_PERCENT[size] / TEXT_SIZE_PERCENT[applied]
  return (
    <Section title={t('settings.textSize')}>
      <div className="flex max-w-md items-center gap-3">
        <span aria-hidden className="w-6 shrink-0 text-center text-xs text-muted">{glyph}</span>
        <input
          ref={input}
          type="range"
          min={0}
          max={TEXT_SIZES.length - 1}
          step={1}
          value={TEXT_SIZES.indexOf(size)}
          onChange={(e) => setSize(TEXT_SIZES[Number(e.target.value)] ?? 'default')}
          // a touch that turned into a scroll ends with no change event: the slider goes back to the size in use
          onPointerCancel={() => setSize(applied)}
          list={ticks}
          aria-label={t('settings.textSize')}
          aria-valuetext={t(`settings.textSize.${size}`)}
          className="h-8 min-w-0 flex-1 cursor-pointer accent-accent max-md:h-11"
          data-testid="text-size"
        />
        <datalist id={ticks}>
          {TEXT_SIZES.map((x, i) => <option key={x} value={i} />)}
        </datalist>
        <span aria-hidden className="w-6 shrink-0 text-center text-xl text-muted">{glyph}</span>
      </div>
      <p
        className="mt-2 text-reading leading-reading"
        style={ratio === 1 ? undefined : { fontSize: `calc(var(--text-reading) * ${ratio})`, lineHeight: `calc(var(--leading-reading) * ${ratio})` }}
        data-testid="text-size-sample"
      >
        <span className="font-medium">{t(`settings.textSize.${size}`)}</span>
        <span className="text-muted"> · {t('settings.textSize.sample')}</span>
      </p>
    </Section>
  )
}

/** "내 기본 엔진/모델" (only for people who may pick the engine): what new chats start with; empty = the team default. A
 * phone: two list rows "Engine   Team default (Claude) ›" that open a sheet with ✓ (QA TC-378), saved at once as the
 * select boxes are. */
function MyEngine() {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const updatePrefs = useSession((s) => s.updatePrefs)
  const { loaded, engines, models, defaultEngine, defaultModel, defaultEffort, effort: takesEffort, load } = useEngines()
  useEffect(() => void load(), [load])
  // the depth of new chats (빠르게 · 보통 · 꼼꼼하게): empty = the team's; only when the engine new chats start on takes one
  const myEffort = me.user.prefs.effort ?? null
  const effortShown = !!takesEffort[(me.user.prefs.engine && engines.includes(me.user.prefs.engine) ? me.user.prefs.engine : null) ?? defaultEngine]
  const effortOptions = [{ value: '', label: t('settings.myEngine.team', { engine: t(EFFORT_KEY[defaultEffort ?? 'normal']) }) }, ...EFFORTS.map((e) => ({ value: e, label: t(EFFORT_KEY[e]) }))]
  const saveEffort = async (v: string) => {
    try {
      if (await updatePrefs({ effort: (v || null) as Effort | null })) toast({ level: 'success', text: t('common.saved') })
    } catch (err) {
      toast({ level: 'error', text: errorText(err, locale, t('error.network')) })
    }
  }
  const engine = me.user.prefs.engine && engines.includes(me.user.prefs.engine) ? me.user.prefs.engine : null
  const model = engine ? me.user.prefs.model ?? null : null
  const save = async (e: EngineId | null, m: string | null) => {
    try {
      // shown at once (store/session.ts); "saved" with the server's answer
      if (await updatePrefs({ engine: e, model: e ? m : null })) toast({ level: 'success', text: t('common.saved') })
    } catch (err) {
      toast({ level: 'error', text: errorText(err, locale, t('error.network')) })
    }
  }
  const teamLabel = engineModelLabel(defaultEngine, defaultModel ? models[defaultEngine]?.find((x) => x.id === defaultModel)?.label ?? defaultModel : null)
  const phone = useMediaQuery('(max-width: 767.98px)')
  if (phone && loaded)
    return (
      <PhoneSection className="-mt-6">
        <PhoneListGroup title={t('settings.myEngine')} footer={t('settings.myEngineHint')} testId="my-engine">
          <PhoneChoiceRow list title={t('settings.myEngine.engine')} value={engine ?? ''} testId="my-engine-select"
            options={[{ value: '', label: t('settings.myEngine.team', { engine: teamLabel }) }, ...engines.map((id) => ({ value: id, label: ENGINE_LABEL[id] }))]}
            onChange={(v) => void save((v || null) as EngineId | null, null)} />
          {engine && (
            <PhoneChoiceRow list title={t('settings.myEngine.model')} value={model ?? ''} testId="my-model-select"
              options={[{ value: '', label: t('composer.defaultModel') }, ...(models[engine] ?? []).map((x) => ({ value: x.id, label: x.label }))]}
              onChange={(v) => void save(engine, v || null)} />
          )}
          {effortShown && (
            <PhoneChoiceRow list title={t('composer.effort')} value={myEffort ?? ''} testId="my-effort-select" options={effortOptions} onChange={(v) => void saveEffort(v)} />
          )}
        </PhoneListGroup>
      </PhoneSection>
    )
  return (
    <Section title={t('settings.myEngine')} desc={t('settings.myEngineHint')}>
      {!loaded ? (
        <Skeleton lines={2} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2" data-testid="my-engine">
          <Field label={t('settings.myEngine.engine')}>
            <select className={inputCls} value={engine ?? ''} onChange={(e) => void save((e.target.value || null) as EngineId | null, null)} data-testid="my-engine-select">
              <option value="">{t('settings.myEngine.team', { engine: teamLabel })}</option>
              {engines.map((id) => (
                <option key={id} value={id}>
                  {ENGINE_LABEL[id]}
                </option>
              ))}
            </select>
          </Field>
          {engine && (
            <Field label={t('settings.myEngine.model')}>
              <select className={inputCls} value={model ?? ''} onChange={(e) => void save(engine, e.target.value || null)} data-testid="my-model-select">
                <option value="">{t('composer.defaultModel')}</option>
                {(models[engine] ?? []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {effortShown && (
            <Field label={t('composer.effort')}>
              <select className={inputCls} value={myEffort ?? ''} onChange={(e) => void saveEffort(e.target.value)} data-testid="my-effort-select">
                {effortOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </Field>
          )}
        </div>
      )}
    </Section>
  )
}

/** A signed-in device's icon, from what its user agent says it is (Safari on an iPhone is a phone, not a monitor). */
const DEVICE_ICON = { phone: Smartphone, tablet: Tablet, laptop: Laptop, computer: Monitor } as const

/** 보안·기기. A computer: the password form and every device, as before. A phone: "Change password" and the devices as
 * rows: this device, then one row with the others that opens them all (`all`: that page, /settings/security/devices,
 * where a tap on a device asks before it is signed out). */
function Security({ all = false }: { all?: boolean }) {
  const t = useT()
  const locale = useLocale()
  // as this window last read them (store/listCache.ts): shown at once on a visit after the first, read again behind
  const [sessions, setSessions] = useState<Session[] | null>(() => peekCached<Session[]>('settings:sessions') ?? null)
  useEffect(() => { if (sessions) rememberCached('settings:sessions', sessions) }, [sessions])
  // what the read threw, kept until a read works (components/LoadError.tsx)
  const [error, setError] = useState<unknown>(null)
  const load = async () => {
    try {
      setSessions((await api.call(API.mySessions)).items)
      setError(null)
    } catch (e) {
      setError(e ?? new Error('failed'))
    }
  }
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // tab 5: a reset by an admin (or the owner's recovery on the server Mac) stays visible here, so the person learns of it
  const me = useMeStrict()
  const reset = me.passwordReset
  // an account made with Google has no password yet: "Set a password" (after a Google check) instead of a change
  const firstPassword = needsGoogleCheck(me)
  const phone = useMediaQuery('(max-width: 767.98px)')
  const name = (s: Session) => deviceLabel(s.client, s.userAgent, t)
  // one device or a group of sign-ins with the same name (QA 12-03 #46: ten identical "Web browser" rows): each signed
  // out in turn; one already gone elsewhere counts as done
  const signOut = async (list: Session | Session[]) => {
    let failed: unknown = null
    for (const s of Array.isArray(list) ? list : [list]) {
      try {
        await api.call(API.revokeMySession, { params: { id: s.id } })
      } catch (e) {
        // already signed out elsewhere (it signed itself out, or a password change ended it): the row was stale, so the
        // list is read again instead of showing "Not found"
        if (!isApiError(e, 'not_found')) failed = e
      }
    }
    void load()
    if (failed) toast({ level: 'error', text: errorText(failed, locale, t('error.network')) })
  }
  // a phone: a tap is easily made by mistake there, so a question before the device is signed out
  // one question for a row and for "every other device" (signing out cannot be undone)
  const askThenSignOut = async (title: string, list: Session[]) => {
    if (await confirmDialog({ title, body: t('settings.signOutDeviceConfirmBody'), confirm: t('settings.signOutDevice'), danger: true })) void signOut(list)
  }
  const askSignOut = (g: DeviceGroup) => askThenSignOut(t('settings.signOutDeviceConfirm', { device: g.name }), g.sessions)
  const current = sessions?.filter((x) => x.current) ?? []
  const others = sessions?.filter((x) => !x.current) ?? []
  const groups = groupDevices(others, name, (s) => deviceKind(s.client, s.userAgent))
  // every other device at once, asked first (a row's own Sign out is not: one row, one device)
  const signOutOthers = () => askThenSignOut(t('settings.devicesSignOutOthersConfirm', { n: others.length }), others)
  /** "Last used …", and how many sign-ins the row stands for when more than one */
  const groupMeta = (g: DeviceGroup) => t('settings.lastSeen', { date: formatDateTime(g.lastSeenAt, locale) }) + (g.sessions.length > 1 ? ` · ${t('settings.deviceSignIns', { n: g.sessions.length })}` : '')
  // (audit 12-02 #80: it stayed for weeks with no way to close it) shown for 7 days, and closed for good with ×
  // (the reset time closed here; a newer reset while this stays open shows again)
  const [closedAt, setClosedAt] = useState<string | null>(null)
  const resetLine = reset && closedAt !== reset.at && !resetNoticeClosed(reset.at) && resetNoticeFresh(reset.at) && (
    <p className="mb-6 flex items-start gap-2 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="last-reset">
      <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{reset.by ? t('settings.lastReset', { name: reset.by.name, date: formatDateTime(reset.at, locale) }) : t('settings.lastResetRecovery', { date: formatDateTime(reset.at, locale) })}</span>
      <IconButton compact label={t('common.close')} className="-my-1 -mr-2 shrink-0 text-warn" onClick={() => { closeResetNotice(reset.at); setClosedAt(reset.at) }} data-testid="last-reset-close">
        <X size={14} aria-hidden />
      </IconButton>
    </p>
  )
  const loading = (
    <>
      {!!error && <LoadError error={error} onRetry={load} what="settings-devices" />}
      {!sessions && !error && <Skeleton lines={3} />}
    </>
  )
  if (phone) {
    // one device as a row: its icon, its name and when it was last used; `onSignOut`: a tap asks to sign it out
    const deviceRow = (g: DeviceGroup, onSignOut?: () => void) => {
      const Icon = DEVICE_ICON[g.kind]
      return (
        // the row's name is what it shows (axe: label in name); what a tap does follows for screen readers
        <PhoneListRow key={g.key} icon={<Icon size={16} />} testId="device-row" onClick={onSignOut}
          title={<span className="block min-w-0"><span className="block truncate" title={g.sessions[0]!.userAgent ?? undefined} data-testid="device-name">{g.name}</span><span className="block truncate text-xs text-faint" data-testid="device-meta">{groupMeta(g)}</span>{onSignOut && <span className="sr-only"> · {t('settings.signOutDevice')}</span>}</span>}
          value={g.sessions[0]!.current ? t('settings.thisDevice') : undefined}
          end={onSignOut ? <LogOut size={16} className="shrink-0 text-faint" aria-hidden data-testid="device-sign-out" /> : undefined} />
      )
    }
    const own = (s: Session): DeviceGroup => ({ key: s.id, name: name(s), kind: deviceKind(s.client, s.userAgent), sessions: [s], lastSeenAt: s.lastSeenAt })
    if (all) return (
      <>
        <h2 className="sr-only">{t('settings.devices')}</h2>
        {loading}
        {sessions && (
          <PhoneSection className="-mt-4" testId="security-devices-page">
            <PhoneListGroup footer={t('settings.devicesHint')} testId="security-devices-all">
              {current.map((s) => deviceRow(own(s)))}
              {groups.map((g) => deviceRow(g, () => void askSignOut(g)))}
            </PhoneListGroup>
            {others.length > 1 && (
              <PhoneListGroup testId="security-devices-others">
                <PhoneListRow icon={<LogOut size={16} />} title={t('settings.devicesSignOutOthers')} onClick={() => void signOutOthers()} testId="devices-sign-out-others" />
              </PhoneListGroup>
            )}
          </PhoneSection>
        )}
      </>
    )
    return (
      <>
        {resetLine}
        <PhoneSection className="-mt-4" testId="security-phone">
          <PhoneListGroup testId="security-password">
            <PhoneListRow icon={<KeyRound size={16} />} title={t(firstPassword ? 'settings.password.setTitle' : 'auth.changePassword')} to="/settings/security/password" testId="password-open" />
          </PhoneListGroup>
          {/* Sign in with Google: shown where it can work, or while one is connected */}
          <GoogleAccount phone />
          {/* two-step verification of an owner or admin (the admin step-up): its methods, codes and trusted devices */}
          <TwoStepSignIn phone />
          <PhoneListGroup title={t('settings.devices')} labelId="security-devices-title" footer={t('settings.devicesHint')} testId="security-devices">
            {current.map((s) => deviceRow(own(s)))}
            {others.length > 0 && (
              <PhoneListRow icon={<Laptop size={16} />} title={t('settings.devicesOther')} value={String(others.length)} to="/settings/security/devices" testId="devices-more" />
            )}
          </PhoneListGroup>
        </PhoneSection>
        {loading}
      </>
    )
  }
  return (
    <>
      {resetLine}
      {!all && (
        <Section title={t(firstPassword ? 'settings.password.setTitle' : 'auth.changePassword')} desc={t(firstPassword ? 'settings.password.setNote' : 'settings.passwordNote')}>
          {/* a password change signs out every other device: the list below is read again so it shows only this one */}
          <ChangePasswordForm onDone={() => { toast({ level: 'success', text: t(firstPassword ? 'settings.password.setDone' : 'settings.passwordChanged') }); void load() }} />
        </Section>
      )}
      {!all && <GoogleAccount phone={false} frame={(row) => <Section title={t('settings.google.title')} desc={t('settings.google.desc')}>{row}</Section>} />}
      {!all && <TwoStepSignIn phone={false} frame={(rows, desc) => <Section title={t('settings.twoStep.title')} desc={desc}>{rows}</Section>} />}
      <Section title={t('settings.devices')} desc={t('settings.devicesHint')}>
        {loading}
        {/* this device first, then the others with the same name as one row each, newest first (QA 12-03 #46) */}
        <ul className="divide-y divide-line md:rounded-xl md:border md:border-line">
          {sessions && [...current.map((s): DeviceGroup => ({ key: s.id, name: name(s), kind: deviceKind(s.client, s.userAgent), sessions: [s], lastSeenAt: s.lastSeenAt })), ...groups].map((g) => {
            const Icon = DEVICE_ICON[g.kind]
            const here = !!g.sessions[0]!.current
            return (
              <li key={g.key} className="flex items-center gap-3 py-3 text-sm md:px-4" data-testid="device-row">
                <Icon size={18} className="shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1">
                  {/* a short name ("Chrome on macOS"); the raw user agent in the tooltip */}
                  <span className="block truncate" title={g.sessions[0]!.userAgent ?? undefined} data-testid="device-name">{g.name}</span>
                  <span className="block text-xs text-faint" data-testid="device-meta">{groupMeta(g)}</span>
                </span>
                {here ? (
                  <Badge tone="accent">{t('settings.thisDevice')}</Badge>
                ) : (
                  // a row of several sign-ins (one name may be two computers) asks first; one device goes at once, as before
                  <Button size="sm" variant="ghost" onKeyDown={noKeyRepeat} onClick={() => void (g.sessions.length > 1 ? askSignOut(g) : signOut(g.sessions))} data-testid="device-sign-out">
                    {t('settings.signOutDevice')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
        {others.length > 1 && (
          <div className="mt-3">
            <Button size="sm" variant="secondary" onKeyDown={noKeyRepeat} onClick={() => void signOutOthers()} data-testid="devices-sign-out-others">
              {t('settings.devicesSignOutOthers')}
            </Button>
          </div>
        )}
      </Section>
    </>
  )
}

/** A phone's password page under 보안·기기 (/settings/security/password): the note and the form; done, back to the
 * section. */
function PasswordPage() {
  const t = useT()
  const back = useGoBack('/settings/security')
  // no password yet (made with Google): "Set a password"
  const firstPassword = needsGoogleCheck(useMeStrict())
  return (
    <Section title={t(firstPassword ? 'settings.password.setTitle' : 'auth.changePassword')} desc={t(firstPassword ? 'settings.password.setNote' : 'settings.passwordNote')} page>
      <ChangePasswordForm onDone={() => { toast({ level: 'success', text: t(firstPassword ? 'settings.password.setDone' : 'settings.passwordChanged') }); back() }} />
    </Section>
  )
}

/** Above the memories: the AI gets only the newest that fit, and how many older ones it does not get now (QA TC-213).
 * Nothing while all are in use. */
export function MemoriesNotUsed({ use }: { use: { inUse: number; total: number } | null }) {
  const t = useT()
  if (!use || use.total <= use.inUse) return null
  return (
    <p className="mb-3 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn" role="status" data-testid="memory-not-used">
      {t('memory.notUsed', { used: use.inUse, count: use.total - use.inUse })}
    </p>
  )
}

/** a memory's correction: its queue (lib/optimistic.ts) */
const memoryKey = (id: string) => `memory:${id}:text`

/** What the AI remembers: newest first; add one, correct one in place (MemoryForm), forget one or all. A phone: rows,
 * "+" in the bar, a row opens a sheet to correct it with "Forget" (which asks first), "Forget all" a red row. */
export function Memories() {
  const t = useT()
  const locale = useLocale()
  const phone = useMediaQuery('(max-width: 767.98px)')
  const [items, setItems] = useState<Memory[] | null>(null)
  const shown = useRef(items)
  shown.current = items
  const [cursor, setCursor] = useState<string | null>(null)
  // how many the AI gets now of how many are kept (the newest that fit; the others are marked "not used", QA TC-213)
  const [use, setUse] = useState<{ inUse: number; total: number } | null>(null)
  // what the read threw, kept until a read works (components/LoadError.tsx); `failedMore`: it was "더 보기", which is
  // what reads again (not the first page, which would shorten the list)
  const [error, setError] = useState<unknown>(null)
  const failedMore = useRef(false)
  // the one form open: 'new', or the id of the memory being corrected
  const [editing, setEditing] = useState<string | null>(null)
  const load = async (more = false) => {
    failedMore.current = more
    try {
      const r = await api.call(API.listMemories, { query: { limit: 100, cursor: more ? cursor ?? undefined : undefined } })
      // a correction still on its way stays as on screen (the read may be from before it)
      const kept = (list: Memory[]) => list.map((m) => (optimisticPending(memoryKey(m.id)) ? shown.current?.find((x) => x.id === m.id) ?? m : m))
      setItems((cur) => kept(more && cur ? [...cur, ...r.items] : r.items))
      setCursor(r.nextCursor)
      if (r.inUse !== undefined && r.total !== undefined) setUse({ inUse: r.inUse, total: r.total })
      setError(null)
    } catch (e) {
      setError(e ?? new Error('failed'))
    }
  }
  useEffect(() => {
    void load()
    const off = memoryChanged.on(() => void load())
    return off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const remove = async (m: Memory) => {
    try {
      await api.call(API.deleteMemory, { params: { id: m.id } })
      setItems((cur) => cur?.filter((x) => x.id !== m.id) ?? null)
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    }
  }
  const clear = async () => {
    if (!(await confirmDialog({ title: t('memory.clearTitle'), body: t('memory.clearBody'), confirm: t('memory.clear'), danger: true }))) return
    try {
      await api.call(API.clearMemories)
      setItems([])
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    }
  }
  // the server's words go under the field (MemoryForm shows what is thrown)
  const saving = async (run: () => Promise<Memory>, done: (m: Memory) => void, said: string) => {
    let m: Memory
    try {
      m = await run()
    } catch (e) {
      throw new Error(errorText(e, locale, t('error.network')))
    }
    done(m)
    setEditing(null)
    toast({ level: 'success', text: said })
  }
  const add = (text: string) => saving(() => api.call(API.createMemory, { body: { text } }), (m) => setItems((cur) => [m, ...(cur ?? []).filter((x) => x.id !== m.id)]), t('memory.added'))
  // a correction shows at once and the form closes (lib/optimistic.ts); a refusal puts back what the server has, with
  // one toast in the server's words. "Updated" comes with the answer.
  const update = async (id: string, text: string) => {
    const was = items?.find((x) => x.id === id)
    if (!was) return
    const put = (m: Memory) => setItems((cur) => cur?.map((x) => (x.id === m.id ? m : x)) ?? null)
    setEditing(null)
    const r = await optimistic({
      key: memoryKey(id), from: was, to: { ...was, text },
      show: put,
      send: () => api.call(API.updateMemory, { params: { id }, body: { text } }),
      confirmed: (m) => m,
      settle: put,
    })
    if (r.ok && r.newest) toast({ level: 'success', text: t('memory.updated') })
  }
  const addButton = (
    <Button size="sm" onClick={() => setEditing('new')} disabled={editing === 'new'} data-testid="memory-add">
      <Plus size={14} aria-hidden /> {t('memory.add')}
    </Button>
  )
  if (phone) {
    const open = editing && editing !== 'new' ? items?.find((x) => x.id === editing) : undefined
    const forget = async (m: Memory) => {
      if (!(await confirmDialog({ title: t('memory.forgetTitle'), body: m.text, confirm: t('memory.forget'), danger: true }))) return
      setEditing(null)
      await remove(m)
    }
    return (
      <Section title={t('settings.memory')} page>
        {/* the bar's one action: add */}
        <SettingsBarAction>
          <IconButton label={t('memory.add')} className="size-11" onClick={() => setEditing('new')} data-testid="memory-add">
            <Plus size={20} />
          </IconButton>
        </SettingsBarAction>
        <p className="mb-2 text-sm text-muted">{t('memory.desc')}</p>
        <AutoMemoryRow />
        <MemoriesNotUsed use={use} />
        {!!error && <LoadError error={error} onRetry={() => load(failedMore.current)} what="settings-memory" />}
        {!items && !error && <Skeleton lines={3} />}
        {items && !items.length && <EmptyState icon={<Brain size={26} />} title={t('memory.empty')} />}
        {items && items.length > 0 && (
          <PhoneSection className="-mt-2">
            <PhoneListGroup testId="memory-list">
              {items.map((m) => (
                // the row's name is what it shows (axe: label in name); what a tap does follows for screen readers
                <PhoneListRow key={m.id} wrap testId="memory-item" onClick={() => setEditing(m.id)} chevron
                  title={<span className="block min-w-0"><span className="line-clamp-3 break-words" data-testid="memory-text">{m.text}</span><span className="mt-0.5 block text-xs text-faint">{formatDateTime(m.createdAt, locale)}{m.unused && <>{' · '}<span className="text-warn" data-testid="memory-unused">{t('memory.unused')}</span></>}</span><span className="sr-only"> · {t('memory.editLabel')}</span></span>} />
              ))}
              {cursor && <PhoneListRow title={<span className="text-accent-text">{t('common.loadMore')}</span>} onClick={() => void load(true)} testId="memory-more" />}
            </PhoneListGroup>
            {/* forgetting everything: a red row of its own (it asks first) */}
            <PhoneListGroup testId="memory-clear-group">
              <PhoneListRow title={<span className="text-danger">{t('memory.clear')}</span>} onClick={() => void clear()} testId="memory-clear" />
            </PhoneListGroup>
          </PhoneSection>
        )}
        {editing === 'new' && (
          <Modal open title={t('memory.add')} onClose={() => setEditing(null)}>
            <MemoryForm submitLabel={t('memory.add')} onSubmit={add} onCancel={() => setEditing(null)} testId="memory-form" />
          </Modal>
        )}
        {open && (
          <Modal open title={t('memory.editLabel')} onClose={() => setEditing(null)}>
            <div data-testid="memory-sheet">
              <MemoryForm initial={open.text} submitLabel={t('common.save')} onSubmit={(text) => update(open.id, text)} onCancel={() => setEditing(null)} testId="memory-form" />
              {open.sourceChatId && (
                <Link to={`/c/${open.sourceChatId}`} className="mt-3 flex min-h-11 items-center text-sm text-accent-text" data-testid="memory-source">{t('memory.source')}</Link>
              )}
              <Button variant="danger" className="mt-3 w-full" onKeyDown={noKeyRepeat} onClick={() => void forget(open)} data-testid="memory-forget">
                <Trash2 size={15} aria-hidden /> {t('memory.forget')}
              </Button>
            </div>
          </Modal>
        )}
      </Section>
    )
  }
  return (
    <Section title={t('settings.memory')} desc={t('memory.desc')} page>
      <AutoMemoryRow />
      {!!error && <LoadError error={error} onRetry={() => load(failedMore.current)} what="settings-memory" />}
      <MemoriesNotUsed use={use} />
      {!items && !error && <Skeleton lines={3} />}
      {items && (items.length > 0 || editing === 'new') && <div className="mb-3 flex justify-end">{addButton}</div>}
      {items && !items.length && editing !== 'new' && (
        <EmptyState icon={<Brain size={26} />} title={t('memory.empty')}>
          <div className="mt-3">{addButton}</div>
        </EmptyState>
      )}
      {items && (items.length > 0 || editing === 'new') && (
        <>
          {/* phones: plain rows under the section, like the devices (no frame around them) */}
          <ul className="divide-y divide-line md:rounded-xl md:border md:border-line" data-testid="memory-list">
            {editing === 'new' && (
              <li className="py-3 text-sm md:px-4" data-testid="memory-new">
                <MemoryForm submitLabel={t('memory.add')} onSubmit={add} onCancel={() => setEditing(null)} testId="memory-form" />
              </li>
            )}
            {items.map((m) => editing === m.id ? (
              <li key={m.id} className="py-3 text-sm md:px-4" data-testid="memory-item" data-editing="true">
                <MemoryForm initial={m.text} submitLabel={t('common.save')} onSubmit={(text) => update(m.id, text)} onCancel={() => setEditing(null)} testId="memory-form" />
              </li>
            ) : (
              <li key={m.id} className="group flex items-start gap-2 py-3 text-sm md:px-4" data-testid="memory-item">
                <span className="min-w-0 flex-1">
                  <span className={clsx('block break-words whitespace-pre-wrap', m.unused && 'text-muted')} data-testid="memory-text">{m.text}</span>
                  <span className="mt-0.5 block text-xs text-faint">
                    {formatDateTime(m.createdAt, locale)}
                    {m.unused && <>{' · '}<span className="text-warn" data-testid="memory-unused">{t('memory.unused')}</span></>}
                    {m.sourceChatId && (
                      <>
                        {' · '}
                        <Link to={`/c/${m.sourceChatId}`} className="text-accent-text hover:underline">
                          {t('memory.source')}
                        </Link>
                      </>
                    )}
                  </span>
                </span>
                <IconButton label={t('memory.editLabel')} onClick={() => setEditing(m.id)} data-testid="memory-edit">
                  <Pencil size={15} />
                </IconButton>
                <IconButton label={t('memory.forget')} danger onClick={() => void remove(m)} onKeyDown={noKeyRepeat} data-testid="memory-forget">
                  <Trash2 size={15} />
                </IconButton>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            {cursor && (
              <Button size="sm" onClick={() => void load(true)}>
                {t('common.loadMore')}
              </Button>
            )}
            {items.length > 0 && (
              <Button size="sm" variant="danger" onClick={clear}>
                {t('memory.clear')}
              </Button>
            )}
          </div>
        </>
      )}
    </Section>
  )
}

/** Version, license and where the source code is (AGPL-3.0 §13). */
function MyExportSection() {
  const t = useT()
  return (
    <Section title={t('settings.export')} desc={t('myExport.desc')} page>
      <MyExport />
    </Section>
  )
}

function About() {
  const t = useT()
  const info = useServerSource()
  const { version } = info
  // the phone app: its own version and build first, then the team server's, so the two are told apart (QA TC-8071)
  const app = mobileApp()
  const me = useMe()
  const [reporting, setReporting] = useState(false)
  // the desktop app's Help › Report a problem opens this page with ?report=1: the sheet opens (where reports are on) and
  // the address drops the word, so Back or a reload does not open it again
  const [params, setParams] = useSearchParams()
  const askedReport = params.get('report') === '1'
  const reportsOn = !!me?.team.problemReports
  useEffect(() => {
    if (!askedReport || !me) return
    if (reportsOn) setReporting(true)
    setParams((p) => { p.delete('report'); return p }, { replace: true })
  }, [askedReport, me, reportsOn, setParams])
  return (
    // (under the apps in one section, so its heading shows on a phone too)
    <Section title={t('settings.about')}>
      {app && <p className="text-sm" data-testid="about-app-version">{app.appBuild ? t('about.appVersionBuild', { version: app.appVersion, build: app.appBuild }) : t('about.appVersion', { version: app.appVersion })}</p>}
      {version && <p className={app ? 'mt-1 text-sm' : 'text-sm'} data-testid="about-version">{app ? t('about.serverVersion', { version }) : t('about.version', { version })}</p>}
      {/* "문제 신고" (docs/decisions/20261126-problem-reports.md): under the version line, where people look when something
          is wrong; only where this server sends reports and the team allows it (Me.team.problemReports) */}
      {me?.team.problemReports && (
        <div className="mt-3" data-testid="about-problem-report">
          <Button size="sm" variant="secondary" onClick={() => setReporting(true)} data-testid="about-problem-report-open">
            <MessageSquareWarning size={14} aria-hidden /> {t('problemReport.open')}
          </Button>
          <p className="mt-1 text-xs text-muted">{t('problemReport.rowDesc')}</p>
        </div>
      )}
      {reporting && <ProblemReportSheet onClose={() => setReporting(false)} />}
      <p className="mt-2 text-sm text-muted">{t('about.license')}</p>
      <SourceCodeLinks info={info} className="mt-3 inline-block text-sm text-accent-text underline" />
    </Section>
  )
}

function Apps() {
  const t = useT()
  const me = useMeStrict()
  // a Mac App Store or Microsoft Store build: the store updates it, so no installer here at all (lib/downloads.ts
  // offeredDownloads); the phone app knows which phone it is
  const store = storeApp()
  const kind = clientKind()
  // the device: the phone app and the desktop app say which they are; a browser, its user agent
  const os = desktop()?.platform
  const here = kind === 'mobile' ? mobileApp()?.platform ?? platform() : os ? (os === 'darwin' ? 'mac' : os === 'win32' ? 'windows' : os === 'linux' ? 'linux' : 'other') : platform()
  const client: AppClient = { kind, here, store }
  // a phone (the phone app, or a browser on an iPhone or Android phone; not a narrow window on a computer): the Mac and
  // Windows apps are for a computer, so the way to send the Apps page there, not their files and not the owner's hint
  // about the server's installers
  const phone = here === 'ios' || here === 'android'
  const [downloads, setDownloads] = useState<DownloadItem[] | null | 'none'>(null)
  useEffect(() => {
    let live = true
    // signed-in people only (the session cookie goes along); a server with no installers answers 404
    fetch('/downloads/index.json', { credentials: 'same-origin', cache: 'no-cache' })
      .then(async (r) => (r.ok ? offeredDownloads(parseDownloads(await r.json()), store) : []))
      .then((d) => live && setDownloads(d.length ? d : 'none'), () => live && setDownloads('none'))
    return () => {
      live = false
    }
  }, [])
  return (
    <>
      <TeamAddressRow address={me.team.address} />
      {phoneApps(APP_DOWNLOADS, client).rows.length > 0 && (
        <Section title={t('apps.phoneTitle')}>
          <PhoneApps links={APP_DOWNLOADS} client={client} />
        </Section>
      )}
      {phone ? (
        <PhoneSection className="-mt-6" testId="apps-computer-phone">
          <PhoneListGroup title={t('apps.desktopTitle')} footer={t('apps.sendToComputerHint')}>
            <SendToComputer address={me.team.address} />
          </PhoneListGroup>
        </PhoneSection>
      ) : (
      <Section title={t('apps.desktopTitle')} desc={t('apps.desktopDesc')}>
        <ComputerApps links={APP_DOWNLOADS} client={client} downloads={downloads} owner={me.user.role === 'owner'}
          server={downloadsSourceOf(me.server)} installHere={installGuideShown() && !isStandalone() && canInstallIn(browser())} />
      </Section>
      )}
      {/* a web browser only: the desktop app and the phone app are already apps */}
      {installGuideShown() && (
        <Section title={t('apps.installTitle')} desc={t('apps.installDesc')}>
          <InstallGuide />
        </Section>
      )}
    </>
  )
}

/** A phone's row that sends the team's Apps page to a computer: the phone's share sheet where there is one (the phone
 * app's own, share-text-v1, then the browser's: lib/share.ts; Android's WebView has no navigator.share), else the link
 * is copied (and a toast says so). Opened on the computer, the person signs in and gets the Mac or Windows app there.
 * The address is the team's (GET /api/me team.address), else this page's. */
function SendToComputer({ address }: { address: string | undefined }) {
  const t = useT()
  const { copy } = useCopy()
  const link = (() => {
    try { return `${new URL(address ?? window.location.origin).origin}/settings/about` } catch { return `${window.location.origin}/settings/about` }
  })()
  const send = async () => {
    // closed without sending: nothing more; no sheet, or one that failed: the link is copied instead
    // the row shows on phones and tablets only (by platform): any width, a phone held sideways too
    if (canShareText({ anyWidth: true }) && (await shareText(link, { url: true, title: t('apps.desktopTitle') })) !== 'failed') return
    await copy(link)
    toast({ level: 'success', text: t('apps.linkCopied') })
  }
  return <PhoneListRow icon={<Send size={16} />} title={t('apps.sendToComputer')} onClick={() => void send()} testId="apps-send-to-computer" />
}

/**
 * The team's address, for a new device (docs/AGENTS/plan/20261108-0930-first-run-one-box.md): the desktop and phone
 * apps take it in their one box. It comes from the server (GET /api/me team.address: the relay's, the public address,
 * or for a server without a relay the address it is reached at, with its port), and shows as the URL API gives it
 * (punycode). A plain http address (an office server without a certificate) shows with its http:// and says the apps
 * need https: they refuse it, a browser opens it. No address known: no row.
 */
export function TeamAddressRow({ address }: { address: string | undefined }) {
  const t = useT()
  const shown = teamAddressShown(address)
  if (!address || !shown) return null
  const origin = new URL(address).origin
  const insecure = origin.startsWith('http:')
  return (
    <div className="mb-6" data-testid="apps-team-address">
      <Row label={t('apps.teamAddress')} hint={t(insecure ? 'apps.teamAddressHttpHint' : 'apps.teamAddressHint')}>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-all font-mono text-sm text-ink" data-testid="apps-team-address-host">{shown}</span>
          <CopyButton text={origin} showLabel className="shrink-0" />
        </div>
      </Row>
    </div>
  )
}
