// Team settings: name, default language, update channel and window, retention periods, whether people may turn on
// "Allow all websites" in the desktop app's in-app browser (each team decides; the desktop app enforces it) and, under
// it, whether that also covers the AI's web reads (on by default; the server enforces it), whether
// members may add their own external-service connections (Settings > External services), whether AI reads send images
// and PDF pages to the AI (server/src/files/vision.ts), how many tool rounds one answer may take (Claude Code
// --max-turns, docs/DECISIONS.md "Tool rounds per answer"), voice input (off, OpenRouter
// with the team's key, or whisper.cpp on this server; docs/DECISIONS.md "Voice input through OpenRouter"; a saved team key
// turns it on while no provider is chosen, "Voice input on a team's own server: the key turns it on") and whether
// the AI's video and audio reads turn sound into text ("AI reads video and audio"), and the team
// logo (the top of the computer's rail; the tab and app icons stay the product's; shared/src/team-icon.ts), the
// company profile every chat's AI is told (components/onboarding/CompanyProfileCard.tsx), the dev environment
// (DevEnvTeam.tsx, hidden when the server has it off), and whether a room's change card may offer "이 방에서는 항상 허용"
// (roomAlwaysAllow, docs/DECISIONS.md "대화방에서 새 파일은 미리 허용"), whether members make team projects (projectCreators,
// docs/DECISIONS.md "Projects live only in projects/"). Sign in with Google has its own page, Admin › Sign-in methods
// (SignInMethods.tsx). The owner hands the role over from Admin › Members'
// "…" (팀장 넘기기, components/handover/HandoverDialog.tsx). After the form, the team's AI settings (AI defaults, who picks the engine, members' own AI
// accounts, usage limits; TeamAiSettings.tsx, #ai and #ai-limits) and the file list (FileList.tsx, #file-list), which
// save on their own. The OpenRouter key is
// sealed in the browser (lib/seal.ts), asks for the password again, and is never shown again (only its last 4 characters).
// On a phone (below 768 px) the page is a list of its groups, each its own page at /admin/settings/<group>
// (teamSettingsGroups.ts); this one component draws the list and every group, so the form's draft stays while they
// change, and it keeps a phone's unsaved changes when Team settings is left.
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ExternalLink, Globe, Loader2, RotateCcw, Upload } from 'lucide-react'
import { teamIconUrl, TEAM_ICON_TYPES, WEB_ALLOW_ALL_RISK } from '@mycel/shared'
import { ANSWER_STEP_LIMIT_MAX, ANSWER_STEP_LIMIT_MIN, DEFAULT_ANSWER_STEP_LIMIT, DEFAULT_SPEECH_MODEL, SPEECH_MODEL_SUGGESTIONS, mediaTranscriptsDefault, mediaTranscriptsOffSmall, TeamSettings, type SpeechHost, type SpeechProvider, DEFAULT_DECK_TIER } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { watchSiteRun } from '../../lib/teamIconSiteRun'
import { canSeal, sealSecret } from '../../lib/seal'
import { LOCALES, useLocale, useT } from '../../i18n'
import { isOwner, useMeStrict, useSession } from '../../store/session'
import { capTeamName } from '../../lib/teamName'
import { toast } from '../../store/ui'
import { Button, confirmDialog, Field, inputCls, Switch, useMediaQuery } from '../../components/ui'
import { LanguageSelect } from '../../components/LanguageSelect'
import { PhoneListGroup, PhoneListRow } from '../../components/phone/PhoneList'
import { PhonePickSheet, useDevicePick } from '../../components/DevicePick'
import { PhoneChoiceRow, phoneNumberCls } from '../../components/phone/PhoneChoice'
import { AdminPageHeader, BarTitleProvider, FlatCardsProvider, Loadable, ReauthInput, SettingRow, SettingsSection, useAction, useLoad, useReauth } from './common'
import { safeHash, teamSettingsGroup, teamSettingsGroups } from './teamSettingsGroups'
import { changesOf, keepChanges, takeChanges, useDraftOwner } from '../../lib/keptDraft'
import { legacyWindow } from '../../lib/officeUpdate'
import { PhoneTimeZoneRow, TimeZoneSelect } from '../../components/settings/TimeZoneField'
import { checkIconFile } from '../../lib/team-icon'
import CompanyProfileCard from '../../components/onboarding/CompanyProfileCard'
import { DevEnvTeamCard } from './DevEnvTeam'
import TeamAiSettings, { preloadTeamAi } from './TeamAiSettings'
import FileListSettings from './FileList'

