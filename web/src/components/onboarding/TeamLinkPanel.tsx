// The team invite link (shared/src/api/team-links.ts): make it, copy it or the ready-made message for KakaoTalk or Slack,
// see how many joined and until when it works, change it or turn it off. Used by Admin › Members (TeamLinkCard) and
// by the onboarding wizard's InviteStep. Everyone who joins with it is a member; the owner/admin picks the groups.
// Folded (the invite step): the message and "메시지 복사" only (the message ends with the link); the link box with its QR
// code, its settings and "새 링크로 바꾸기" wait under one quiet "링크 관리" row, and the link cannot be turned off there (Admin › Members can). For the owner walking the
// welcome steps the link is made in advance (`prepare`), so the message and its one copy button show at once; a link
// that may still let someone in is never replaced by itself (making one ends the open one).
// The team's own group (made by the welcome steps, docs/DECISIONS.md "M — One meeting note, everyone's own tasks") is
// the default group of a new link, so people who join see the team's folder. An open link that leads elsewhere than the
// skill the wizard points at is changed to it (PATCH: same address).
// The ready-made message (lib/team-link.ts teamLinkMessage) introduces the team in the team's language, with the team's
// line from the company profile, and is edited in place before "메시지 복사" copies it; nothing is ever sent by itself.
import clsx from 'clsx'
import { Check, ChevronDown, Copy, Loader2, Plus, QrCode as QrIcon, RefreshCw, Share } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { TEAM_LINK_DAYS, TEAM_LINK_DEFAULT_DAYS, TEAM_LINK_DEFAULT_USES, TEAM_LINK_MAX_USES, skillLabel, skillTitle, type CreateTeamLinkBody, type Locale, type Group, type SkillInfo, type TeamLink, type TeamLinkResponse, type TeamLinkState } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { noPurchaseLinks } from '../../lib/desktop'
import { formatDateTime, formatUntil } from '../../lib/format'
import { canShareText, shareText, SHARE_PHONE_QUERY } from '../../lib/share'
import { inviteNeedsOwnAi, teamLinkMessage, withInviteLink } from '../../lib/team-link'
import { useTeamPlace } from '../../lib/teamPlace'
import { loadLocale, localeLoaded, translate, useLocale, useT, type MessageKey, type Params } from '../../i18n'
import { isAdmin, isOwner, useMe } from '../../store/session'
import { useWelcome } from '../../store/welcome'
import { useAiAccess } from '../../store/aiAccess'
import { toast } from '../../store/ui'
import QrCode from '../QrCode'
import type { InviteShared } from './InviteStep'
import { Button, Field, IconButton, Modal, Skeleton, confirmDialog, inputCls, useCopy, useMediaQuery } from '../ui'
import { GroupChecks } from '../../pages/admin/people-choices'
import { Loadable, OneLine, useAction, useActionOk, useLoad } from '../../pages/admin/common'
import { LocalLinkNote } from '../LocalLinkNote'

/** the skill the link should lead to, and the team group it should carry */
type Want = { skillPath: string; groupId: string | null }
/** what a change asked for on this link (its id, the skill): asked once per page load. A refusal would refuse again,
 * so it is not asked again. */
const patched = new Set<string>()
const patchKey = (link: TeamLink, want: Want) => `${link.id}|${want.skillPath}`
/** Call when the change went out (or was refused): this link is not changed again for the same wish. */
export const markPatched = (link: TeamLink, want: Want) => { patched.add(patchKey(link, want)) }
/** test hook */
export const forgetPatched = () => patched.clear()

/** Does the open link lead elsewhere than this skill and team group? A link that cannot be shared is replaced with a
 * new one instead; a wish already sent for this link is not sent again. */
export function linkDiffers(link: TeamLink | null, want: Want): boolean {
  if (!link || link.state !== 'active' || !link.url) return false
  if (patched.has(patchKey(link, want))) return false
  // the team's group is added only to a link whose groups no admin chose since (Admin › Members' "Change groups"):
  // a group the admin took off is not put back on the next visit of the welcome steps
  const groupMissing = !!want.groupId && !link.groupsChosen && !link.groupIds.includes(want.groupId)
  return link.skill?.path !== want.skillPath || groupMissing
}

/** No link that lets anyone in, now or later: none open, or the open one ran out (its date or its uses); and a seat
 * left (a full team gets the form, which says so). A link made now ends nothing that still works. An active link, a
 * stopped one (it would work again if its maker got the right back) and one whose address this server cannot show
 * (it still works for whoever has it) are never replaced by themselves. */
export function linkToMake(data: TeamLinkResponse): boolean {
  const seat = data.seats.limit === null || data.seats.used < data.seats.limit
  return seat && (!data.link || data.link.state === 'expired' || data.link.state === 'used_up')
}

/** The panel with its data: loads the link, makes and revokes it. `skillPicker` false: no skill list (the wizard);
 * `skillPath`: the wizard's skill for a new link (without one, a changed link keeps the skill it had); `retarget`: an
 * open link that leads elsewhere is changed to `skillPath`, keeping its address; `prepare`: the owner walking the welcome steps, the link is made
 * as the panel opens when none could let anyone in (`linkToMake`; never for anyone else); `folded`: the invite step's
 * short view (TeamLinkView). */
export function TeamLinkPanel({ withGroups = true, skillPicker = true, skillPath, made, retarget, prepare, folded, shared, onChange, onSent }: { withGroups?: boolean; skillPicker?: boolean; skillPath?: string | null; made?: boolean; retarget?: boolean; prepare?: boolean; folded?: boolean; shared?: InviteShared | null; onChange?: (r: TeamLinkResponse) => void; onSent?: () => void }) {
  const t = useT()
  const me = useMe()
  const admin = isAdmin(me)
  const owner = isOwner(me)
  const state = useLoad(() => api.call(API.getTeamLink))
  const groups = useLoad(async () => (withGroups ? (await api.call(API.listGroups)).items : []), [withGroups])
  // the team's own group from the welcome steps (owners and admins read their progress; a failed read is no group)
  const welcomeLoaded = useWelcome((s) => s.loaded)
  const welcomeGroup = useWelcome((s) => s.progress?.teamGroup ?? null)
  useEffect(() => {
    if (admin) void useWelcome.getState().load().catch(() => {})
  }, [admin])
  const teamGroup = welcomeGroup && groups.data?.some((g) => g.id === welcomeGroup.id) ? welcomeGroup : null
  const ready = (!admin || welcomeLoaded) && (groups.data !== null || !!groups.error)
  // the picker lists the team skills the admin can read (skills/…, not their personal ones)
  const skills = useLoad(async () => (skillPicker ? (await api.call(API.listSkills)).items.filter((s) => s.path.startsWith('skills/')) : []), [skillPicker])
  const act = useAction()
  const actOk = useActionOk()
  const [busy, setBusy] = useState(false)
  const words = useMessageWords(me?.team.defaultLocale ?? null)
  useEffect(() => {
    if (state.data) onChange?.(state.data)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data])
  const create = async (body: CreateTeamLinkBody) => {
    setBusy(true)
    const r = await act(() => api.call(API.createTeamLink, { body }))
    setBusy(false)
    if (r) state.setData(r)
  }
  // the groups of the open link, for people who join from now on (same address; QA TC-458)
  const changeGroups = async (groupIds: string[]) => {
    setBusy(true)
    const had = state.data?.link?.skill ?? null
    const r = await act(() => api.call(API.updateTeamLink, { body: { groupIds } }))
    setBusy(false)
    if (r) state.setData(r)
    // the server took the link's skill off: someone joining with these groups could not open it
    if (r && had && !r.link?.skill) toast({ level: 'info', text: t('teamLink.skillCleared', { skill: had.title ?? had.name ?? had.path }) })
    return !!r
  }
  const revoke = async () => {
    setBusy(true)
    const ok = await actOk(() => api.call(API.revokeTeamLink))
    setBusy(false)
    if (ok) await state.reload()
  }
  // The invite points at a skill (`made`, `retarget`): an open link that leads elsewhere is changed once to lead there
  // (its address stays, so a link already posted in a chat now leads there too)
  const [patch, setPatch] = useState<'idle' | 'running' | 'done'>('idle')
  // another shared skill picked to open first (바꾸기): the open link is changed once more, to that one
  const lastPath = useRef(skillPath)
  useEffect(() => {
    if (lastPath.current === skillPath) return
    lastPath.current = skillPath
    if (patch === 'done') setPatch('idle')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skillPath])
  const want = (made || retarget) && skillPath ? { skillPath, groupId: teamGroup?.id ?? null } : null
  const wantPatch = !!want && ready && patch === 'idle' && linkDiffers(state.data?.link ?? null, want)
  useEffect(() => {
    if (!wantPatch || !want) return
    setPatch('running')
    // once for this link and this wish, whatever the answer (a refusal says so; trying again on every open would not help)
    if (state.data?.link) markPatched(state.data.link, want)
    const addGroupIds = want.groupId && !state.data?.link?.groupsChosen ? [want.groupId] : []
    void act(() => api.call(API.updateTeamLink, { body: { skillPath: want.skillPath, addGroupIds } })).then((r) => {
      if (r) state.setData(r)
      setPatch('done')
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantPatch])
  // The owner walking the welcome steps: no link that could let anyone in, so one is made as the step opens, with the
  // settings the form would start with (the team's group, the skill of this step, the default uses and days); once per panel, whatever the answer (a refusal says why and the form stays, with its button)
  const [early, setEarly] = useState<'idle' | 'running' | 'done'>('idle')
  const earlyAsked = useRef(false)
  const wantEarly = !!prepare && owner && ready && early === 'idle' && !!state.data && linkToMake(state.data)
  useEffect(() => {
    const data = state.data
    if (!wantEarly || !data || earlyAsked.current) return
    earlyAsked.current = true
    setEarly('running')
    const old = data.link
    const groupIds = [...new Set([...(old?.groupIds ?? []), ...(teamGroup ? [teamGroup.id] : [])])]
    // the wizard's skill; the wizard passing none (null: nothing shared, docs/DECISIONS.md "DS3") makes a link to Home,
    // never the ran-out link's skill (which may be the intro deck); without a wizard skill at all, the old link's skill
    const skill = skillPath !== undefined ? skillPath : (old?.skill?.path ?? null)
    const body: CreateTeamLinkBody = { groupIds, expiresInDays: TEAM_LINK_DEFAULT_DAYS, ...(skill ? { skillPath: skill } : {}) }
    void (async () => {
      // read again right before: another screen of the owner (a second tab, the phone) may have made one meanwhile, and
      // making a link ends the open one, so the link that screen shows would stop working
      const now = await api.call(API.getTeamLink).catch(() => null)
      // that read failed: nothing is made (it could end a link the owner just made elsewhere); the form with its
      // "make link" button stays, as for anyone the link is not made for
      if (!now) { setEarly('done'); return }
      if (!linkToMake(now)) { state.setData(now); setEarly('done'); return }
      const r = await act(() => api.call(API.createTeamLink, { body }))
      if (r) state.setData(r)
      setEarly('done')
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantEarly])
  // the message of the link as it was would be copied a moment too early; a link being made shows nothing to copy yet
  // also while the message's words load (the team's profile line, the team's language): an edit made before they came
  // would be thrown away when the message changes under it
  if (wantPatch || patch === 'running' || wantEarly || early === 'running' || !words) return (
    // the invite step's link and message take a few seconds: say so, not a blank (launch walk, P6)
    <div className="space-y-3" data-testid="team-link-preparing">
      <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" aria-hidden />{t('teamLink.preparing')}</p>
      <Skeleton lines={3} />
    </div>
  )
  return (
    <Loadable state={state} lines={3}>
      {(data) => (
        <TeamLinkView
          data={data}
          inviter={me?.user.name ?? ''}
          team={me?.team.name ?? ''}
          about={words.about}
          messageLocale={words.locale}
          groups={groups.data ?? []}
          skills={skillPicker ? (skills.data ?? []) : null}
          fixedSkillPath={skillPath}
          shared={shared}
          defaultGroupIds={teamGroup ? [teamGroup.id] : []}
          busy={busy}
          folded={folded}
          onCreate={(b) => void create(b)}
          onRevoke={() => void revoke()}
          onGroups={changeGroups}
          onSent={onSent}
        />
      )}
    </Loadable>
  )
}

/** What the ready-made message is made of besides the link: the team's one line from the company profile (the welcome
 * steps' "About the company"; everyone reads it, GET /api/onboarding/profile; none saved or a failed read: no line) and
 * the team's language (the people invited read it; the screen's language until that dictionary is here, or when it
 * cannot load). null while either is on its way. `on` false: nothing is read (null). Also Home's goal card's "Copy
 * invite", so both copy the same message. */
export function useMessageWords(teamLocale: Locale | null, on = true): { about: string | null; locale: Locale | null } | null {
  const [about, setAbout] = useState<string | null | undefined>(undefined)
  const [localeReady, setLocaleReady] = useState(() => !teamLocale || localeLoaded(teamLocale))
  useEffect(() => {
    if (!on) return
    let live = true
    api.call(API.getCompanyProfile).then((r) => live && setAbout(r.profile?.oneLine.trim() || null), () => live && setAbout(null))
    return () => { live = false }
  }, [on])
  useEffect(() => {
    if (!on) return
    if (!teamLocale || localeLoaded(teamLocale)) { setLocaleReady(true); return }
    let live = true
    setLocaleReady(false)
    const done = () => { if (live) setLocaleReady(true) }
    loadLocale(teamLocale).then(done, done)
    return () => { live = false }
  }, [teamLocale, on])
  if (!on || about === undefined || !localeReady) return null
  return { about, locale: teamLocale && localeLoaded(teamLocale) ? teamLocale : null }
}

export interface TeamLinkViewProps {
  data: TeamLinkResponse
  /** the person copying the message: they are the one who sends it */
  inviter: string
  /** the team's name: the message says which team the link leads to */
  team: string
  /** one line about the team (the company profile's `oneLine`): the message's "About us" line; none without it */
  about?: string | null
  /** the language of the message (the team's); absent or null: the screen's */
  messageLocale?: Locale | null
  groups: Group[]
  /** the skills to pick from; null: no picker (fixedSkillPath, else the skill the link had) */
  skills: SkillInfo[] | null
  fixedSkillPath?: string | null
  /** the skills shared from 내 스킬 가져오기 (docs/DECISIONS.md "SK"): one line says which the link opens first, with
   * 바꾸기 among them (the message names that one only: docs/DECISIONS.md "W5") */
  shared?: InviteShared | null
  /** the groups a new link starts with (the team's own group); a link before keeps its own */
  defaultGroupIds?: string[]
  busy: boolean
  /** the invite step: the message and its copy button; the rest under a collapsed "링크 관리", no "링크 끄기" */
  folded?: boolean
  onCreate: (body: CreateTeamLinkBody) => void
  onRevoke: () => void
  /** change the open link's groups (same address); resolves true when saved. Absent: no "Change groups" */
  onGroups?: (groupIds: string[]) => Promise<boolean>
  /** the message or the link was copied, or the share sheet sent it (the invite step's "Done" becomes its primary) */
  onSent?: () => void
}

/** Why the open link cannot be shared now (the form to make a new one follows). */
const STALE = {
  active: null,
  expired: 'teamLink.state.expired',
  used_up: 'teamLink.state.used_up',
  stopped: 'teamLink.state.stopped',
  unreadable: 'teamLink.state.unreadable',
} as const satisfies Record<TeamLinkState | 'unreadable', MessageKey | null>

/** What the panel shows, without loading anything (tests render it as it is). */
export function TeamLinkView({ data, inviter, team, about = null, messageLocale = null, groups, skills, fixedSkillPath, shared = null, defaultGroupIds = [], busy, folded = false, onCreate, onRevoke, onGroups, onSent }: TeamLinkViewProps) {
  const t = useT()
  const locale = useLocale()
  const [editing, setEditing] = useState(false)
  const [qr, setQr] = useState(false)
  const [groupsOpen, setGroupsOpen] = useState(false)
  // the person's own wording of the message, for the message it was made from: a new message (another skill, a new
  // link) starts from its own words again, so a changed address never stays behind in an old edit
  const [edit, setEdit] = useState<{ from: string; text: string } | null>(null)
  const messageId = useId()
  // "본인 AI 계정이 필요해요" only while something is connected (lib/team-link.ts inviteNeedsOwnAi)
  const aiUsable = useAiAccess((s) => s.usable)
  useEffect(() => { void useAiAccess.getState().load() }, [])
  // copied or sent from the invite step: its "다 했어요" is the primary from now on, so the copy button steps down (one
  // primary on the screen)
  const [sentHere, setSentHere] = useState(false)
  const sent = onSent ? () => { setSentHere(true); onSent() } : undefined
  const link = data.link
  const left = data.seats.limit !== null ? Math.max(0, data.seats.limit - data.seats.used) : null
  const usable = link && link.state === 'active' && link.url
  if (!link || editing || !usable) {
    const stale = link && !editing ? STALE[link.url || link.state !== 'active' ? link.state : 'unreadable'] : null
    return (
      <div className="space-y-4">
        {stale && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-warn-soft px-3 py-2" data-testid="team-link-stale">
            <p className="min-w-0 flex-1 text-sm text-warn">{t(stale)}</p>
            {/* a stopped link would work again if its maker got the right back: it can be turned off for good here (on
                Admin › Members; the folded invite step never turns a link off) */}
            {!folded && <RevokeButton busy={busy} onRevoke={onRevoke} />}
          </div>
        )}
        <CreateForm
          // the team's group arriving after the form showed starts it again with that group checked (nothing typed yet)
          key={link?.id ?? `new:${defaultGroupIds.join()}`}
          initial={link ? { groupIds: link.groupIds, skillPath: link.skill?.path ?? null } : { groupIds: defaultGroupIds, skillPath: null }}
          groups={groups}
          skills={skills}
          fixedSkillPath={fixedSkillPath}
          seatsLeft={left}
          planLimit={data.seats.limit}
          replacing={!!link && link.state === 'active'}
          // a change the person asked for ("새 링크로 바꾸기") shows its settings open
          folded={folded && !editing}
          busy={busy}
          onCancel={editing ? () => setEditing(false) : undefined}
          onCreate={(b) => { setEditing(false); onCreate(b) }}
        />
      </div>
    )
  }
  const url = link.url!
  // the skill as people read it (its title, else its folder name as words, never 'quote-maker': shared skillLabel): in
  // the message and the line under it
  const skillName = link.skill?.name ? skillLabel({ name: link.skill.name, title: link.skill.title }) : null
  // the shared skills, while the link opens one of them (the landing one; a link that leads elsewhere says its own
  // skill): the line under the message says which opens first, with 바꾸기
  const sharedHere = shared && link.skill && shared.options.some((o) => o.path === link.skill!.path) ? shared : null
  // one skill only (the one the link opens), and "본인 AI 계정이 필요해요" when people who join sign in to their own AI
  const mt = messageLocale ? (k: MessageKey, p?: Params) => translate(messageLocale, k, p) : t
  // the link's end as the Expires row writes it, in the message's language
  const until = formatUntil(link.expiresAt, messageLocale ?? locale)
  const message = teamLinkMessage(mt, { name: inviter, team, url, until, about, skill: skillName, ownAi: inviteNeedsOwnAi(link.memberAi, aiUsable) })
  const text = edit && edit.from === message ? edit.text : message
  // an edit that took the link out gets it back on its own last line when copied or sent
  const sendText = withInviteLink(text, url)
  // the Groups row ("Leads" / "None"): which groups everyone who joins is put in (QA TC-458: a link made with the
  // wrong group put the whole team in it, and the card did not say so)
  const groupNames = linkGroupNames(t, link.groupIds, groups)
  // not while the link's groups are known only by count (the list did not load): the checks would start empty
  const canChangeGroups = !!onGroups && (!link.groupIds.length || groups.some((g) => link.groupIds.includes(g.id)))
  // the link (above the message on Admin › Members; in the invite step under "링크 관리", the message holds it): one quiet mono line cut in the middle (its token means nothing to people),
  // Copy link inside it and the QR code beside it. Then the facts as one aligned list (label, value) and the changes: in
  // place on Admin › Members, under "링크 관리" in the invite step; replace / turn off stay quiet at the end.
  const linkLine = (
      <div>
        <div className="flex items-center gap-1">
          <div className="flex h-9 min-w-0 flex-1 items-center gap-1 rounded-lg bg-subtle pr-0.5 pl-3 max-md:min-h-11">
            <MiddleCut text={url} />
            <CopyQuiet text={url} label={t('rooms.menu.copyLink')} onCopied={sent} />
          </div>
          <IconButton label={t('members.qr')} onClick={() => setQr((v) => !v)} aria-expanded={qr} data-testid="team-link-qr">
            <QrIcon size={16} aria-hidden />
          </IconButton>
        </div>
        {!folded && <LocalLinkNote url={url} className="mt-1.5" />}
        {qr && (
          <div className="mt-3">
            <QrCode text={url} label={t('members.qr')} />
          </div>
        )}
      </div>
  )
  const details = (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-6 gap-y-2 text-label leading-5" data-testid="team-link-facts">
        <dt className="text-muted">{t('teamLink.usesLabel')}</dt>
        <dd className="text-ink tabular-nums" data-testid="team-link-uses">{t('teamLink.uses', { used: link.uses, max: link.maxUses })}</dd>
        <dt className="text-muted">{t('teamLink.expiresLabel')}</dt>
        <dd className="text-ink" data-testid="team-link-expires">{t('teamLink.until', { date: formatUntil(link.expiresAt, locale) })}</dd>
        {link.skill && (
          <>
            <dt className="text-muted">{t('teamLink.skill')}</dt>
            <dd className="break-words text-ink" data-testid="team-link-skill-name">{skillName ?? link.skill.path}</dd>
          </>
        )}
        <dt className="text-muted">{t('teamLink.groupsLabel')}</dt>
        <dd className="flex min-w-0 items-baseline justify-between gap-3">
          <span className="min-w-0 break-words text-ink" data-testid="team-link-groups">{groupNames}</span>
          {canChangeGroups && !groupsOpen && (
            <button type="button" className="shrink-0 font-medium text-ink underline decoration-line-strong underline-offset-4 disabled:opacity-50 max-sm:-my-3 max-sm:py-3" disabled={busy} onClick={() => setGroupsOpen(true)} data-testid="team-link-groups-change">
              {t('teamLink.changeGroups')}
            </button>
          )}
        </dd>
        <dt className="text-muted">{t('teamLink.roleLabel')}</dt>
        <dd className="text-ink" data-testid="team-link-role">{t('teamLink.roleMember')}</dd>
        {left !== null && (
          <>
            <dt className="text-muted">{t('teamLink.seatsLabel')}</dt>
            <dd className="text-ink tabular-nums" data-testid="team-link-seats">{left}</dd>
          </>
        )}
      </dl>
      {groupsOpen && onGroups && (
        <GroupsEditor
          groups={groups}
          initial={link.groupIds}
          busy={busy}
          newGroupLink={!folded}
          onCancel={() => setGroupsOpen(false)}
          // the same groups: nothing to send
          onSave={async (ids) => { if (sameSet(ids, link.groupIds) || (await onGroups(ids))) setGroupsOpen(false) }}
        />
      )}
      <div className="-ml-2.5 flex flex-wrap items-center gap-1">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(true)} data-testid="team-link-replace">
          <RefreshCw size={14} aria-hidden /> {t('teamLink.replace')}
        </Button>
        {!folded && <RevokeButton busy={busy} onRevoke={onRevoke} />}
      </div>
    </>
  )
  // on a phone a frame near the screen edge reads as tight: one primary action (the message holds the link), the rest
  // as plain text, a hairline and quiet text buttons (docs/DESIGN-SYSTEM.md, Layout patterns)
  return (
    <div className="space-y-5" data-testid="team-link" data-folded={folded || undefined}>
      {/* every seat of the plan is taken: the link looks ready, but whoever opens it is told the team is full (QA TC-488) */}
      {left === 0 && (
        <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="team-link-no-seats">{t(noSeatsKey())}</p>
      )}
      {link.limitedUntil && (
        <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="team-link-limited">
          {t('teamLink.limited', { time: formatDateTime(link.limitedUntil, locale) })}
        </p>
      )}
      {!folded && linkLine}
      {/* folded: the link waits under "링크 관리", but a link that opens on this computer only says so where it is sent from */}
      {folded && <LocalLinkNote url={url} />}
      <div>
        <label htmlFor={messageId} className="text-xs font-medium text-muted">{t('teamLink.messageEditLabel')}</label>
        {/* editable in place, on the same quiet tint as the link line (no frame); what is in it is what gets copied */}
        <MessageField id={messageId} text={text} onChange={(v) => setEdit({ from: message, text: v })} />
        {sharedHere && skillName && <LandingLine shared={sharedHere} skill={skillName} />}
        <CopyPrimary text={sendText} disabled={!text.trim()} label={t('teamLink.copyMessage')} onSent={sent} quiet={folded && sentHere} />
      </div>
      {folded ? <ManageFold>{linkLine}{details}</ManageFold> : details}
    </div>
  )
}

/** The message, edited in place: as tall as its text (wrapped lines too: a phone wraps every line), measured after each
 * change and when its width changes, so the whole message reads without scrolling. */
function MessageField({ id, text, onChange }: { id: string; text: string; onChange: (text: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e?.contentRect.width ?? 0)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el?.style || typeof el.scrollHeight !== 'number' || !el.scrollHeight) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text, width])
  return (
    <textarea
      id={id}
      ref={ref}
      className="mt-1.5 block w-full resize-y rounded-lg bg-subtle px-3 py-2 text-label leading-5 text-ink outline-none transition focus:ring-1 focus:ring-accent max-md:resize-none"
      // the least it starts with; its height follows the text above
      rows={3}
      value={text}
      maxLength={2000}
      onChange={(e) => onChange(e.target.value)}
      data-testid="team-link-message"
    />
  )
}