export default function TeamSettingsPage() {
  const t = useT()
  // folder sharing open: the members switch names folders too
  const me = useMeStrict()
  // a hosted server's team name is at most 60 code points (capTeamName; no maxLength, which counts UTF-16 units), the hosting service's limit; a self-installed one's is 100 (QA TC-5921)
  const hosted = me.server.deployment === 'hosted'
  const signedIn = useSession((s) => s.signedIn)
  const act = useAction()
  const navigate = useNavigate()
  const { hash } = useLocation()
  // a phone: the list of the groups (no `sub`) or one group's page (teamSettingsGroups.ts); a computer: the one page
  const phone = useMediaQuery('(max-width: 767.98px)')
  const sub = useParams().sub
  const group = phone ? teamSettingsGroup(sub, me.server.devEnv) : undefined
  const list = phone && !group
  const shows = (id: string) => !phone || group?.id === id
  const state = useLoad(() => api.call(API.settings))
  // a computer shows the AI groups below once the settings are in: their reads start now, beside this one
  useEffect(() => { if (!phone) preloadTeamAi() }, [phone])
  // an office Mac only: what runs while the update window is empty (UpdateWindowField); no other server is asked
  const office = useLoad(async () => (me.server.features?.officeUpdate ? api.call(API.officeUpdateStatus) : null))
  const [f, setF] = useState<TeamSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const who = useDraftOwner()
  // the form starts from the loaded settings once, with a phone's unsaved changes from the last visit laid over them
  // (lib/keptDraft.ts: the save bar comes back with them); saves keep it (a key save must not throw away other drafts)
  useEffect(() => {
    if (!state.data) return
    setF((x) => x ?? takeChanges('team-settings', who, state.data!) ?? state.data)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data])
  const latest = useRef({ f, saved: state.data, phone, who })
  latest.current = { f, saved: state.data, phone, who }
  useEffect(() => () => {
    const { f, saved, phone, who } = latest.current
    // left before the settings loaded: what was kept stays kept
    if (phone && f && saved) keepChanges('team-settings', who, saved, f)
  }, [])
  const num = (k: keyof TeamSettings, min: number, max: number) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => (x ? { ...x, [k]: Math.max(min, Math.min(max, Math.floor(Number(e.target.value) || min))) } : x))
  const windowOk = TeamSettings.shape.updateWindow.safeParse(f?.updateWindow).success
  const save = async () => {
    if (!f || !state.data || !windowOk) return
    setBusy(true)
    const g = { ...f, speechModel: f.speechModel || DEFAULT_SPEECH_MODEL }
    const changed = changesOf(g, state.data)
    const r = await act(() => api.call(API.updateSettings, { body: changed }), t('common.saved'))
    setBusy(false)
    if (r) { state.setData(r); setF(r) }
    if (r && ('updateWindow' in changed || 'timeZone' in changed)) void office.reload()
    // people who follow the team default (maybe this admin) now see the new language: refresh the own view at once,
    // and the chat retention that the chat delete, chat trash and member delete dialogs name (read from /api/me)
    if (r && (changed.defaultLocale || changed.speechProvider || changed.chatTrashRetentionDays !== undefined || changed.trashRetentionDays !== undefined || changed.projectCreators !== undefined || changed.teamChat !== undefined)) await api.call(API.me).then(signedIn, () => {})
  }
  // what is not saved yet (text fields and switches alike), and what blocks Save: the save bar says both
  // (by value: a key save reads the settings again, and a list such as recommendedTools comes back as a new array)
  const unsaved = !!f && !!state.data && Object.keys(changesOf(f, state.data)).length > 0
  const nameOk = !!f?.teamName.trim()
  const fix = !windowOk ? 'window' : !nameOk ? 'name' : null
  // "Go to the field" from another group: General opens, then the field gets the focus
  const fixing = useRef(false)
  const showFix = () => {
    const el = document.querySelector<HTMLElement>(fix === 'window' ? '[data-team-field="update-window"]' : '[data-team-field="name"]')
    el?.scrollIntoView({ block: 'center' })
    el?.focus({ preventScroll: true })
  }
  // both fields are in General: on a phone elsewhere, that page opens first
  const goToFix = () => {
    if (!phone || group?.id === 'general') return showFix()
    fixing.current = true
    navigate('/admin/settings/general')
  }
  useEffect(() => {
    if (!fixing.current) return
    fixing.current = false
    if (group?.id === 'general') showFix()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group?.id])
  // a link to a part of the page (#speech, #ts-time, #company-profile; #ai and #ai-limits bring their own group in):
  // that part into view, on a computer's one page and on a phone's group. The parts above it load their own data and
  // grow, and a part may come late (the dev environment): it is put in view again while it moves, for up to 2 s, until
  // the person scrolls
  const page = useRef<HTMLDivElement>(null)
  const loaded = !!f
  useEffect(() => {
    const id = safeHash(hash)
    if (!id || id === 'ai' || id === 'ai-limits' || !loaded) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let last: number | null = null
    const start = Date.now()
    const stop = () => clearTimeout(timer)
    const tick = () => {
      const el = document.getElementById(id)
      if (el && page.current?.contains(el)) {
        const top = el.getBoundingClientRect().top
        if (top !== last) {
          el.scrollIntoView({ block: 'start' })
          last = el.getBoundingClientRect().top
        }
      }
      if (Date.now() - start < 2000) timer = setTimeout(tick, 100)
    }
    tick()
    const opts = { passive: true } as const
    for (const e of ['wheel', 'touchstart', 'keydown'] as const) window.addEventListener(e, stop, opts)
    return () => {
      stop()
      for (const e of ['wheel', 'touchstart', 'keydown'] as const) window.removeEventListener(e, stop)
    }
  }, [hash, loaded, group?.id])
  const owner = isOwner(me)
  // one Save for the whole form, switches too, in a bar that shows only while something is not saved (or a field needs
  // a fix, with a button that goes to it). It stays at the bottom of the screen. The logo and the voice input key save
  // at once, on their own buttons. A phone: on the list and on the groups that hold the form's fields (the others
  // save on their own)
  const saveBar = (unsaved || fix) && (!group || group.form) && (
    <div className="sticky bottom-3 z-10 mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface px-4 py-2.5 shadow-lg" data-testid="team-settings-savebar">
      <p className="min-w-0 flex-1 text-sm" role="status">
        {fix ? (
          <span className="text-danger">
            {t('adminux.settings.needsFix')}{' '}
            <button type="button" className="font-medium underline" onClick={goToFix} data-testid="team-settings-go-fix">
              {t('adminux.settings.goToField')}
            </button>
          </span>
        ) : (
          <span className="text-muted">{t('teamSettings.unsaved')}</span>
        )}
      </p>
      <Button variant="ghost" disabled={busy} onClick={() => setF(state.data)} data-testid="team-settings-cancel">
        {t('common.cancel')}
      </Button>
      <Button variant="primary" busy={busy} disabled={!!fix} onClick={save}>
        {t('common.save')}
      </Button>
    </div>
  )
  if (list)
    return (
      <>
        <AdminPageHeader title={t('admin.settings')} />
        {/* the page's groups, each its own page; the list reaches the screen's edges like Admin's */}
        <div className="-mx-4 -mt-4" data-testid="team-settings-list">
          <PhoneListGroup>
            {teamSettingsGroups(me.server.devEnv).map((g) => (
              <PhoneListRow key={g.id} icon={<g.icon size={16} />} title={t(g.label)} to={`/admin/settings/${g.id}`} testId={`team-settings-row-${g.id}`} />
            ))}
          </PhoneListGroup>
        </div>
        {saveBar}
      </>
    )
  return (
    <FlatCardsProvider value>
      <BarTitleProvider value={group ? t(group.label) : null}>
        {/* a phone's group says its name in the bar; its first section keeps it for screen readers (BarTitle), or
            the page does when no section has that name */}
        {!group ? <AdminPageHeader title={t('admin.settings')} /> : group.heading && <h2 className="sr-only">{t(group.label)}</h2>}
        <div ref={page} className="max-w-3xl" data-testid="team-settings" data-group={group?.id}>
          {(!group || group.form) && (
            <Loadable state={state} skeleton={<FormSkeleton sections={[
              ...(shows('general') ? [{ title: t('teamSettings.section.general'), rows: 3 }, { title: t('teamSettings.section.time'), rows: 2 }] : []),
              ...(shows('data') ? [{ title: t('teamSettings.section.data'), rows: 4 }] : []),
              ...(shows('members') ? [{ title: t('teamSettings.section.ai'), rows: 6 }] : []),
              ...(shows('voice') ? [{ title: t('speech.title'), rows: 2 }] : []),
            ]} />}>
              {() =>
                f && (
                  <>
                    {shows('general') && (
                      <>
                        <SettingsSection title={t('teamSettings.section.general')} id="ts-general" testId="team-settings-general">
                          <SettingRow id="ts-name" title={t('setup.teamName')} desc={owner ? t('teamSettings.row.nameDesc') : t('teamSettings.nameOwnerOnly')}
                            control={<input id="ts-name" aria-describedby="ts-name-desc" className={clsx(inputCls, 'md:w-64')} data-team-field="name" value={f.teamName} disabled={!owner} onChange={(e) => setF({ ...f, teamName: hosted ? capTeamName(e.target.value) : e.target.value })} maxLength={hosted ? undefined : 100} />} />
                          {/* a phone: "Team default language   한국어 ›", the languages in a sheet (QA TC-378) */}
                          {phone ? (
                            <PhoneChoiceRow title={t('teamSettings.defaultLocale')} desc={t('teamSettings.defaultLocaleHint')} value={f.defaultLocale}
                              options={LOCALES.map((l) => ({ value: l.id, label: l.label }))} onChange={(v) => setF({ ...f, defaultLocale: v })} testId="team-default-locale" />
                          ) : <SettingRow id="ts-locale" title={t('teamSettings.defaultLocale')} desc={t('teamSettings.defaultLocaleHint')}
                            control={
                              <LanguageSelect id="ts-locale" describedBy="ts-locale-desc" className="md:w-64" value={f.defaultLocale} onChange={(v) => setF({ ...f, defaultLocale: v })} testId="team-default-locale" />
                            } />}
                          <TeamIconRow />
                          {/* the team's chat (docs/decisions/20261213-team-chat-switch.md): off hides general rooms and DMs in
                              every app and the server refuses them (`off`; a team the 12-09 default set to `hidden` shows ON, its rooms only
                              tucked away); a project's own room stays; nothing is deleted. The
                              setup steps' invite step asks the same (TeamChatQuestion.tsx) */}
                          <SwitchRow id="ts-team-chat" testId="team-chat" value={f.teamChat !== 'off'} onChange={(v) => setF({ ...f, teamChat: v ? 'shown' : 'off' })} title={t('teamSettings.teamChat')} desc={t('teamSettings.row.teamChatDesc')} />
                        </SettingsSection>
                        <SettingsSection title={t('teamSettings.section.time')} id="ts-time" testId="team-settings-time">
                          {phone ? (
                            <PhoneTimeZoneRow value={f.timeZone} onChange={(v) => setF({ ...f, timeZone: v })} />
                          ) : <SettingRow id="ts-time-zone" title={t('teamSettings.timeZone')} desc={t('teamSettings.row.timeZoneDesc')} more={t('teamSettings.timeZoneHint')}
                            control={<TimeZoneSelect id="ts-time-zone" describedBy="ts-time-zone-desc" value={f.timeZone} onChange={(v) => setF({ ...f, timeZone: v })} />} />}
                          {/* the update window drives every automatic update of this server: the app's own (Linux), the root
                              update timer (mycel-ctl) and an office Mac's update agent, in the team time zone. A hosted server
                              is updated by its control plane, so it has none. (No channel here: the channel is the
                              installation's own, server.json on Linux and `teamax update channel` on an office Mac; update
                              audit O1.) */}
                          {me.server.features?.selfUpdate !== false && (
                            <UpdateWindowField value={f.updateWindow} ok={windowOk} legacy={legacyWindow(office.data, state.data?.updateWindow)} onChange={(v) => setF({ ...f, updateWindow: v })} />
                          )}
                        </SettingsSection>
                      </>
                    )}
                    {shows('data') && (
                      <SettingsSection title={t('teamSettings.section.data')} id="ts-data" testId="team-settings-data">
                        <DaysRow id="ts-audit" title={t('teamSettings.row.audit')} desc={t('teamSettings.row.auditDesc')} value={f.auditRetentionDays} min={7} max={3650} ownerOnly={!owner} onChange={num('auditRetentionDays', 7, 3650)} />
                        <DaysRow id="ts-history" title={t('teamSettings.row.history')} desc={t('teamSettings.row.historyDesc')} value={f.fileHistoryRetentionDays} min={1} max={3650} ownerOnly={!owner} onChange={num('fileHistoryRetentionDays', 1, 3650)} />
                        <DaysRow id="ts-trash" title={t('teamSettings.row.trash')} desc={t('teamSettings.row.trashDesc')} value={f.trashRetentionDays} min={1} max={365} ownerOnly={!owner} onChange={num('trashRetentionDays', 1, 365)} />
                        <DaysRow id="ts-chat-trash" title={t('teamSettings.row.chatTrash')} desc={t('teamSettings.row.chatTrashDesc')} value={f.chatTrashRetentionDays} min={1} max={365} ownerOnly={!owner} onChange={num('chatTrashRetentionDays', 1, 365)} />
                      </SettingsSection>
                    )}
                    {shows('members') && (
                      <SettingsSection title={t('teamSettings.section.ai')} id="ts-ai" testId="team-settings-ai">
                        <BrowserPolicySwitch value={f.browserAllowAll} onChange={(v) => setF({ ...f, browserAllowAll: v })} />
                        <WebAllowAllSwitch value={f.webAllowAll} parentOn={f.browserAllowAll} onChange={(v) => setF({ ...f, webAllowAll: v })} />
                        <PersonalIntegrationsSwitch value={f.personalIntegrations} onChange={(v) => setF({ ...f, personalIntegrations: v })} />
                        <LocalAppsSwitch value={f.localApps !== false} onChange={(v) => setF({ ...f, localApps: v })} />
                        <AiVisionSwitch value={f.aiVision} onChange={(v) => setF({ ...f, aiVision: v })} />
                        <AiSubagentsSwitch value={f.aiSubagents} onChange={(v) => setF({ ...f, aiSubagents: v })} />
                        <SwitchRow id="ts-room-always" testId="team-room-always" value={f.roomAlwaysAllow} onChange={(v) => setF({ ...f, roomAlwaysAllow: v })} title={t('teamSettings.roomAlways')} desc={t('teamSettings.row.roomAlwaysDesc')} />
                        {/* auto mode (docs/decisions/20261125-auto-mode.md): off by default; with "Always allow" off it is off too */}
                        <AutoModeField value={f.autoMode ?? 'off'} alwaysOn={f.roomAlwaysAllow} onChange={(v) => setF((x) => (x ? { ...x, autoMode: v } : x))} />
                        {/* email into rooms (plan docs/AGENTS/plan/20261123-0421-room-email.md): off until an owner or admin turns it on;
                            an older server leaves the field out (off) */}
                        <SwitchRow id="ts-room-email" testId="team-room-email" value={f.roomEmail === true} onChange={(v) => setF({ ...f, roomEmail: v })} title={t('teamSettings.roomEmail')} desc={t('teamSettings.row.roomEmailDesc')} />
                        {/* problem reports to the <app> team (docs/decisions/20261126-problem-reports.md): on by default, shown only
                            where this server can send them; a self-installed server says they leave it */}
                        {me.server.problemReports && (
                          <SwitchRow id="ts-problem-reports" testId="team-problem-reports" value={f.problemReports !== false} onChange={(v) => setF({ ...f, problemReports: v })} title={t('teamSettings.problemReports')}
                            desc={me.server.problemReports === 'self' ? `${t('teamSettings.row.problemReportsDesc')} ${t('teamSettings.row.problemReportsSelf')}` : t('teamSettings.row.problemReportsDesc')} />
                        )}
                        {/* who makes team projects (docs/DECISIONS.md "Projects live only in projects/"): members by default */}
                        <SwitchRow id="ts-project-creators" testId="team-project-creators" value={f.projectCreators !== 'admins'} onChange={(v) => setF({ ...f, projectCreators: v ? 'members' : 'admins' })} title={t('teamSettings.projectCreators')} desc={t('teamSettings.row.projectCreatorsDesc')} />
                        {/* a member shares a file of theirs with chosen people (QA TC-3093): on by default; the owner may remove
                            every file share at once */}
                        <SwitchRow id="ts-member-file-shares" testId="team-member-file-shares" value={f.memberFileShares} onChange={(v) => setF({ ...f, memberFileShares: v })} title={t('teamSettings.memberFileFolderShares')} desc={t('teamSettings.row.memberFileFolderSharesDesc')} />
                        {owner && <RemoveFileShares />}
                        {/* Home's "what my group often asks" (docs/DECISIONS.md "Home: what my group often asks"): on by default */}
                        <SwitchRow id="ts-often-asked" testId="team-often-asked" value={f.oftenAsked} onChange={(v) => setF({ ...f, oftenAsked: v })} title={t('teamSettings.oftenAsked')} desc={t('teamSettings.row.oftenAskedDesc')} />
                        <AnswerStepLimitField value={f.answerStepLimit} onChange={(v) => setF((x) => (x ? { ...x, answerStepLimit: v } : x))} />
                        <DeckTierField value={f.introDeckTier} onChange={(v) => setF((x) => (x ? { ...x, introDeckTier: v } : x))} />
                      </SettingsSection>
                    )}
                    {shows('voice') && (
                      <SpeechSection provider={f.speechProvider} model={f.speechModel} transcripts={f.aiMediaTranscripts} saved={state.data!} onChange={(p) => setF({ ...f, ...p })}
                        onSaved={(r) => { state.setData(r); setF((x) => (x && x.speechProvider !== r.speechProvider ? { ...x, speechProvider: r.speechProvider, aiMediaTranscripts: r.aiMediaTranscripts } : x)) }} />
                    )}
                    {saveBar}
                  </>
                )
              }
            </Loadable>
          )}
          {/* the team's AI: defaults, who picks the engine, members' own accounts, usage limits (were AI providers' second
              tab). After the form has loaded, so a link to #ai or #ai-limits lands where the page will stay; a phone
              shows them as two groups of their own (no form above them) */}
          {!phone && state.data && <TeamAiSettings />}
          {group?.id === 'ai' && <TeamAiSettings part="engine" />}
          {group?.id === 'limits' && <TeamAiSettings part="limits" />}
          {/* the file list the AI greps first (server/src/file-list/): saves on its own, like the AI groups */}
          {(phone ? group?.id === 'file-list' : !!state.data) && <FileListSettings />}
          {/* what every team chat's AI is told about the company (docs/DECISIONS.md "D — Company profile") */}
          {/* a computer: under the form once it is in, so the page does not open on this card alone above grey bars (QA 12-03) */}
          {shows('company') && (phone || !!state.data) && <CompanyProfileCard />}
          {shows('dev-env') && (phone || !!state.data) && <DevEnvTeamCard />}
        </div>
      </BarTitleProvider>
    </FlatCardsProvider>
  )
}