/** The address on one line, cut in the middle with "…" (the whole address stays the text, so it can be selected). */
function MiddleCut({ text }: { text: string }) {
  const tail = text.slice(-10)
  return (
    <span className="flex min-w-0 flex-1 font-mono text-label text-muted select-all" title={text} data-testid="team-link-url">
      <span className="min-w-0 truncate">{text.slice(0, -10)}</span>
      <span className="shrink-0">{tail}</span>
    </span>
  )
}

/** Every seat taken: turn off an unused account or change the plan; a store app (lib/desktop.ts noPurchaseLinks) says it
 * with no "change the plan" */
export const noSeatsKey = (store = noPurchaseLinks()): MessageKey => (store ? 'teamLink.noSeatsStore' : 'teamLink.noSeats')

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/** The Groups row's value: the names, how many while they load, "None". */
function linkGroupNames(t: ReturnType<typeof useT>, groupIds: string[], groups: Group[]): string {
  if (!groupIds.length) return t('teamLink.groupsNone')
  const names = groupIds.map((id) => groups.find((g) => g.id === id)?.name).filter((x): x is string => !!x)
  return names.length ? names.join(', ') : String(groupIds.length)
}

/** "Joins: leads, sales" / "Joins no groups": the groups everyone who joins with a link is put in. Groups deleted since
 * (or not loaded yet) are left out; none known while the ids are there reads as how many. Also Admin › Members' rows. */
export function joinsText(t: ReturnType<typeof useT>, groupIds: string[], groups: Group[]): string {
  return groupIds.length ? t('teamLink.joins', { groups: linkGroupNames(t, groupIds, groups) }) : t('teamLink.joinsNone')
}

/** The open link's groups changed in place: the same checks as making a link, Save / Cancel, and one line saying
 * people who already joined keep theirs (QA TC-458). */
function GroupsEditor({ groups, initial, busy, newGroupLink, onCancel, onSave }: { groups: Group[]; initial: string[]; busy: boolean; newGroupLink: boolean; onCancel: () => void; onSave: (ids: string[]) => void }) {
  const t = useT()
  // a group deleted since the link was made is not shown, so it is not sent back either
  const [ids, setIds] = useState(() => initial.filter((id) => groups.some((g) => g.id === id)))
  return (
    <div className="space-y-2" data-testid="team-link-groups-edit">
      <p className="text-label font-medium">{t('teamLink.groups')}</p>
      <GroupChecks groups={groups} value={ids} onChange={setIds} newGroupLink={newGroupLink} />
      <p className="text-xs text-muted">{t('teamLink.groupsKeep')}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button size="sm" variant="primary" busy={busy} onClick={() => onSave(ids)} data-testid="team-link-groups-save">{t('common.save')}</Button>
      </div>
    </div>
  )
}