/** The form while its settings load: the sections it will have, by name, with grey rows where their fields go, so the
 * first paint is the page's own outline, not bars under a lone card (QA 12-03 gap-skeleton). */
export function FormSkeleton({ sections }: { sections: { title: string; rows: number }[] }) {
  return (
    <div data-testid="team-settings-loading">
      {sections.map((s) => (
        <SettingsSection key={s.title} title={s.title}>
          <div className="space-y-5 py-3" aria-hidden>
            {Array.from({ length: s.rows }, (_, i) => (
              <div key={i} className="flex items-center gap-6">
                <div className="h-4 flex-1 animate-pulse rounded bg-subtle" style={{ maxWidth: `${40 - ((i * 7) % 15)}%` }} />
                <div className="ml-auto h-8 w-64 max-w-[45%] animate-pulse rounded-lg bg-subtle" />
              </div>
            ))}
          </div>
        </SettingsSection>
      ))}
    </div>
  )
}

/** A retention period: a small number field with "days" after it. Only the owner changes one (the server refuses an
 * admin: a shorter period makes the nightly sweep erase the audit log or old file versions); an admin sees it read-only.
 * A phone: no ⌃⌄ arrows, the number keyboard, the field and "days" at the row's end (phone/PhoneChoice.tsx). */
function DaysRow({ id, title, desc, value, min, max, ownerOnly, onChange }: { id: string; title: string; desc: string; value: number; min: number; max: number; ownerOnly: boolean; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void }) {
  const t = useT()
  return (
    <SettingRow id={id} title={title} desc={ownerOnly ? `${desc} ${t('teamSettings.ownerOnlyField')}` : desc} inline
      control={
        <span className="inline-flex items-center gap-2">
          <input id={id} aria-describedby={`${id}-desc`} className={clsx(inputCls, 'text-right tabular-nums', phoneNumberCls)} style={{ width: '6.5rem' }} type="number" inputMode="numeric" min={min} max={max} value={value} disabled={ownerOnly} onChange={onChange} data-testid={`${id}-days`} />
          <span className="text-sm text-muted">{t('teamSettings.days')}</span>
        </span>
      } />
  )
}