/** A shared skill's title as recorded; one recorded before titles were made readable that is a bare folder name
 * ("quote-maker") reads as words (skillLabel). */
const optionLabel = (title: string) => (/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(title) ? skillLabel({ name: title }) : title)

/** "메시지에 '{스킬}' 스킬이 들어가요 · 바꾸기" (docs/DECISIONS.md "SK"): the shared skill the link and its message
 * name (people who join land on Home, not on the skill); 바꾸기 (only with two or more) is a plain select of the shared skills, and the link changes to the one picked (same address). */
function LandingLine({ shared, skill }: { shared: InviteShared; skill: string }) {
  const t = useT()
  const id = useId()
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-1 text-label text-muted" data-testid="team-link-landing">
      <span>{t('teamLink.landing', { skill })}</span>
      {shared.options.length > 1 && (
        <>
          <span aria-hidden>·</span>
          <label htmlFor={id} className="sr-only">{t('teamLink.landingChange')}</label>
          <span className="relative inline-flex items-center">
            <span aria-hidden className="font-medium text-ink underline decoration-line-strong underline-offset-4">{t('teamLink.landingChange')}</span>
            <select id={id} className="absolute inset-0 cursor-pointer opacity-0" value={shared.landing} onChange={(e) => shared.onLanding(e.target.value)} data-testid="team-link-landing-change">
              {shared.options.map((o) => <option key={o.path} value={o.path}>{optionLabel(o.title)}</option>)}
            </select>
          </span>
        </>
      )}
    </p>
  )
}