/**
 * The team logo: shown only inside the page, at the top of the computer's rail above the team name and in the
 * phone's 나 list. The browser tab, bookmarks, the home-screen and installed app's icons stay
 * the product's (docs/DECISIONS.md "Team logo as the tab icon", changed 2026-11-07). Uploaded at once when chosen (PNG,
 * JPEG or WebP; checked here first, the server checks again), removed back to the default mark. A row with the logo
 * now and its buttons; behind "Show previews", the logo beside the team name in the light and the dark look.
 */
export function TeamIconRow() {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const refreshMe = useSession((s) => s.refreshMe)
  const version = me.team.iconVersion ?? null
  const [busy, setBusy] = useState<'upload' | 'remove' | 'site' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [previews, setPreviews] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // "Get from the website": only when the saved company profile has a website (the server reads that one, never an
  // address from here: docs/decisions/20261128-team-icon-from-site.md)
  const [website, setWebsite] = useState(false)
  useEffect(() => {
    let live = true
    api.call(API.getCompanyProfile).then((r) => { if (live) setWebsite(!!r.profile?.website?.trim()) }, () => {})
    return () => { live = false }
  }, [])
  // with the team's AI the press answers at once and the logo lands a little later (lib/teamIconSiteRun.ts): the button
  // stays busy with one line under it until then
  const [checking, setChecking] = useState(false)
  const stopWatch = useRef<(() => void) | null>(null)
  // `resumed`: a run found when the screen opened (maybe the onboarding press's, whose own toast says it): no toast here
  const watch = (resumed = false) => {
    stopWatch.current?.()
    setBusy('site')
    stopWatch.current = watchSiteRun({
      now: resumed,
      onSet: () => { void refreshMe(); if (!resumed) toast({ level: 'success', text: t('teamIcon.fromSiteDone') }) },
      onNone: (message) => setError(message),
      onEnd: () => { setChecking(false); setBusy(null) },
    })
  }
  // a run still going when the screen opens again (pressed here, left, back): the same line until it ends
  useEffect(() => {
    let live = true
    api.call(API.teamIconSiteRun).then((r) => { if (live && r.status === 'running') { setChecking(true); watch(true) } }, () => {})
    return () => { live = false; stopWatch.current?.() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const fromSite = async () => {
    setError(null)
    setBusy('site')
    let pending = false
    try {
      const r = await api.call(API.teamIconFromSite)
      if ('pending' in r) {
        pending = true
        setChecking(true)
        watch()
        return
      }
      await refreshMe()
      toast({ level: 'success', text: t('teamIcon.fromSiteDone') })
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      if (!pending) setBusy(null)
    }
  }
  // a phone: where the logo shows, in a phone's words (the previews are a computer's)
  const phone = useMediaQuery('(max-width: 767.98px)')

  const upload = async (file: File) => {
    setError(null)
    const ok = await checkIconFile(file)
    if (!ok.ok) return setError(t(`teamIcon.problem.${ok.problem}`))
    setBusy('upload')
    try {
      await api.call(API.putTeamIcon, { query: { type: ok.type }, body: file })
      await refreshMe()
      toast({ level: 'success', text: t('teamIcon.saved') })
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(null)
    }
  }
  // a phone: the upload row opens our sheet's device rows (components/DevicePick.tsx), never iOS's raw menu
  const device = useDevicePick({ onFiles: (f) => { if (f[0]) void upload(f[0]) }, accept: TEAM_ICON_TYPES.join(','), camera: false, testIds: 'team-icon', off: busy !== null })
  const [sheet, setSheet] = useState(0)
  const remove = async () => {
    if (!(await confirmDialog({ title: t('teamIcon.removeTitle'), body: t('teamIcon.removeBody'), confirm: t('teamIcon.removeConfirm'), danger: true }))) return
    setError(null)
    setBusy('remove')
    try {
      await api.call(API.deleteTeamIcon)
      await refreshMe()
      toast({ level: 'success', text: t('teamIcon.removed') })
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(null)
    }
  }

  // what the rail shows (components/TeamMenu.tsx): the logo, else the product's mark
  const logoSrc = version ? teamIconUrl(version) : '/favicon.svg'
  const spinner = <Loader2 size={16} className="shrink-0 animate-spin text-muted" aria-hidden />
  const fileInput = (
    <input
      ref={input}
      type="file"
      accept={TEAM_ICON_TYPES.join(',')}
      hidden
      data-testid="team-icon-input"
      onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void upload(file)
      }}
    />
  )
  return (
    <div data-testid="team-icon" data-version={version ?? ''}>
      <SettingRow heading title={t('teamIcon.title')}
        desc={<>{t(phone ? 'teamIcon.descPhone' : 'teamIcon.desc')} <span data-testid="team-icon-status">{version ? t('teamIcon.custom') : t('teamIcon.default')}</span></>}
        more={t('teamIcon.hint')}
        control={phone ? (
          // a phone (QA TC-382): list rows across the screen, as in Settings, not small buttons beside the logo: the
          // upload icon, the words and the logo now on the right; "back to the default" a row under it
          <>
            <ul className="-mx-4 flex-1 border-y border-line" data-testid="team-icon-rows">
              <PhoneListRow icon={<Upload size={16} />} title={version ? t('teamIcon.replace') : t('teamIcon.upload')} onClick={() => setSheet((n) => n + 1)} disabled={busy !== null} testId="team-icon-upload"
                end={busy === 'upload' ? spinner : <img src={logoSrc} alt="" width={32} height={32} className="size-8 shrink-0 rounded-lg border border-line object-cover" />} />
              {website && <PhoneListRow icon={<Globe size={16} />} title={t('teamIcon.fromSite')} onClick={() => void fromSite()} disabled={busy !== null} testId="team-icon-from-site" end={busy === 'site' ? spinner : undefined} />}
              {version && <PhoneListRow icon={<RotateCcw size={16} />} title={t('teamIcon.remove')} onClick={() => void remove()} disabled={busy !== null} testId="team-icon-remove" end={busy === 'remove' ? spinner : undefined} />}
            </ul>
            {fileInput}
            <PhonePickSheet pick={device} heading={t('teamIcon.title')} request={sheet} focusBack={() => document.querySelector<HTMLElement>('[data-testid="team-icon-upload"]')?.focus()} testId="team-icon-sheet" />
          </>
        ) : (
          <span className="inline-flex flex-wrap items-center gap-2">
            <img src={logoSrc} alt="" width={36} height={36} className="h-9 w-9 rounded-lg border border-line object-cover" />
            <Button size="sm" busy={busy === 'upload'} disabled={busy !== null} onClick={() => input.current?.click()} data-testid="team-icon-upload">
              <Upload size={14} aria-hidden /> {version ? t('teamIcon.replace') : t('teamIcon.upload')}
            </Button>
            {website && (
              <Button size="sm" busy={busy === 'site'} disabled={busy !== null} onClick={() => void fromSite()} data-testid="team-icon-from-site">
                <Globe size={14} aria-hidden /> {t('teamIcon.fromSite')}
              </Button>
            )}
            {version && (
              <Button size="sm" variant="ghost" busy={busy === 'remove'} disabled={busy !== null} onClick={() => void remove()} data-testid="team-icon-remove">
                <RotateCcw size={14} aria-hidden /> {t('teamIcon.remove')}
              </Button>
            )}
            {fileInput}
          </span>
        )}
        below={
          <>
            {checking && (
              <p role="status" className="mt-2 text-sm text-muted" data-testid="team-icon-checking">
                {t('teamIcon.aiChecking')}
              </p>
            )}
            {error && (
              <p role="alert" className="mt-2 text-sm text-danger" data-testid="team-icon-error">
                {error}
              </p>
            )}
            {!phone && <button type="button" aria-expanded={previews} className="mt-2 text-sm font-medium text-muted underline-offset-2 hover:text-ink hover:underline max-md:min-h-11" onClick={() => setPreviews(!previews)} data-testid="team-icon-previews">
              {previews ? t('teamIcon.hidePreviews') : t('teamIcon.showPreviews')}
            </button>}
            <div hidden={!previews || phone} className="mt-3 grid max-w-md grid-cols-2 gap-3">
              {/* the logo as it is drawn (20 px, cropped square, beside the team name) on the
                  background and text colour of each look (theme.edition.css --c-subtle, --c-ink, --c-line) */}
              {(['light', 'dark'] as const).map((scheme) => (
                <figure key={scheme} className="m-0 min-w-0" data-testid={`team-icon-preview-${scheme}`}>
                  <div className={clsx('flex items-center gap-2 rounded-xl border px-3.5 py-3 text-sm font-semibold tracking-tight', scheme === 'light' ? 'border-[#e9e3d8] bg-[#f6f2ea] text-[#14110f]' : 'border-[#2c2723] bg-[#1d1916] text-[#f6f2ea]')}>
                    <img src={logoSrc} alt="" width={20} height={20} className="size-5 shrink-0 rounded-md object-cover" data-testid="team-icon-preview-logo" />
                    <span className="truncate">{me.team.name}</span>
                  </div>
                  <figcaption className="mt-1 text-xs text-muted">{t(scheme === 'light' ? 'teamIcon.light' : 'teamIcon.dark')}</figcaption>
                </figure>
              ))}
            </div>
          </>
        } />
    </div>
  )
}

/** "Automatic update window". `legacy`: an office Mac runs a time set with an older `teamax update time` while this field
 * is empty (lib/officeUpdate.ts legacyWindow). It is told, as the placeholder and in the row's line, and never put into
 * the field: saving would turn it into a team setting nobody chose. */
export function UpdateWindowField({ value, ok, legacy, onChange }: { value: string | null; ok: boolean; legacy: { window: string; zone: string } | null; onChange: (v: string | null) => void }) {
  const t = useT()
  const phone = useMediaQuery('(max-width: 767.98px)')
  if (phone) return <UpdateWindowTimes value={value} ok={ok} legacy={legacy} onChange={onChange} />
  return (
    <SettingRow id="ts-update-window" title={t('teamSettings.updateWindow')}
      desc={legacy ? t('teamSettings.updateWindowLegacy', legacy) : t('teamSettings.row.updateWindowDesc')}
      more={legacy ? undefined : t('teamSettings.updateWindowHint')}
      below={ok ? null : <p id="ts-update-window-error" role="alert" className="mt-1.5 text-xs text-danger">{t('teamSettings.updateWindowBad')}</p>}
      control={
        <input id="ts-update-window" aria-describedby={ok ? 'ts-update-window-desc' : 'ts-update-window-error'} aria-invalid={ok ? undefined : true}
          className={clsx(inputCls, 'md:w-64', !ok && 'border-danger focus:border-danger focus:ring-danger')} data-team-field="update-window" placeholder={legacy?.window ?? '02:00-05:00'} value={value ?? ''} onChange={(e) => onChange(e.target.value.trim() || null)} />
      } />
  )
}

/** A phone's update window: two time pickers (the phone's own wheel), start and end, instead of typing "02:00-05:00".
 * The window changes once both are set, or both are cleared (the default); one alone waits for the other. */
function UpdateWindowTimes({ value, ok, legacy, onChange }: { value: string | null; ok: boolean; legacy: { window: string; zone: string } | null; onChange: (v: string | null) => void }) {
  const t = useT()
  const parse = (v: string | null) => {
    const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(v ?? '')
    return m ? { from: m[1]!, to: m[2]! } : { from: '', to: '' }
  }
  const [times, setTimes] = useState(() => parse(value))
  // a draft put back or saved elsewhere: the pickers follow it
  useEffect(() => { if (value !== `${times.from}-${times.to}` && (value !== null || times.from || times.to)) setTimes(parse(value)) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (next: { from: string; to: string }) => {
    setTimes(next)
    if (next.from && next.to) onChange(`${next.from}-${next.to}`)
    else if (!next.from && !next.to) onChange(null)
  }
  const field = (which: 'from' | 'to') => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
      {t(which === 'from' ? 'teamSettings.updateWindowFrom' : 'teamSettings.updateWindowTo')}
      <input type="time" className={clsx(inputCls, 'min-h-11', !ok && 'border-danger')} value={times[which]} placeholder={legacy?.window.split('-')[which === 'from' ? 0 : 1]}
        onChange={(e) => set({ ...times, [which]: e.target.value })} data-testid={`update-window-${which}`} />
    </label>
  )
  return (
    <SettingRow id="ts-update-window" heading title={t('teamSettings.updateWindow')}
      desc={legacy ? t('teamSettings.updateWindowLegacy', legacy) : t('teamSettings.updateWindowPhone')}
      below={ok ? null : <p id="ts-update-window-error" role="alert" className="mt-1.5 text-xs text-danger">{t('teamSettings.updateWindowBad')}</p>}
      control={<span className="flex w-full items-end gap-3" data-team-field="update-window">{field('from')}{field('to')}</span>} />
  )
}

/** One team switch as a settings row: the name labels it, the short line describes it, the long text is "Learn more". */
/** The team owner's "Remove all file shares" (QA TC-3093): every file shared one by one, with its links' people, at
 * once. Nothing while no file is shared that way. */
function RemoveFileShares() {
  const t = useT()
  const act = useAction()
  const [count, setCount] = useState<{ files: number; people: number; folders?: number } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    api.call(API.fileSharesCount).then((r) => live && setCount(r), () => {})
    return () => { live = false }
  }, [])
  if (!count?.files && !count?.folders) return null
  // files and folders counted apart (folder sharing): "3 files and 1 folder"
  const what = [count.files ? t('teamSettings.sharedFiles', { n: count.files }) : null, count.folders ? t('teamSettings.sharedFolders', { n: count.folders }) : null].filter(Boolean).join(t('teamSettings.and'))
  const removeAll = async () => {
    if (!(await confirmDialog({ title: t('teamSettings.removeSharesConfirm', { people: count.people, what }), confirm: t('teamSettings.removeFileSharesDo'), danger: true }))) return
    setBusy(true)
    const r = await act(() => api.call(API.removeAllFileShares), t('teamSettings.fileSharesRemoved'))
    setBusy(false)
    if (r) setCount(r)
  }
  return (
    <SettingRow id="ts-remove-file-shares" testId="team-remove-file-shares" title={t('teamSettings.removeFileShares')} desc={t('teamSettings.removeSharesDesc', { people: count.people, what })} inline
      control={<Button variant="danger" size="sm" busy={busy} onClick={() => void removeAll()} data-testid="team-remove-file-shares-button">{t('teamSettings.removeFileSharesDo')}</Button>} />
  )
}