/** "링크 관리": one quiet row that opens the link's details and settings in place (collapsed at first). `keepOpen`: a
 * setting that does not fit stays in view (the row does not close it until it is fixed). */
function ManageFold({ keepOpen = false, children }: { keepOpen?: boolean; children: ReactNode }) {
  const t = useT()
  const id = useId()
  const [opened, setOpen] = useState(false)
  const open = opened || keepOpen
  return (
    <div data-testid="team-link-manage-fold">
      <div className="-ml-2.5">
        <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={id} onClick={() => { if (!keepOpen) setOpen(!open) }} data-testid="team-link-manage">
          {t('teamLink.manage')} <ChevronDown size={14} className={clsx('transition-transform', open && 'rotate-180')} aria-hidden />
        </Button>
      </div>
      <div id={id} hidden={!open} className="mt-3 space-y-5" data-testid="team-link-manage-panel">
        {open && children}
      </div>
    </div>
  )
}

/** The one primary action: copy the ready-made message (it ends with the link). Full width on a phone. On a phone with
 * a share sheet (lib/share.ts: the app's, or the browser's) it sends the message there instead ("메시지 보내기": KakaoTalk,
 * Slack, a text message; QA TC-271), and copying stays one quiet press under it. A sheet that cannot open says so and
 * points at that press: copying by itself after the sheet's answer would copy nothing in WebKit (the press is spent). */