function SwitchRow({ id, value, onChange, title, desc, more, testId }: { id: string; value: boolean; onChange: (v: boolean) => void; title: string; desc: string; more?: string; testId: string }) {
  return (
    <SettingRow id={id} title={title} desc={desc} more={more} testId={testId} attrs={{ 'data-on': value ? 'true' : 'false' }} inline
      control={<Switch id={id} external describedBy={`${id}-desc`} checked={value} onChange={onChange} label={title} />} />
  )
}

/**
 * "Members can turn on 'Allow all websites'" (desktop app's in-app browser), default on. Off: the desktop app refuses the
 * choice and turns it back to "ask for each new site" for anyone who had it on (it reads the policy from GET /api/me).
 */
export function BrowserPolicySwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  return <SwitchRow id="ts-browser-allow-all" testId="team-browser-allow-all" value={value} onChange={onChange} title={t('teamSettings.browserAllowAll')} desc={t('teamSettings.row.browserAllowAllDesc')} more={t('teamSettings.browserAllowAllHint')} />
}

/**
 * "Also for web pages the AI opens" (webAllowAll, default on; docs/DECISIONS.md "Allow all websites covers the AI's web
 * reads"): one indented line under the switch above, which it needs. On: members' "Allow all websites" also lets the AI
 * open web pages and save files from the web without the address card, in their chats and rooms (scheduled tasks still
 * ask). "Learn more" carries the risk sentence. Off (or the switch above off): nobody's works, and everyone's is turned off.
 */
export function WebAllowAllSwitch({ value, parentOn, onChange }: { value: boolean; parentOn: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  const locale = useLocale()
  const id = 'ts-web-allow-all'
  const on = value && parentOn
  return (
    <div className="ml-4 border-l-2 border-line pl-4 sm:ml-6" data-testid="team-web-allow-all-line">
      <SettingRow id={id} testId="team-web-allow-all" attrs={{ 'data-on': on ? 'true' : 'false' }} inline title={t('teamSettings.webAllowAll')} desc={t('teamSettings.row.webAllowAllDesc')}
        more={t('teamSettings.webAllowAllHint', { risk: WEB_ALLOW_ALL_RISK[locale] })}
        control={<Switch id={id} external describedBy={`${id}-desc`} checked={on} disabled={!parentOn} onChange={onChange} label={t('teamSettings.webAllowAll')} />} />
    </div>
  )
}

/** "Members can add their own connections" (Settings > MCP), default on. Off: none can be added and the ones there are
 * left out of chats; team connections are not affected. */
export function PersonalIntegrationsSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  return <SwitchRow id="ts-personal-integrations" testId="team-personal-integrations" value={value} onChange={onChange} title={t('teamSettings.personalIntegrations')} desc={t('teamSettings.row.personalIntegrationsDesc')} more={t('teamSettings.personalIntegrationsHint')} />
}

/** "Programs as connectors" (once "Apps on your computer"; default on; docs/decisions/20261118-local-app-connectors.md,
 * 20261206-paste-connect.md): one switch for programs on the person's own computer (Aside, ego lite ...) that the desktop
 * app runs for the AI, and programs on the team server. Off: none can be added, the ones there are not used. */
export function LocalAppsSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  return <SwitchRow id="ts-local-apps" testId="team-local-apps" value={value} onChange={onChange} title={t('teamSettings.localApps')} desc={t('teamSettings.row.localAppsDesc')} more={t('teamSettings.localAppsHint')} />
}

/** "Send images, PDF pages and video frames to the AI" (default on; server/src/files/vision.ts). Off: AI reads send no
 * pixels. The short line keeps the one thing to know: the images go to the AI provider. */
export function AiVisionSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  return <SwitchRow id="ts-ai-vision" testId="team-ai-vision" value={value} onChange={onChange} title={t('teamSettings.aiVision')} desc={t('teamSettings.row.aiVisionDesc')} more={t('teamSettings.aiVisionHint')} />
}

/** "Let the AI split work into sub-tasks" (default on; server/src/chat/subagents.ts). Off: no Agent tool. */
export function AiSubagentsSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  return <SwitchRow id="ts-ai-subagents" testId="team-ai-subagents" value={value} onChange={onChange} title={t('teamSettings.aiSubagents')} desc={t('teamSettings.row.aiSubagentsDesc')} more={t('teamSettings.aiSubagentsHint')} />
}

/**
 * "Tool rounds per answer" (Claude Code --max-turns, default 150, 10-500). Typed freely: the form takes a number in
 * range at once and brings anything else back into range when the field is left (a per-key clamp turned "1" into 10).
 */
export function AnswerStepLimitField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const t = useT()
  const [text, setText] = useState(String(value))
  // a saved or reloaded value replaces what is shown, unless it is what was typed
  useEffect(() => { setText((cur) => (Number(cur) === value ? cur : String(value))) }, [value])
  const inRange = (n: number) => Number.isInteger(n) && n >= ANSWER_STEP_LIMIT_MIN && n <= ANSWER_STEP_LIMIT_MAX
  const leave = () => {
    const n = Number(text)
    const v = text.trim() && Number.isFinite(n) ? Math.max(ANSWER_STEP_LIMIT_MIN, Math.min(ANSWER_STEP_LIMIT_MAX, Math.floor(n))) : value
    setText(String(v))
    if (v !== value) onChange(v)
  }
  return (
    <SettingRow id="ts-answer-step-limit" testId="team-answer-step-limit" inline title={t('teamSettings.answerStepLimit')} desc={t('teamSettings.row.answerStepLimitDesc', { def: DEFAULT_ANSWER_STEP_LIMIT })}
      more={t('teamSettings.answerStepLimitHint', { min: ANSWER_STEP_LIMIT_MIN, max: ANSWER_STEP_LIMIT_MAX, def: DEFAULT_ANSWER_STEP_LIMIT })}
      control={
        <input id="ts-answer-step-limit" aria-describedby="ts-answer-step-limit-desc" className={clsx(inputCls, 'text-right tabular-nums', phoneNumberCls)} style={{ width: '6.5rem' }} type="number" inputMode="numeric" min={ANSWER_STEP_LIMIT_MIN} max={ANSWER_STEP_LIMIT_MAX} step={1} value={text}
          onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); if (inRange(n)) onChange(n) }} onBlur={leave} />
      } />
  )
}