function CopyPrimary({ text, label, disabled, onSent, quiet = false }: { text: string; label: string; disabled?: boolean; onSent?: () => void; quiet?: boolean }) {
  const t = useT()
  const { copied: copiedAny, copy: copyText } = useCopy()
  // "Copied" is for the words that were copied: an edit (or an emptied box) brings the label back (QA TC-2846)
  const [copiedText, setCopiedText] = useState<string | null>(null)
  const copied = copiedAny && copiedText === text && !disabled
  const copy = (s: string) => { setCopiedText(s); return copyText(s) }
  const phone = useMediaQuery(SHARE_PHONE_QUERY)
  const [failed, setFailed] = useState(false)
  if (phone && canShareText()) {
    const send = async () => {
      setFailed(false)
      const r = await shareText(text)
      setFailed(r === 'failed')
      // only a sheet that was used: a closed sheet sent nothing
      if (r === 'shared') onSent?.()
    }
    return (
      <div className="mt-3 flex flex-col gap-1" data-testid="team-link-share-actions">
        <Button variant={quiet ? 'secondary' : 'primary'} className="w-full" disabled={disabled} onClick={() => void send()} data-testid="team-link-share">
          <Share size={14} aria-hidden /> {t('teamLink.shareMessage')}
        </Button>
        {failed && <p className="text-center text-label text-warn" role="status" data-testid="team-link-share-failed">{t('teamLink.shareFailed')}</p>}
        <Button variant="ghost" className="w-full" disabled={disabled} onClick={() => { setFailed(false); void copy(text).then((ok) => { if (ok) onSent?.() }) }} data-testid="team-link-copy-message">
          {copied && !disabled ? <Check size={14} className="text-ok" aria-hidden /> : <Copy size={14} aria-hidden />} {copied && !disabled ? t('common.copied') : label}
        </Button>
      </div>
    )
  }
  return (
    <Button variant={quiet ? 'secondary' : 'primary'} className="mt-3 max-sm:w-full" disabled={disabled} onClick={() => void copy(text).then((ok) => { if (ok) onSent?.() })} data-testid="team-link-copy-message">
      {copied && !disabled ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied && !disabled ? t('common.copied') : label}
    </Button>
  )
}

/** A quiet text button that copies (the link alone). */
function CopyQuiet({ text, label, onCopied }: { text: string; label: string; onCopied?: () => void }) {
  const t = useT()
  const { copied, copy } = useCopy()
  return (
    <Button size="sm" variant="ghost" onClick={() => void copy(text).then((ok) => { if (ok) onCopied?.() })} data-testid="team-link-copy-link">
      {copied ? <Check size={14} className="text-ok" aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? t('common.copied') : label}
    </Button>
  )
}

/** Turn the link off, after a confirm: the address already sent stops working for good. */
function RevokeButton({ busy, onRevoke }: { busy: boolean; onRevoke: () => void }) {
  const t = useT()
  return (
    <Button
      size="sm"
      variant="ghost-danger"
      busy={busy}
      data-testid="team-link-revoke"
      onClick={async () => {
        if (await confirmDialog({ title: t('teamLink.revokeTitle'), body: t('teamLink.revokeBody'), confirm: t('teamLink.revoke'), danger: true })) onRevoke()
      }}
    >
      {t('teamLink.revoke')}
    </Button>
  )
}