/** How long the company intro deck may take (server/src/intro-deck/tiers.ts): 3, 5 (the default, DEFAULT_DECK_TIER) or 10 minutes. */
/** Auto mode for the team: off (nobody can turn it on), allowed (each person can; it starts off), on by default (each
 * person can turn it off). Shown as off while the team's "Always allow" is off, which turns it off too. */
export function AutoModeField({ value, alwaysOn, onChange }: { value: NonNullable<TeamSettings['autoMode']>; alwaysOn: boolean; onChange: (v: NonNullable<TeamSettings['autoMode']>) => void }) {
  const t = useT()
  const phone = useMediaQuery('(max-width: 767.98px)')
  const values = ['off', 'allowed', 'default'] as const
  const label = { off: t('teamSettings.autoModeOff'), allowed: t('teamSettings.autoModeAllowed'), default: t('teamSettings.autoModeDefault') }
  const desc = alwaysOn ? t('teamSettings.row.autoModeDesc') : t('teamSettings.row.autoModeAlwaysOff')
  if (phone)
    return (
      <PhoneChoiceRow title={t('teamSettings.autoMode')} desc={desc} value={value}
        options={values.map((x) => ({ value: x, label: label[x] }))} onChange={onChange} testId="team-auto-mode" />
    )
  return (
    <SettingRow id="ts-auto-mode" testId="team-auto-mode" title={t('teamSettings.autoMode')} desc={desc}
      control={
        <select id="ts-auto-mode" aria-describedby="ts-auto-mode-desc" className={clsx(inputCls, 'md:w-64')} value={value} disabled={!alwaysOn} onChange={(e) => onChange(e.target.value as NonNullable<TeamSettings['autoMode']>)}>
          {values.map((x) => <option key={x} value={x}>{label[x]}</option>)}
        </select>
      } />
  )
}

export function DeckTierField({ value, onChange }: { value: TeamSettings['introDeckTier'] | undefined; onChange: (v: TeamSettings['introDeckTier']) => void }) {
  const t = useT()
  const phone = useMediaQuery('(max-width: 767.98px)')
  const tiers = ['quick', 'standard', 'deep'] as const
  const label = { quick: t('teamSettings.deckTierQuick'), standard: t('teamSettings.deckTierStandard'), deep: t('teamSettings.deckTierDeep') }
  if (phone)
    return (
      <PhoneChoiceRow title={t('teamSettings.deckTier')} desc={t('teamSettings.row.deckTierDesc')} more={t('teamSettings.deckTierHint')} value={value ?? DEFAULT_DECK_TIER}
        options={tiers.map((x) => ({ value: x, label: label[x] }))} onChange={onChange} testId="team-deck-tier" />
    )
  return (
    <SettingRow id="ts-deck-tier" testId="team-deck-tier" title={t('teamSettings.deckTier')} desc={t('teamSettings.row.deckTierDesc')} more={t('teamSettings.deckTierHint')}
      control={
        <select id="ts-deck-tier" aria-describedby="ts-deck-tier-desc" className={clsx(inputCls, 'md:w-64')} value={value ?? DEFAULT_DECK_TIER} onChange={(e) => onChange(e.target.value as TeamSettings['introDeckTier'])}>
          <option value="quick">{t('teamSettings.deckTierQuick')}</option>
          <option value="standard">{t('teamSettings.deckTierStandard')}</option>
          <option value="deep">{t('teamSettings.deckTierDeep')}</option>
        </select>
      } />
  )
}

const PROVIDERS: SpeechProvider[] = ['off', 'openrouter', 'local']

/** hours of sound with one decimal ("1.5"); any use shows at least 0.1 */
export const speechHours = (sec: number): string => String(sec <= 0 ? 0 : Math.max(0.1, Math.round(sec / 360) / 10))

/** "Turn video sound into text" after the form's provider changed to `next`: another provider than the saved one starts
 * from its own default (null), and the saved provider gets the saved choice back (QA L4: an admin's "off" must not
 * turn on by picking another provider and back). The server resets the choice only when a save changes the provider. */
export const transcriptsAfterProvider = (next: SpeechProvider, saved: Pick<TeamSettings, 'speechProvider' | 'aiMediaTranscripts'>): boolean | null =>
  next === saved.speechProvider ? saved.aiMediaTranscripts : null

/** The switch with what it means on this server: where the sound goes, the piece length and how a read goes on, a
 * speed measured here, and why it starts off on a small server (shared mediaTranscriptsDefault: on when hosted, on a Mac
 * and with 4 cores and 8 GB). `hostedKey`: OpenRouter goes with the hosting service's key (its free hours). */
export function MediaTranscriptsSwitch({ provider, value, host, hostedKey = false, onChange }: { provider: SpeechProvider; value: boolean | null; host: SpeechHost; hostedKey?: boolean; onChange: (v: boolean) => void }) {
  const t = useT()
  // an older server sends no hosted / bigEnough: its hosting key, and more than 2 cores, as it read before
  const where = { hosted: host.hosted ?? hostedKey, hostedKey, mac: !!host.localMac, bigEnough: host.bigEnough ?? host.cpuCores > 2 }
  const on = value ?? mediaTranscriptsDefault(provider, where)
  const local = provider === 'local'
  const perMinute = host.localSecPerSec === null ? null : host.localSecPerSec * 60
  return (
    <SettingRow id="ts-media-transcripts" testId="team-media-transcripts" inline attrs={{ 'data-on': on ? 'true' : 'false' }} title={t('speech.mediaTranscripts')}
      desc={<span className={local ? undefined : hostedKey ? undefined : 'text-warn'}>{local ? t('speech.mediaTranscriptsLocal') : hostedKey ? t('speech.mediaTranscriptsHostedKey') : t('speech.mediaTranscriptsOpenRouter')}</span>}
      control={<Switch id="ts-media-transcripts" external describedBy="ts-media-transcripts-desc" checked={on} onChange={onChange} label={t('speech.mediaTranscripts')} />}
      below={
        <>
          {local && value === null && mediaTranscriptsOffSmall(provider, where) && <p className="mt-1 text-xs text-muted" data-testid="team-media-transcripts-small">{t('speech.mediaTranscriptsSmall', { cores: host.cpuCores, gb: host.memoryGb ?? 0 })}</p>}
          {local && perMinute !== null && (
            <p className="mt-1 text-xs text-faint" data-testid="team-media-transcripts-speed">
              {perMinute < 90 ? t('speech.mediaTranscriptsSpeedSec', { n: Math.max(1, Math.round(perMinute)) }) : t('speech.mediaTranscriptsSpeedMin', { n: Math.round(perMinute / 6) / 10 })}
            </p>
          )}
        </>
      } />
  )
}

/** Voice input: the provider (saved with the form), the OpenRouter model and the OpenRouter key (saved on its own), and
 * "Turn video sound into text" for the AI's video and audio reads (aiMediaTranscripts; null = this provider's default
 * on this server, transcriptsAfterProvider when the form's provider changes). */