/** The link's settings: groups, how many people, how long, and a skill to land on. */
function CreateForm({ initial, groups, skills, fixedSkillPath, seatsLeft, planLimit, replacing, folded, busy, onCancel, onCreate }: {
  initial: { groupIds: string[]; skillPath: string | null } | null
  groups: Group[]; skills: SkillInfo[] | null; fixedSkillPath?: string | null
  seatsLeft: number | null; planLimit: number | null; replacing: boolean
  /** the invite step: the button first, the settings (defaults kept) under a collapsed "링크 관리" */
  folded?: boolean
  busy: boolean
  onCancel?: () => void; onCreate: (b: CreateTeamLinkBody) => void
}) {
  const t = useT()
  const id = useId()
  const place = useTeamPlace()
  const [groupIds, setGroupIds] = useState<string[]>(initial?.groupIds ?? [])
  const [uses, setUses] = useState('')
  const [days, setDays] = useState<number>(TEAM_LINK_DEFAULT_DAYS)
  const [skill, setSkill] = useState<string>(initial?.skillPath ?? '')
  const max = Math.min(planLimit ?? TEAM_LINK_MAX_USES, TEAM_LINK_MAX_USES)
  const defaultUses = seatsLeft ?? TEAM_LINK_DEFAULT_USES
  const n = uses.trim() === '' ? null : Number(uses)
  const usesProblem = n !== null && (!Number.isInteger(n) || n < 1 || n > max) ? t('teamLink.usesRule', { max }) : null
  const full = seatsLeft === 0
  // a skill kept from the link before that the admin cannot see any more is not offered again
  const pickedSkill = skill && skills?.some((s) => s.path === skill) ? skill : ''
  const submit = () => {
    if (usesProblem || full) return
    // the wizard's skill; else the picker's; without a picker, the skill the link had
    const skillPath = fixedSkillPath ? fixedSkillPath : skills ? pickedSkill || null : (initial?.skillPath ?? null)
    onCreate({ groupIds, expiresInDays: days as 7 | 14 | 30, ...(n !== null ? { maxUses: n } : {}), ...(skillPath ? { skillPath } : {}) })
  }
  const settings = (
    <>
      {groups.length > 0 && (
        <div>
          <p className="mb-1.5 text-label font-medium">{t('teamLink.groups')}</p>
          <GroupChecks groups={groups} value={groupIds} onChange={setGroupIds} newGroupLink={!folded} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('teamLink.usesField')} hint={t('teamLink.usesHint', { n: defaultUses })} error={usesProblem}>
          <input id={`${id}-uses`} className={inputCls} type="number" inputMode="numeric" min={1} max={max} value={uses} placeholder={String(defaultUses)} onChange={(e) => setUses(e.target.value)} data-testid="team-link-uses-input" />
        </Field>
        <Field label={t('members.validDays')}>
          <select className={inputCls} value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid="team-link-days">
            {TEAM_LINK_DAYS.map((d) => (
              <option key={d} value={d}>
                {t('members.days', { n: d })}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {skills && skills.length > 0 && (
        <Field label={t('teamLink.skillField')} hint={t('teamLink.skillHint')}>
          <select className={inputCls} value={pickedSkill} onChange={(e) => setSkill(e.target.value)} data-testid="team-link-skill">
            <option value="">{t('teamLink.noSkill')}</option>
            {skills.map((s) => (
              <option key={s.path} value={s.path}>
                {/* two skills that read the same (a title and another skill's name) are told apart by their path */}
                {skills.some((o) => o !== s && skillTitle(o) === skillTitle(s)) ? `${skillTitle(s)} · ${place(s.path)}` : skillTitle(s)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <p className="text-xs text-muted">{t('teamLink.memberNote')}</p>
    </>
  )
  const fullNote = full && <p className="text-sm text-warn" data-testid="team-link-full">{t(noSeatsKey())}</p>
  const replaceNote = replacing && <p className="text-xs text-warn">{t('teamLink.replaceNote')}</p>
  const create = (
    <Button variant="primary" className={folded ? 'max-sm:w-full' : undefined} busy={busy} disabled={!!usesProblem || full} onClick={submit} data-testid="team-link-create">
      {replacing ? <RefreshCw size={14} aria-hidden /> : <Plus size={14} aria-hidden />} {replacing ? t('teamLink.replace') : t('teamLink.create')}
    </Button>
  )
  if (folded)
    return (
      <div className="space-y-4" data-testid="team-link-form" data-folded>
        {/* why the button is off stays in view */}
        {fullNote}
        <div>{create}</div>
        {/* a number that does not fit keeps its settings open: the reason the button is off stays readable */}
        <ManageFold keepOpen={!!usesProblem}>
          {settings}
          {replaceNote}
        </ManageFold>
      </div>
    )
  return (
    <div className="space-y-4" data-testid="team-link-form">
      {settings}
      {fullNote}
      {replaceNote}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        )}
        {create}
      </div>
    </div>
  )
}

/** Admin › Members: the team invite link in a popup (the page's "Team invite link" button). The same panel as before,
 * so making the link, copying it or its message, changing it and turning it off work exactly as they did on the page;
 * after "Make invite link" the popup shows the link with its Copy buttons. */
export function TeamLinkDialog({ onClose, onChange }: { onClose: () => void; onChange?: (r: TeamLinkResponse) => void }) {
  const t = useT()
  return (
    <Modal
      open
      onClose={onClose}
      title={t('teamLink.title')}
      width={560}
      footer={
        <Button onClick={onClose} data-testid="team-link-done">
          {t('common.done')}
        </Button>
      }
    >
      <div data-testid="team-link-card">
        <OneLine className="mb-4 text-sm text-muted">{t('teamLink.desc')}</OneLine>
        <TeamLinkPanel onChange={onChange} />
      </div>
    </Modal>
  )
}