export function SpeechSection({ provider, model, transcripts, saved, onChange, onSaved }: {
  provider: SpeechProvider; model: string; transcripts: boolean | null; saved: TeamSettings
  onChange: (p: { speechProvider?: SpeechProvider; speechModel?: string; aiMediaTranscripts?: boolean | null }) => void
  /** the settings after the key was saved or removed. The provider may follow the key: then the form takes it, with the
   * saved "Turn video sound into text" (picking OpenRouter to reach "Remove key" must not drop the admin's choice) */
  onSaved: (s: TeamSettings) => void
}) {
  const t = useT()
  const locale = useLocale()
  const act = useAction()
  const signedIn = useSession((s) => s.signedIn)
  const phone = useMediaQuery('(max-width: 767.98px)')
  const key = useLoad(() => api.call(API.speechKey))
  const host = useLoad(() => api.call(API.speechHost))
  // a hosted server's key from the hosting service, used while the team has none of its own (its free hours)
  const hostedKey = provider === 'openrouter' && !!key.data?.hosted && !key.data.set
  // "this server" without the tools the mic's recordings need: voice input is off (Me.team.voiceInput), say which
  const missing = provider === 'local' ? host.data?.localMissing ?? [] : []
  // an Apple silicon Mac transcribes on its own GPU: fast, and its first use downloads the speech model (say how big)
  const localHint = host.data?.localMac
    ? t('speech.localHintMac') + (host.data.localModelMb ? ' ' + t('speech.localFirstDownload', { mb: host.data.localModelMb }) : '')
    : t('speech.localHint')
  const [secret, setSecret] = useState('')
  // my password again, or without one a Google check (common.tsx useReauth)
  const r = useReauth()
  const [busy, setBusy] = useState(false)
  const secure = canSeal()
  const send = async (value: string | null) => {
    // in the press: for an account without a password this opens the Google window
    const p = await r.proof()
    if (!p) return
    setBusy(true)
    const res = await act(async () => {
      const sealed = value === null ? null : await sealSecret(await api.call(API.sealingKey), value, 'speech.key')
      const out = await api.call(API.setSpeechKey, { body: { sealed, ...p } })
      // with no provider chosen, the server reads OpenRouter while the team's key is there (nothing stored: removing the
      // key turns voice input off again). Write a choice only over another saved one, or for another model
      const now = await api.call(API.settings)
      const m = model || DEFAULT_SPEECH_MODEL
      const patch = value === null ? {} : { ...(now.speechProvider !== 'openrouter' ? { speechProvider: 'openrouter' as const } : {}), ...(now.speechModel !== m ? { speechModel: m } : {}) }
      onSaved(Object.keys(patch).length ? await api.call(API.updateSettings, { body: patch }) : now)
      return out
    }, value === null ? t('speech.keyRemoved') : t('speech.keySaved'))
    setBusy(false)
    if (!res) return
    key.setData(res)
    setSecret('')
    r.setPw('')
    await api.call(API.me).then(signedIn, () => {})
  }
  const remove = async () => {
    if (await confirmDialog({ title: t(key.data?.hosted ? 'speech.removeConfirmHosted' : 'speech.removeConfirm'), confirm: t('speech.removeKey'), danger: true })) await send(null)
  }
  const pickProvider = (next: SpeechProvider) => onChange({ speechProvider: next, aiMediaTranscripts: transcriptsAfterProvider(next, saved) })
  const providerNote = provider === 'openrouter' ? <p className={`mt-1 text-sm ${hostedKey ? 'text-muted' : 'text-warn'}`} data-testid="team-speech-privacy">{t(hostedKey ? 'speech.privacyHosted' : 'speech.privacy')}</p>
    : missing.length > 0 ? <p id="ts-speech-local-missing" className="mt-1 text-sm text-warn" data-testid="team-speech-local-missing">{t('speech.localMissing', { tools: new Intl.ListFormat(locale, { type: 'conjunction' }).format(missing) })}</p> : null
  return (
    <SettingsSection id="speech" testId="team-speech" title={t('speech.title')} desc={t('speech.desc')}>
      {/* a phone: "Speech to text   Off ›", the three in a sheet (QA TC-378) */}
      {phone ? (
        <PhoneChoiceRow title={t('speech.provider')} desc={provider === 'local' ? localHint : undefined} below={providerNote} value={provider}
          options={PROVIDERS.map((p) => ({ value: p, label: t(`speech.${p}`) }))} onChange={pickProvider} testId="team-speech-provider" />
      ) : <SettingRow id="ts-speech-provider" title={t('speech.provider')}
        desc={provider === 'local' ? localHint : undefined}
        below={providerNote}
        control={
          <select id="ts-speech-provider" aria-describedby={provider === 'local' ? `ts-speech-provider-desc${missing.length > 0 ? ' ts-speech-local-missing' : ''}` : undefined} className={clsx(inputCls, 'md:w-64')} value={provider}
            onChange={(e) => pickProvider(e.target.value as SpeechProvider)} data-testid="team-speech-provider">
            {PROVIDERS.map((p) => <option key={p} value={p}>{t(`speech.${p}`)}</option>)}
          </select>
        } />}
      {provider !== 'off' && (
        <Loadable state={host} lines={1}>
          {(h) => <MediaTranscriptsSwitch provider={provider} value={transcripts} host={h} hostedKey={hostedKey} onChange={(v) => onChange({ aiMediaTranscripts: v })} />}
        </Loadable>
      )}
      {/* the hosting service's key is for its one model; the team picks a model for its own key */}
      {provider === 'openrouter' && !hostedKey && (
        <SettingRow id="ts-speech-model" title={t('speech.model')}
          control={<>
            <input id="ts-speech-model" list="ts-speech-model-list" className={clsx(inputCls, 'md:w-64')} value={model} placeholder={DEFAULT_SPEECH_MODEL} spellCheck={false} maxLength={128} onChange={(e) => onChange({ speechModel: e.target.value.trim() })} onBlur={() => { if (!model) onChange({ speechModel: DEFAULT_SPEECH_MODEL }) }} data-testid="team-speech-model" />
            {/* suggestions only: any OpenRouter speech-to-text model may be typed */}
            <datalist id="ts-speech-model-list">{SPEECH_MODEL_SUGGESTIONS.map((m) => <option key={m} value={m} />)}</datalist>
          </>} />
      )}
      {provider === 'openrouter' && (
        <Loadable state={key} lines={1}>
          {(k) => (
            <SettingRow heading title={t('speech.key')}
              desc={<span data-testid="team-speech-key-state">{k.set ? t('speech.keySet', { hint: k.hint ?? '' }) : k.hosted ? t('speech.hostedKeyInUse') : t('speech.keyNone')}</span>}
              below={
                <div className="mt-2 space-y-3">
                  {k.hosted && (
                    <p className="text-xs text-muted" data-testid="team-speech-hosted-usage" data-used-sec={k.hosted.usedSec}>
                      {k.set ? t('speech.hostedOwnKey') : t('speech.hostedUsage', { used: speechHours(k.hosted.usedSec), free: speechHours(k.hosted.freeSec) })}
                    </p>
                  )}
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent-text hover:underline">
                      {t('speech.getKey')} <ExternalLink size={12} aria-hidden />
                    </a>
                    {/* what the team's own key costs (the owner's figure); a hosted team's free hours are above */}
                    {!k.hosted && <span className="text-muted" data-testid="team-speech-price">{t('speech.price')}</span>}
                  </p>
                  {!secure ? <p className="text-sm text-warn">{t('credentials.httpsOnly')}</p> : (
                    <div className="grid max-w-xl gap-3 sm:grid-cols-2">
                      <Field label={t('speech.key')}>
                        <input className={inputCls} type="password" autoComplete="off" spellCheck={false} placeholder="sk-or-…" value={secret} onChange={(e) => setSecret(e.target.value)} data-testid="team-speech-key" />
                      </Field>
                      {r.google ? <div className="sm:col-span-2"><ReauthInput r={r} autoFocus={false} /></div> : (
                        <Field label={t('credentials.reauth')}>
                          <input className={inputCls} type="password" autoComplete="current-password" value={r.pw} onChange={(e) => r.setPw(e.target.value)} data-testid="team-speech-password" />
                        </Field>
                      )}
                      <div className="flex flex-wrap gap-2 sm:col-span-2">
                        <Button size="sm" variant="primary" busy={busy} disabled={secret.trim().length < 16 || !r.ready || r.waiting} onClick={() => send(secret.trim())} data-testid="team-speech-save-key">{t('speech.saveKey')}</Button>
                        {k.set && <Button size="sm" busy={busy} disabled={!r.ready || r.waiting} onClick={remove} data-testid="team-speech-remove-key">{t('speech.removeKey')}</Button>}
                      </div>
                    </div>
                  )}
                </div>
              } />
          )}
        </Loadable>
      )}
    </SettingsSection>
  )
}
