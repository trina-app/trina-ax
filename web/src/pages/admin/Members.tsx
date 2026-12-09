// Members and invites. Invites are links (no mail in v1): pick role and groups, copy the link or show its QR code,
// hand it over any way you like; revoke unused ones. The team invite link (components/onboarding/TeamLinkPanel.tsx) is
// one link for many people, members only, with a ready-made message for KakaoTalk or Slack. Members: role, groups, disable (ends their sessions),
// temporary password reset or a one-time reset link to hand over (both audited; the owner resets only on the server
// Mac), remove. Each person links to the folders they see (Folder permissions › By person); the invite and add dialogs
// preview the folders someone new with that role and those groups will see.
//
// Laid out like the Claude Console's Members: title with the count, one line, Invite on the right, then a search box
// and a Role filter, then a quiet table (name · username · role · "…"). The owner changes a role right
// in the row; every other action, and "Folders they see", is in the row's "…". Below the md width each member is a
// stacked row with the same parts. Invites (the team link and the invite links) stay under the table,
// only the ones that still work (unused, not expired, not revoked); no open link, no section. No guests, no Guests section.
// The owner and the admins see who asked for their account to be deleted (Settings › Profile › 계정 삭제 요청): a badge.
// Removing that person works as for anyone: their personal files go to the owner's archive. The owner removes anyone
// (one confirm); an admin removes members only and types their password again (ReauthDialog). The inbox entry opens
// /admin/members?member=<id>: that person's row is marked and scrolled to.
// A phone (below 768 px; QA TC-377, TC-379, TC-382): Invite is the bar's + and the other ways (Add member, the team
// invite link) its ⋯ (barActions.tsx), not a button block over the list; one full-width search with the Filters icon in
// it; a row says the role in words and opens the person's page, where the owner changes it (and in the row's ⋯ › Edit).
// The team invite link under Invite links is a list row there too (QA TC-390): its name with Copy link only and ⋯ on the
// right, its groups, uses and end date under the name.
// The owner hands the role over from a person's "…" (팀장 넘기기, components/handover/HandoverDialog.tsx) and may flag an
// invite "이 사람이 팀장이에요" (components/handover/LeadInvite.tsx, docs/DECISIONS.md "W6"); a flagged one is listed as
// "팀장 링크 · 받는 사람: …". Under the list, one quiet line (a phone: in the bar's ⋯) "Ask everyone to set up <app> in
// Chrome": the Everyone room opens with a short how-to in its box, a draft the admin sends themselves (lib/chromeAsk.ts).
import { Crown, FolderLock, Gauge, Globe, KeyRound, Link2, LogOut, Pencil, Plus, QrCode as QrIcon, RefreshCw, ShieldOff, Trash2, UserPlus, UserRoundKey, UserRoundX, UserRoundCheck } from 'lucide-react'
import clsx from 'clsx'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { z } from 'zod'
import { cleanLeadFor, type Budget, type CreatedInvite as CreatedInviteSchema, type Group, type Invite, type Locale, type Me, type TeamLink, type User } from '@mycel/shared/api'
import { PRODUCT, TEMP_PASSWORD_TTL_HOURS, tempPasswordCharsOk } from '@mycel/shared'
import { api, API, errorText, isApiError } from '../../lib/api'
import { formatDate, formatDateTime, formatMonthDay, formatShortDateTime, formatUntil } from '../../lib/format'
import { chatTrashDays } from '../../lib/chat-trash'
import { newTemporaryPassword } from '../../lib/temp-password'
import { PASSWORD_MIN } from '../Auth'
import { toast } from '../../store/ui'
import { LOCALES, useLocale, useT, type MessageKey } from '../../i18n'
import { isOwner, useMeStrict } from '../../store/session'
import QrCode from '../../components/QrCode'
import { Badge, Button, CopyButton, Field, IconButton, Modal, TabPanel, confirmDialog, inputCls, noKeyRepeat, useMediaQuery } from '../../components/ui'
import { LanguageSelect } from '../../components/LanguageSelect'
import { PageActions } from '../../components/PageActions'
import { PhoneFilters } from '../../components/PhoneFilters'
import { CompactRow } from '../../components/CompactRow'
import { AdminPageHeader, Card, CountBadge, Loadable, OneLine, passwordRefusal, ReauthDialog, SearchBox, SecretBox, matches, useAction, useActionOk, useFocusAfterRemove, useLoad, useOneAtATime } from './common'
import { FilterPill } from '../../components/usage/FilterPill'
import { MemberMenu, type MemberMenuItem } from './RowMenu'
import { GroupChecks, RoleSelect, type MemberRole } from './people-choices'
import { NewPersonPreview, personViewLink } from './FolderLists'
import { TeamLinkDialog, joinsText } from '../../components/onboarding/TeamLinkPanel'
import { LocalLinkNote } from '../../components/LocalLinkNote'
import { HandoverDialog } from '../../components/handover/HandoverDialog'
import { absoluteUrl, LEAD_DAYS, LeadFlag, LeadMessage, useLeadOffered } from '../../components/handover/LeadInvite'
import { useHandover } from '../../store/handover'
import { useWelcome } from '../../store/welcome'
import { connectionsOnlyFor, loadConnections } from './ai-assignees'
import { PhoneListGroup, PhoneListRow } from '../../components/phone/PhoneList'
import { useAdminBar, useUpTo } from './phoneBar'
import { AdminBarActions, BarAdd, BarMore } from './barActions'
import { confirmOriginKept } from './originKept'
import { loadAdminInvites, readAdmin, useAdminGroups, useAdminRead, useAdminUsersNoAi } from '../../store/adminPeople'
import { GuestsSection } from './Guests'
import { GuestChoiceButtons, GuestChoiceForm, GuestChoicePanel, InviteKindTabs, useGuestChoice, type InviteKind } from '../../components/GuestInviteChoice'
import { BudgetForm, budgetExceeded, budgetLimitText, budgetUsedText, loadBudgets, personBudgets } from './BudgetForm'
import { inviteGuestName } from '../../lib/guests'
import { useProjects } from '../../store/projects'
import { isPrivateChannel } from '../../lib/rooms'
import { useRooms } from '../../store/rooms'
import { askTeamForChrome, copyChromeAsk } from '../../lib/chromeAsk'
import { useRoomsHidden } from '../../lib/teamChat'
import { useRoomTitle } from '../../components/rooms/RoomIcon'

// the row menu lives in RowMenu.tsx (Groups uses it too); importers of Members keep working
export { MemberMenu, type MemberMenuItem }

type CreatedInvite = z.infer<typeof CreatedInviteSchema>

/** "팀장 넘기기" in a person's "…" (docs/DECISIONS.md "W6"): the owner only, to someone active other than themselves who
 * changed their temporary password and signed in at least once (a temporary password that runs out would strand the
 * team: nobody but the server can reset an owner). The server checks the same. */
export function handoverTarget(u: User, me: Me | null): boolean {
  return isOwner(me) && !!me && u.id !== me.user.id && u.role !== 'owner' && u.status === 'active' && !u.mustChangePassword && u.lastSeenAt != null
}

/** Invite links lists only the links that still work (owner 11-15, a lean page): a single-use link nobody used before its
 * end date and that has not stopped by itself (Invite.stopped: a guest link whose room or project is gone, whose maker
 * left it or whose team AI account was removed; the accept refuses it). The server leaves revoked ones out. Who joined
 * through a used one is in the member list and Activity. */
export function openInviteLinks(items: readonly Invite[] | null | undefined, now = Date.now()): Invite[] {
  return (items ?? []).filter((i) => !i.usedAt && !i.stopped && Date.parse(i.expiresAt) > now)
}

/** the team invite link while it works (not past its date, uses left, its maker can still invite); an expired or full
 * one is not listed: the header's team link popup says why and makes a new one */
export function workingTeamLink(link: TeamLink | null | undefined): TeamLink | null {
  return link?.state === 'active' ? link : null
}

export default function Members() {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const act = useAction()
  const actOk = useActionOk()
  // the members and who cannot use AI now ("No AI": no AI connection of their own and none of the team's for them)
  const users = useAdminUsersNoAi()
  const invites = useAdminRead('invites', loadAdminInvites)
  const groups = useAdminGroups()
  // the team's AI connections: the delete confirmation names those only the person may use (ai-assignees.ts)
  const connections = useLoad(loadConnections)
  // the usage limits (the same read as Team settings › Usage limits): a person's own are on their row and their page
  const budgets = useAdminRead('budgets', loadBudgets)
  /** "Usage limit…": the person whose limit the dialog is for, with the limits read again as it opens. A kept list can be
   * up to a minute old (or older while a new read is on its way): one made in Team settings or by another admin just now
   * would be missed, and Save would make a second limit for the same period. The dialog keeps that list while it is
   * open, so a read behind it never turns a new limit into an edit of another. */
  const [limitFor, setLimitFor] = useState<{ user: User; budgets: Budget[] } | null>(null)
  const openLimit = async (u: User) => {
    const list = await act(() => readAdmin('budgets', loadBudgets, { force: true }))
    if (list) setLimitFor({ user: u, budgets: list })
  }
  const [inviteOpen, setInviteOpen] = useState(false)
  const [created, setCreated] = useState<CreatedInvite | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  /** a temporary password to hand over, shown once with the sign-in address and the username */
  const [secret, setSecret] = useState<HandoverInfo | null>(null)
  const [resetting, setResetting] = useState<User | null>(null)
  /** the owner removes someone's authenticator app (a lost phone): their next sign-in is password only, or adds a new one */
  const [mfaResetting, setMfaResetting] = useState<User | null>(null)
  /** an admin removing a member: asked for their password first (`off`: the AI connections the delete switches off) */
  const [removing, setRemoving] = useState<{ user: User; off: string[]; sharedChats: number } | null>(null)
  const [resetLink, setResetLink] = useState<{ name: string; url: string; expiresAt: string } | null>(null)
  const [editing, setEditing] = useState<User | null>(null)
  /** 팀장 넘기기: the person the confirm is for */
  const [handingOver, setHandingOver] = useState<User | null>(null)
  // the card of who joined with my lead link: the confirm then says for whom that link was
  const leadCard = useHandover((s) => s.state?.card ?? null)
  useLeadOffered()
  // the person an inbox entry points at (?member=<id>): marked, and scrolled to once
  const [params] = useSearchParams()
  const focusId = params.get('member')
  const initialRole = params.get('role')
  const scrolled = useRef<string | null>(null)
  const focusRow = useCallback((el: HTMLElement | null) => {
    if (!el || scrolled.current === focusId) return
    scrolled.current = focusId
    el.scrollIntoView?.({ block: 'center' })
  }, [focusId])
  /** asked for their account to be deleted (the owner's and the admins' lists) */
  const requested = (u: User) => !!users.data?.deletionRequested?.includes(u.id)
  /** connected a Google account to sign in with (Sign in with Google; GET /api/admin/users `google`) */
  const google = (u: User) => !!users.data?.google?.includes(u.id)
  const navigate = useNavigate()
  // "Ask everyone to set up Chrome": a draft in the Everyone room, or the same text copied while the team hides its chat
  // rooms (lib/chromeAsk.ts)
  const roomsHidden = useRoomsHidden()
  const askChrome = () => void (roomsHidden ? copyChromeAsk(t) : askTeamForChrome(t, navigate))
  // the team invite link: made and managed in a popup (TeamLinkDialog); the page lists it under the members
  const teamLink = useLoad(() => api.call(API.getTeamLink))
  const [teamLinkOpen, setTeamLinkOpen] = useState(false)
  const revokeTeamLink = async () => {
    if (!(await confirmDialog({ title: t('teamLink.revokeTitle'), body: t('teamLink.revokeBody'), confirm: t('teamLink.revoke'), danger: true }))) return
    if (await actOk(() => api.call(API.revokeTeamLink))) await teamLink.reload()
  }

  const groupName = (id: string) => groups.data?.find((g) => g.id === id)?.name ?? '?'
  // a guest invite's one place: by name when this page knows it (a project, a room I am in), else the kind
  const projectsById = useProjects((st) => st.byId)
  const myRooms = useRooms((st) => st.rooms)
  const roomTitle = useRoomTitle()
  const guestWhere = (pl: NonNullable<Invite['guestPlace']>) => {
    const room = pl.kind === 'room' ? myRooms.find((r) => r.id === pl.id) : undefined
    // the place's name comes with the link (Invite.guestPlace.name; an older server sent a project's only); a room
    // with no name of its own: its title when I am in it (guest walkthrough S8)
    const name = pl.name || (pl.kind === 'project' ? projectsById[pl.id]?.name : room && roomTitle(room))
    // the server's name is a room's own (a private channel); a title from my rooms list is a group DM's unless it has one
    const groupDm = pl.kind === 'room' && !pl.name && !!room && !isPrivateChannel(room)
    // a guest's room is always a group room: a private channel when it has a name of its own, else a group chat. So a
    // room the server sent no name for (and I am not in) is a group chat, not "a private channel or group chat"
    return name ? t(pl.kind === 'room' ? (groupDm ? 'guest.admin.roomGroup' : 'guest.admin.room') : 'guest.admin.project', { place: name }) : t(pl.kind === 'room' ? 'guest.admin.inviteRoomGroup' : 'guest.admin.inviteProject')
  }
  // only the links that still work: a used or expired one says nothing new (the person is in the lists below)
  const openInvites = invites.data && openInviteLinks(invites.data)
  // a phone: one card per member instead of a squeezed table (the same query as Tailwind's md)
  const phone = useMediaQuery('(max-width: 767.98px)')
  /** the owner and yourself have no actions here; an admin is managed by the owner only */
  const canManage = (u: User) => u.role !== 'owner' && u.id !== me.user.id && (u.role !== 'admin' || isOwner(me))

  const resetPassword = (u: User) => setResetting(u)
  /** One-time link (24 h) the person opens to choose a new password; no email, the admin hands it over. */
  const createResetLink = async (u: User) => {
    if (!(await confirmDialog({ title: t('members.resetLinkConfirm', { name: u.name }), body: t('members.resetLinkBody'), confirm: t('members.resetLinkCreate') }))) return
    const r = await act(() => api.call(API.createResetLink, { params: { id: u.id } }))
    if (r) setResetLink({ name: u.name, url: /^https?:\/\//.test(r.url) ? r.url : `${location.origin}${r.url.startsWith('/') ? '' : '/'}${r.url}`, expiresAt: r.expiresAt })
  }
  /** Sign in with Google: the person's Google account no longer signs them in (the server's people rules: never the
   * owner or yourself, only the owner acts on admins); they keep their sessions and can connect one again */
  const disconnectGoogle = async (u: User) => {
    if (!(await confirmDialog({ title: t('members.googleDisconnectTitle', { name: u.name }), body: t('members.googleDisconnectBody'), confirm: t('members.googleDisconnect'), danger: true }))) return
    if (await actOk(() => api.call(API.disconnectUserGoogle, { params: { id: u.id } }), t('members.googleDisconnected'))) await users.reload()
  }
  const toggleDisabled = async (u: User) => {
    const disabling = u.status === 'active'
    // an admin who leaves could see the team invite link: their own link ends with them, someone else's may need replacing
    const body = u.role === 'admin' ? <><p>{t('members.disableBody')}</p><p className="mt-2" data-testid="disable-team-link-hint">{t('teamLink.adminHint')}</p></> : t('members.disableBody')
    if (disabling && !(await confirmDialog({ title: t('members.disableTitle', { name: u.name }), body, confirm: t('members.disable'), danger: true }))) return
    if (await act(() => api.call(API.updateUser, { params: { id: u.id }, body: { status: disabling ? 'disabled' : 'active' } }))) void users.reload()
  }
  /** the owner removes anyone listed; an admin only a member (the server checks the role again at the moment) */
  const canRemove = (u: User) => isOwner(me) || u.role === 'member' || u.role === 'guest'
  // personal files are archived for the owner either way; the text only says that this person asked. AI connections
  // only this person may use are switched off by the delete (never given to the whole team): named in one more line
  // the chats this person shared with people and groups that others wrote in are deleted with the account (docs/DECISIONS.md
  // "Chats shared with people and groups", Drive's rule): how many, and that disabling keeps them
  const removeBody = (u: User, off: string[], sharedChats = 0) => {
    const due = users.data?.deletionDue?.[u.id]
    const text = requested(u) ? (due ? t('accountDeletion.removeBodyDue', { name: u.name, date: formatDate(due, locale) }) : t('accountDeletion.removeBody', { name: u.name })) : t('members.removeBody', { days: chatTrashDays(me) })
    if (!off.length && !sharedChats) return text
    return (
      <>
        <p>{text}</p>
        {sharedChats > 0 && <p className="mt-2" data-testid="member-delete-shared-chats">{t('members.removeSharedChats', { n: sharedChats })}</p>}
        {off.length > 0 && <p className="mt-2" data-testid="member-delete-ai-off">{t('members.removeAiOff', { names: off.join(', ') })}</p>}
      </>
    )
  }
  const remove = async (u: User) => {
    const off = connectionsOnlyFor(connections.data, { subjectType: 'user', subjectId: u.id })
    // (a count that can't be read leaves its line out: the delete itself is unchanged)
    const sharedChats = await api.call(API.userSharedChats, { params: { id: u.id } }).then((r) => r.sharedChats, () => 0)
    // an admin types their password again in the dialog below
    if (!isOwner(me)) return setRemoving({ user: u, off, sharedChats })
    if (!(await confirmDialog({ title: t('members.removeTitle', { name: u.name }), body: removeBody(u, off, sharedChats), confirm: t('common.delete'), danger: true }))) return
    if (await actOk(() => api.call(API.deleteUser, { params: { id: u.id }, body: {} }))) { if (off.length) void connections.reload(); await users.reload() }
  }
  /** The actions used less often, for the rows this viewer manages (canManage): on a phone in the card's "…" menu with
   * the others, on a wide screen in the row's "…" menu next to Edit and Reset password, so the row keeps one line. */
  const moreActions = (u: User): MemberMenuItem[] => [
    { label: t('members.resetLinkButton'), icon: <UserRoundKey size={14} aria-hidden />, onSelect: () => void createResetLink(u), testId: `reset-link-${u.username}` },
    ...(isOwner(me) && users.data?.mfaOn?.includes(u.id) ? [{ label: t('members.mfaReset'), icon: <ShieldOff size={14} aria-hidden />, onSelect: () => setMfaResetting(u), testId: `mfa-reset-${u.username}` }] : []),
    ...(google(u) ? [{ label: t('members.googleDisconnect'), icon: <LogOut size={14} aria-hidden />, onSelect: () => void disconnectGoogle(u), testId: `google-disconnect-${u.username}` }] : []),
    u.status === 'active'
      ? { label: t('members.disable'), icon: <UserRoundX size={14} aria-hidden />, onSelect: () => void toggleDisabled(u), testId: `disable-member-${u.username}` }
      : { label: t('members.enable'), icon: <UserRoundCheck size={14} aria-hidden />, onSelect: () => void toggleDisabled(u), testId: `enable-member-${u.username}` },
    ...(handoverTarget(u, me) ? [{ label: t('handover.menu'), icon: <Crown size={14} aria-hidden />, onSelect: () => setHandingOver(u), testId: `handover-member-${u.username}` }] : []),
    ...(canRemove(u) ? [{ label: t('common.delete'), icon: <Trash2 size={14} aria-hidden />, onSelect: () => void remove(u), danger: true, testId: `delete-member-${u.username}` }] : []),
  ]
  // an invite is revoked at once, with no confirm dialog: one at a time, a held key does not repeat it, and the focus goes
  // to the list's title (the next row's button is another revoke)
  const invitesTitle = useRef<HTMLHeadingElement>(null)
  // (with no link left the list goes away: then to the Invite button)
  const inviteFocus = useFocusAfterRemove(invites.data, () => invitesTitle.current ?? document.querySelector<HTMLElement>('[data-testid="invite-new"]'))
  const revoking = useOneAtATime<string>()
  const revoke = (i: Invite) =>
    revoking.run(i.id, async () => {
      if (!(await actOk(() => api.call(API.revokeInvite, { params: { id: i.id } })))) return
      inviteFocus.removed(0)
      await invites.reload()
    })

  // search and role filter (like the Claude Console's Members): they narrow what is loaded, nothing is asked again
  const [query, setQuery] = useState('')
  // ?role=guest (Admin Home's Guests card) opens the list filtered to guests
  const [roleFilter, setRoleFilter] = useState<RoleFilter>(() => (initialRole === 'guest' ? 'guest' : 'all'))
  const q = query.trim().toLocaleLowerCase(locale)
  const shown = (list: User[]) => list.filter((u) => (roleFilter === 'all' || u.role === roleFilter) && matches(q, locale, u.name, u.username, u.email))
  /** the owner changes roles (members ↔ admins) right in the row, on anyone but themselves; everyone else reads it */
  const roleEditable = (u: User) => isOwner(me) && u.role !== 'owner' && u.id !== me.user.id
  const roleBusy = useOneAtATime<string>()
  const changeRole = (u: User, role: MemberRole) =>
    roleBusy.run(u.id, async () => {
      const r = await act(() => api.call(API.updateUser, { params: { id: u.id }, body: { role } }))
      if (!r) return
      toast({ level: 'success', text: t('members.roleChanged', { name: u.name, role: t(`role.${r.role}`) }) })
      // an admin made a member could see the team invite link: suggest replacing it (as the edit dialog does)
      if (u.role === 'admin' && r.role === 'member') toast({ level: 'info', text: t('teamLink.adminHint') })
      await users.reload()
    })
  /** `compact`: a phone's person page, where the role sits on the right of its row as plain words (a choice for the
   * owner); `words`: a phone's list row, the role in words only (the row opens the person's page to change it) */
  const roleCell = (u: User, compact = false, words = false) =>
    roleEditable(u) && !words ? (
      <InlineRole user={u} busy={roleBusy.busy === u.id} onChange={(r) => void changeRole(u, r)} compact={compact} />
    ) : (
      // compact: the size the select has on a touch screen (16 px there, index.css), so the rows' roles line up
      <span className={compact ? 'px-2 text-sm text-ink [@media(pointer:coarse)]:text-base' : 'text-sm text-ink'} data-testid={`member-role-${u.username}`}>
        {t(`role.${u.role}`)}
      </span>
    )
  const rolePill = (
    <FilterPill
      label={t('members.role')}
      value={roleFilter}
      onChange={setRoleFilter}
      options={[
        { value: 'all', label: t('members.roleAll') },
        { value: 'owner', label: t('role.owner') },
        { value: 'admin', label: t('role.admin') },
        { value: 'member', label: t('role.member') },
        { value: 'guest', label: t('guest.admin.title') },
      ]}
      testId="member-role-filter"
    />
  )
  /** A person's own usage limits, quiet under their name: "1,000,000 tokens a month", and "Over limit" once used up.
   * Nothing for someone without one (the team's and their groups' limits stay in Team settings). */
  const limitLine = (u: User) => {
    const mine = personBudgets(budgets.data, u.id)
    if (!mine.length) return null
    return (
      <span className="mt-0.5 block text-xs text-faint" data-testid={`member-limit-${u.username}`}>
        {mine.map((b) => budgetLimitText(t, locale, b)).join(' · ')}
        {mine.some(budgetExceeded) && <> · <span className="text-danger" data-testid={`member-over-limit-${u.username}`}>{t('budgets.over')}</span></>}
      </span>
    )
  }
  /** Every row's "…": the folders this person sees and their usage limit (anyone's: the owner and the admins set limits,
   * their own too), then the actions on the people this viewer manages. */
  const menuItems = (u: User): MemberMenuItem[] => [
    { label: t('accessView.membersLink'), icon: <FolderLock size={14} aria-hidden />, onSelect: () => navigate(personViewLink({ person: u.id })), testId: 'member-access-link' },
    { label: t('budgets.memberMenu'), icon: <Gauge size={14} aria-hidden />, onSelect: () => void openLimit(u), testId: `member-usage-limit-${u.username}` },
    ...(canManage(u)
      ? [
          { label: t('common.edit'), icon: <Pencil size={14} aria-hidden />, onSelect: () => setEditing(u), testId: `edit-member-${u.username}` },
          { label: t('members.reset'), icon: <KeyRound size={14} aria-hidden />, onSelect: () => resetPassword(u), testId: `reset-password-${u.username}` },
          ...moreActions(u),
        ]
      : []),
  ]

  // a phone: a person's own page (/admin/members/<id>), pushed from their row (adminScreens.ts): who they are, their
  // role, groups and folders, and what can be done (delete last). The list stays under it, hidden, with its place
  const sub = useParams().sub
  const upTo = useUpTo()
  const person = phone && sub ? users.data?.items.find((u) => u.id === sub) : undefined
  const personGone = phone && !!sub && !!users.data && !person
  useEffect(() => { if (personGone) upTo('/admin/members') }, [personGone]) // eslint-disable-line react-hooks/exhaustive-deps
  useAdminBar(person?.name ?? null)
  const personPage = person && (() => {
    const u = person
    // (Folders they see and Usage limit have their own rows above)
    const actions = canManage(u) ? menuItems(u).filter((a) => a.testId !== 'member-access-link' && !a.testId?.startsWith('member-usage-limit-')) : []
    const mine = personBudgets(budgets.data, u.id)
    const noAi = users.data?.noAi?.includes(u.id) ?? false
    return (
      <div className="-mx-4" data-testid="member-page" data-user={u.username}>
        <div className="px-4">
          <h2 className="text-title font-semibold break-words text-ink">{u.name}</h2>
          <p className="mt-0.5 text-sm break-all text-muted">{[u.username, u.email].filter(Boolean).join(' · ')}</p>
          {(u.status === 'disabled' || requested(u) || u.mustChangePassword || noAi || google(u)) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5"><AttentionBadges user={u} noAi={noAi} noAiUntil={users.data?.noAiUntil?.[u.id]} requested={requested(u)} deletionDue={users.data?.deletionDue?.[u.id]} />{google(u) && <GoogleBadge user={u} />}</div>
          )}
        </div>
        <PhoneListGroup>
          <PhoneListRow title={t('members.role')} end={roleCell(u, true)} testId="member-page-role" />
          <PhoneListRow title={t('admin.groups')} value={u.groupIds.map(groupName).join(', ') || t('members.noGroups')} testId="member-page-groups" />
          <PhoneListRow title={t('accessView.membersLink')} to={personViewLink({ person: u.id })} testId="member-page-folders" />
          {/* their own limit: what is used of it this period (two limits: how many), opens the same dialog as the "…" */}
          {u.role !== 'guest' && <PhoneListRow wrap chevron onClick={() => void openLimit(u)} testId="member-page-limit"
            title={<>{t('budgets.row')}<span className={clsx('block text-xs', mine.some(budgetExceeded) ? 'text-danger' : 'text-muted')} data-testid="member-page-limit-value">{mine.length === 0 ? t('budgets.noLimit') : mine.length === 1 ? budgetUsedText(t, locale, mine[0]!) : t('budgets.count', { n: mine.length })}</span></>} />}
          <PhoneListRow title={t('members.lastSeen')} value={u.lastSeenAt ? formatDateTime(u.lastSeenAt, locale) : '—'} />
        </PhoneListGroup>
        {actions.length > 0 && (
          <PhoneListGroup testId="member-page-actions">
            {[...actions.filter((a) => !a.danger), ...actions.filter((a) => a.danger)].map((a) => (
              <PhoneListRow key={a.testId} icon={a.icon} title={<span className={a.danger ? 'text-danger' : 'text-ink'}>{a.label}</span>} onClick={a.onSelect} testId={a.testId} />
            ))}
          </PhoneListGroup>
        )}
      </div>
    )
  })()

  // the team invite link's row (under Invite links): its details, Copy link only and its "…" (to change it or turn it off)
  // the Role filter's Guests: the guest links only (no team link, no member links)
  const guestsOnly = roleFilter === 'guest'
  const link = guestsOnly ? null : workingTeamLink(teamLink.data?.link)
  const listedInvites = guestsOnly ? openInvites?.filter((i) => i.role === 'guest') : openInvites
  const linkDetails = link && (
    <>
      {/* which groups everyone who joins is put in, in words (QA TC-458) */}
      {joinsText(t, link.groupIds, groups.data ?? [])} · {t('teamLink.uses', { used: link.uses, max: link.maxUses })} ·{' '}
      {t('teamLink.until', { date: formatUntil(link.expiresAt, locale) })}
    </>
  )
  const linkCopy = link?.url && <CopyButton text={link.url} label={t('rooms.menu.copyLink')} showLabel className="border border-line" />
  const linkMenu = (
    <MemberMenu
      name={t('teamLink.title')}
      items={[
        { label: t('members.teamLinkOpen'), icon: <Pencil size={14} aria-hidden />, onSelect: () => setTeamLinkOpen(true), testId: 'team-link-row-open' },
        { label: t('teamLink.revoke'), icon: <Trash2 size={14} aria-hidden />, onSelect: () => void revokeTeamLink(), danger: true, testId: 'team-link-row-revoke' },
      ]}
    />
  )

  return (
    <>

      {personPage}
      <div hidden={!!personPage} className="contents">
      <AdminPageHeader
        title={
          <>
            {t('members.title')}
            {/* the active team members, as Admin Home counts them: guests have their own list below and take no seat, a
                disabled account is in the list with its badge but is not counted (audit 2026-12-02 #49) */}
            <CountBadge n={users.data?.items.filter((u) => u.role !== 'guest' && u.status === 'active').length} testId="members-count" />
          </>
        }
        desc={t('members.pageDesc')}
        testId="members-header"
        // one main button with the other ways beside it (a phone: the bar's + and ⋯, below)
        actions={phone ? undefined : (
          <PageActions
            menuLabel={t('members.inviteMore')}
            primary={{ label: t('members.inviteToTeam'), icon: <Plus size={14} aria-hidden />, onSelect: () => setInviteOpen(true), testId: 'invite-new' }}
            more={[
              { label: t('members.add'), icon: <UserPlus size={14} aria-hidden />, onSelect: () => setAddOpen(true), testId: 'member-add' },
              { label: t('teamLink.title'), icon: <Link2 size={14} aria-hidden />, onSelect: () => setTeamLinkOpen(true), testId: 'team-link-open' },
            ]}
          />
        )}
        // a phone: one full-width search with the Filters icon in it (components/PhoneFilters.tsx)
        controls={
          phone ? (
            <SearchBox value={query} onChange={setQuery} label={t('members.search')} testId="member-search" end={<PhoneFilters icon active={roleFilter === 'all' ? 0 : 1} testId="member-filters">{rolePill}</PhoneFilters>} />
          ) : (
            <>
              <SearchBox value={query} onChange={setQuery} label={t('members.search')} testId="member-search" className="sm:w-80" />
              <PhoneFilters active={roleFilter === 'all' ? 0 : 1} testId="member-filters">{rolePill}</PhoneFilters>
            </>
          )
        }
      />
      {/* a phone: Invite is the bar's +, the other ways its ⋯ (not while a person's page is on show) */}
      {phone && !personPage && (
        <AdminBarActions>
          <BarMore
            label={t('members.inviteMore')}
            testId="invite-new-more"
            items={[
              { label: t('members.add'), icon: <UserPlus size={18} aria-hidden />, onSelect: () => setAddOpen(true), testId: 'member-add' },
              { label: t('teamLink.title'), icon: <Link2 size={18} aria-hidden />, onSelect: () => setTeamLinkOpen(true), testId: 'team-link-open' },
              { label: t(roomsHidden ? 'chromeGuide.copy' : 'chromeGuide.ask', { product: PRODUCT.displayName }), icon: <Globe size={18} aria-hidden />, onSelect: askChrome, testId: 'members-ask-chrome' },
            ]}
          />
          <BarAdd label={t('members.inviteToTeam')} onClick={() => setInviteOpen(true)} testId="invite-new" />
        </AdminBarActions>
      )}
      {/* owners and admins without two-step sign-in yet: a reminder to send them */}
      {/* the Role filter's Guests: only the guests' list below */}
      <section className="mb-8" aria-label={t('members.title')} hidden={roleFilter === 'guest'}>
        <Loadable state={users}>
          {({ items, noAi, noAiUntil }) => {
            const list = shown(items.filter((u) => u.role !== 'guest'))
            if (!list.length)
              return (
                <p className="border-y border-line py-6 text-sm text-faint" data-testid="members-no-match">
                  {t('members.noMatch')}
                </p>
              )
            // a phone: one compact row per member (components/CompactRow.tsx): the name, the role on the right in words
            // (QA TC-382: no select in a row; the owner changes it on the person's page or in ⋯ › Edit) and "…"; a
            // second line only for what it adds: the username when it is not the name, the email the search found,
            // what needs a look
            return phone ? (
              <ul className="divide-y divide-line border-y border-line" data-testid="members-list">
                {list.map((u) => {
                  const lower = (x: string) => x.toLocaleLowerCase(locale)
                  const username = lower(u.username) !== lower(u.name)
                  const byEmail = !!q && !!u.email && matches(q, locale, u.email) && !matches(q, locale, u.name, u.username)
                  const over = personBudgets(budgets.data, u.id).some(budgetExceeded)
                  const flagged = u.status === 'disabled' || requested(u) || u.mustChangePassword || !!noAi?.includes(u.id) || over || google(u)
                  return (
                    <CompactRow
                      key={u.id}
                      onOpen={() => navigate(`/admin/members/${u.id}`)}
                      rowRef={u.id === focusId ? focusRow : undefined}
                      className={clsx(u.status === 'disabled' && 'opacity-60', u.id === focusId && 'bg-accent-soft')}
                      testId={`member-card-${u.username}`}
                      title={u.name}
                      chip={roleCell(u, true, true)}
                      second={(username || byEmail || flagged) && (
                        <>
                          {username && <span className="truncate">{u.username}</span>}
                          {byEmail && <span className="truncate" data-testid={`member-email-${u.username}`}>{u.email}</span>}
                          <AttentionBadges user={u} noAi={!!noAi?.includes(u.id)} noAiUntil={noAiUntil?.[u.id]} requested={requested(u)} deletionDue={users.data?.deletionDue?.[u.id]} />
                          {google(u) && <GoogleBadge user={u} />}
                          {over && <span className="shrink-0 text-danger" data-testid={`member-over-limit-${u.username}`}>{t('budgets.over')}</span>}
                        </>
                      )}
                      menu={<MemberMenu name={u.name} items={menuItems(u)} />}
                    />
                  )
                })}
              </ul>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="members-table">
                  <thead>
                    <tr className="border-b border-line text-left text-label whitespace-nowrap text-muted">
                      <th scope="col" className="py-2.5 pr-4 font-medium">{t('auth.name')}</th>
                      <th scope="col" className="py-2.5 pr-4 font-medium">{t('auth.username')}</th>
                      <th scope="col" className="py-2.5 pr-4 font-medium">{t('members.role')}</th>
                      <th scope="col" className="hidden py-2.5 pr-4 font-medium xl:table-cell">{t('members.lastSeen')}</th>
                      <th scope="col" className="w-10 py-2.5">
                        <span className="sr-only">{t('files.actions')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {list.map((u) => (
                      <tr key={u.id} ref={u.id === focusId ? focusRow : undefined} className={clsx(u.status === 'disabled' && 'opacity-60', u.id === focusId && 'bg-accent-soft')}>
                        <td className="py-3.5 pr-4">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-ink">{u.name}</span>
                            <AttentionBadges user={u} noAi={!!noAi?.includes(u.id)} noAiUntil={noAiUntil?.[u.id]} requested={requested(u)} deletionDue={users.data?.deletionDue?.[u.id]} />
                            {google(u) && <GoogleBadge user={u} />}
                          </span>
                          {u.groupIds.length > 0 && <span className="mt-0.5 block text-xs text-faint">{u.groupIds.map(groupName).join(', ')}</span>}
                          {limitLine(u)}
                        </td>
                        <td className="py-3.5 pr-4 text-muted">
                          <span className="block">{u.username}</span>
                          {u.email && <span className="block text-xs text-faint">{u.email}</span>}
                        </td>
                        <td className="py-3.5 pr-4">{roleCell(u)}</td>
                        <td className="hidden py-3.5 pr-4 text-xs whitespace-nowrap text-muted xl:table-cell">{u.lastSeenAt ? formatDateTime(u.lastSeenAt, locale) : '—'}</td>
                        <td className="py-3.5 text-right">
                          <MemberMenu name={u.name} items={menuItems(u)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }}
        </Loadable>
        {/* a computer: one quiet line under the list (a phone: the bar's ⋯); a draft in the Everyone room, never sent by itself
            (the team hides its chat rooms: the same text copied, lib/chromeAsk.ts) */}
        {!phone && users.data && (
          <p className="mt-3" data-testid="members-ask-chrome-line">
            <button type="button" className="inline-flex min-h-6 items-center gap-1.5 rounded-md text-label text-muted hover:text-ink hover:underline" onClick={askChrome} data-testid="members-ask-chrome" data-copy={roomsHidden ? '' : undefined}>
              <Globe size={14} aria-hidden />{t(roomsHidden ? 'chromeGuide.copy' : 'chromeGuide.ask', { product: PRODUCT.displayName })}
            </button>
          </p>
        )}
      </section>

      {/* the people from outside the team (docs/DECISIONS.md "Guests: only what they were invited to"); a team with no
          guests has no Guests section at all (owner 11-15: an empty "No guests yet" row is clutter), unless the Role
          filter asks for guests */}
      {users.data && (roleFilter === 'guest' || (roleFilter === 'all' && users.data.items.some((u) => u.role === 'guest'))) && <GuestsSection guests={shown(users.data.items.filter((u) => u.role === 'guest'))} filtered={!!query.trim()} connections={connections.data} focusId={focusId} onChanged={() => users.reload()} onDelete={(u) => void remove(u)} onResetPassword={resetPassword} deletionRequested={users.data.deletionRequested} deletionDue={users.data.deletionDue} />}

      <ScheduleReviews />

      {/* Invite links, quiet and only while one still works: the team link (copy, or "…" to change or turn it off in its
          popup) and the open single-use links (revoke at once); used, expired and revoked links are not listed.
          Making a link happens in the popups of the header buttons. */}
      {(!!link || !!listedInvites?.length) && (
        <section className="mb-8" aria-labelledby="invite-links-title" data-testid="invite-links">
          <h2 id="invite-links-title" ref={invitesTitle} tabIndex={-1} className="text-title-sm font-semibold">
            {t('members.invites')}
          </h2>
          <OneLine className="mt-0.5 mb-2 text-xs text-muted">{t('members.invitesDesc')}</OneLine>
          <div className="divide-y divide-line border-y border-line text-sm">
            {link && (phone ? (
              // a phone (QA TC-390): a list row, as Admin › System's backups: the name with Copy link only and "…" on its
              // right, the details under it across the row (squeezed between the name and the buttons they were one word
              // per line)
              <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-1.5" data-testid="team-link-row">
                <Link2 size={14} className="text-muted" aria-hidden />
                <span className="font-medium break-words">{t('teamLink.title')}</span>
                <span className="flex items-center gap-1">{linkCopy}{linkMenu}</span>
                <p className="col-start-2 col-end-4 pb-1 text-xs text-muted" data-testid="team-link-details">{linkDetails}</p>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5" data-testid="team-link-row">
                <Link2 size={14} className="shrink-0 text-muted" aria-hidden />
                <span className="font-medium">{t('teamLink.title')}</span>
                <span className="min-w-0 flex-1 text-xs text-muted">{linkDetails}</span>
                {linkCopy}
                {linkMenu}
              </div>
            ))}
            {!!listedInvites?.length && (
              <ul className="divide-y divide-line" data-testid="invite-list">
                {listedInvites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2 py-2.5">
                    <Badge>{t(`role.${i.role}`)}</Badge>
                    <span className="min-w-0 flex-1 text-xs text-muted" data-testid={i.leadFor ? 'invite-lead' : undefined}>
                      {i.leadFor ? t('handover.inviteRow', { leadFor: i.leadFor }) : i.guestPlace ? [inviteGuestName(i), guestWhere(i.guestPlace)].filter(Boolean).join(' · ') : joinsText(t, i.groupIds, groups.data ?? [])} · {t('members.expires', { date: formatUntil(i.expiresAt, locale) })}
                    </span>
                    {/* a lead link is the owner's to revoke (the server refuses anyone else) */}
                    {(!i.leadFor || isOwner(me)) && (
                      <Button size="sm" variant="ghost" onClick={() => void revoke(i)} onKeyDown={noKeyRepeat} aria-disabled={revoking.busy !== null || undefined} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50">
                        {t('members.revoke')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
      </div>
      {teamLinkOpen && <TeamLinkDialog onClose={() => setTeamLinkOpen(false)} onChange={(r) => teamLink.setData(r)} />}

      {inviteOpen && (
        <InviteDialog
          groups={groups.data ?? []}
          onClose={() => setInviteOpen(false)}
          onCreated={(c) => {
            setInviteOpen(false)
            setCreated(c)
            void invites.reload()
          }}
          onGuestDone={() => {
            setInviteOpen(false)
            void invites.reload()
          }}
        />
      )}
      {created && <InviteCreated invite={created} onClose={() => setCreated(null)} />}
      {addOpen && (
        <AddMember
          groups={groups.data ?? []}
          onClose={() => setAddOpen(false)}
          onCreated={(u, r) => {
            setAddOpen(false)
            setSecret({ name: u.name, username: u.username, ...r })
            void users.reload()
          }}
        />
      )}
      {editing && (
        <EditMember
          user={editing}
          groups={groups.data ?? []}
          canChangeRole={isOwner(me)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void users.reload()
          }}
        />
      )}
      {resetLink && (
        <Modal open onClose={() => setResetLink(null)} title={t('members.resetLinkFor', { name: resetLink.name })} footer={<Button variant="primary" onClick={() => setResetLink(null)}>{t('common.done')}</Button>}>
          <SecretBox label={t('members.resetLink')} value={resetLink.url} note={t('members.resetLinkNote', { date: formatUntil(resetLink.expiresAt, locale) })} />
          <LocalLinkNote url={resetLink.url} className="mt-2" />
          <div className="mt-3">
            <CopyButton text={resetLink.url} label={t('rooms.menu.copyLink')} showLabel className="border border-line" />
          </div>
        </Modal>
      )}
      {resetting && (
        <ResetPasswordDialog
          user={resetting}
          onClose={() => setResetting(null)}
          onDone={(r) => {
            setSecret({ name: resetting.name, username: resetting.username, ...r })
            setResetting(null)
            void users.reload()
          }}
        />
      )}
      {mfaResetting && (
        <ReauthDialog
          danger
          title={t('members.mfaResetTitle', { name: mfaResetting.name })}
          body={t('members.mfaResetBody')}
          confirm={t('members.mfaResetConfirm')}
          onClose={() => setMfaResetting(null)}
          onConfirm={async (proof) => {
            try {
              await api.call(API.resetUserMfa, { params: { id: mfaResetting.id }, body: { ...proof } })
            } catch (e) {
              const refused = passwordRefusal(e, locale)
              if (refused) return refused
              setMfaResetting(null)
              toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
              return null
            }
            toast({ level: 'success', text: t('members.mfaResetDone', { name: mfaResetting.name }) })
            setMfaResetting(null)
            await users.reload()
            return null
          }}
        />
      )}
      {removing && (
        <ReauthDialog
          danger
          title={t('members.removeTitle', { name: removing.user.name })}
          body={removeBody(removing.user, removing.off, removing.sharedChats)}
          confirm={t('common.delete')}
          onClose={() => setRemoving(null)}
          onConfirm={async (proof) => {
            if (!(await actOk(() => api.call(API.deleteUser, { params: { id: removing.user.id }, body: { ...proof } })))) return
            if (removing.off.length) void connections.reload()
            setRemoving(null)
            await users.reload()
          }}
        />
      )}
      {secret && <Handover {...secret} onClose={() => setSecret(null)} />}
      {limitFor && (
        <BudgetForm
          person={limitFor.user}
          budgets={limitFor.budgets}
          onClose={() => setLimitFor(null)}
          onSaved={() => {
            setLimitFor(null)
            void budgets.reload()
          }}
        />
      )}
      {handingOver && (
        <HandoverDialog
          target={handingOver}
          leadFor={leadCard?.user.id === handingOver.id ? leadCard.leadFor : null}
          onClose={() => setHandingOver(null)}
          onDone={() => {
            void users.reload()
            void invites.reload()
          }}
        />
      )}
    </>
  )
}

type RoleFilter = 'all' | User['role']

/** What needs the admin's eye, next to the name: disabled, a temporary password, no AI (until when, when only a limit
 * keeps them from it). (The role has its own column.) */
function AttentionBadges({ user: u, noAi, noAiUntil, requested = false, deletionDue }: { user: User; noAi: boolean; noAiUntil?: string; requested?: boolean; deletionDue?: string }) {
  const t = useT()
  const locale = useLocale()
  return (
    <>
      {u.status === 'disabled' && <Badge tone="danger">{t('members.disabled')}</Badge>}
      {requested && <span className="inline-flex" data-testid="member-deletion-requested"><Badge tone="danger">{deletionDue ? t('accountDeletion.badgeDue', { date: formatMonthDay(deletionDue, locale) }) : t('accountDeletion.badge')}</Badge></span>}
      {u.mustChangePassword && <TempPasswordBadge user={u} />}
      {noAi && <NoAiBadge until={noAiUntil} />}
    </>
  )
}

/** "Google": this person connected a Google account to sign in with (Sign in with Google). A plain label, not a warning;
 * the address is theirs to see (Settings › Security & devices), never the admin's. */
function GoogleBadge({ user }: { user: User }) {
  const t = useT()
  return (
    <span className="inline-flex" title={t('members.googleBadgeHint')} data-testid={`member-google-${user.username}`}>
      <Badge>{t('members.googleBadge')}</Badge>
      <span className="sr-only">{t('members.googleBadgeHint')}</span>
    </span>
  )
}

/** The role as a small select in the row (the owner's view): member ↔ admin. A change is saved at once; while it is
 * saved a second choice waits (aria-busy, not disabled, so the keyboard focus stays on it). */
function InlineRole({ user, busy, onChange, compact }: { user: User; busy: boolean; onChange: (r: MemberRole) => void; compact?: boolean }) {
  const t = useT()
  // the arrow is every select's own (index.css), so none is drawn here
  return (
    <select
      aria-label={t('members.roleFor', { name: user.name })}
      aria-busy={busy || undefined}
      value={user.role === 'owner' ? 'admin' : user.role}
      onChange={(e) => {
        if (!busy) onChange(e.target.value as MemberRole)
      }}
      // compact (a phone's row): the words and the arrow only, 44 px tall to tap, like a phone's settings value
      className={clsx('cursor-pointer rounded-md text-sm focus-visible:border-accent focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none aria-busy:opacity-60', compact ? 'h-11 border border-transparent bg-transparent pl-2 text-ink hover:bg-hover' : 'h-8 border border-line bg-surface pl-2.5 text-ink hover:bg-hover')}
      data-testid={`member-role-${user.username}`}
    >
      <option value="member">{t('role.member')}</option>
      <option value="admin">{t('role.admin')}</option>
    </select>
  )
}

/** "No AI": this person cannot use any AI connection now (none of their own, none of the team's for them). With
 * `until` (GET /api/admin/users noAiUntil) only a limit keeps them from it: the same badge says until when, and the
 * hint that it comes back by itself. Opens Admin › AI providers, where the owner adds one or assigns one to them. */
export function NoAiBadge({ until }: { until?: string }) {
  const t = useT()
  const locale = useLocale()
  const time = until ? formatShortDateTime(until, locale) : ''
  const hint = until ? t('members.noAiUntilHint', { time }) : t('members.noAiHint')
  return (
    <Link to="/admin/providers" title={hint} className="inline-flex" data-testid="member-no-ai">
      <Badge tone="warn">{until ? t('members.noAiUntil', { time }) : t('members.noAi')}</Badge>
      <span className="sr-only">{hint}</span>
    </Link>
  )
}

/** Scheduled tasks paused until their owners confirm them again (made without the schedule card). Metadata only: the
 * title and the instruction are the person's own words; the owner checks them in Scheduled tasks. Shown
 * only while some task waits. */
function ScheduleReviews() {
  const t = useT()
  const locale = useLocale()
  const state = useLoad(async () => (await api.call(API.listSchedulesAwaitingReview)).items)
  if (!state.data?.length) return null
  const weekday = (n: number) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + n)))
  return (
    <Card title={t('members.scheduleReviews')} desc={t('members.scheduleReviewsDesc')}>
      <ul className="divide-y divide-line rounded-xl border border-line text-sm" data-testid="admin-schedule-reviews">
        {state.data.map((s) => (
          <li key={s.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5" data-testid="admin-schedule-review">
            <span className="font-medium">{s.user.name}</span>
            <span className="text-muted">{t(`schedules.repeat.${s.repeat}` as MessageKey, { time: s.time, date: s.date ?? '', day: String(s.day ?? ''), weekday: weekday(s.weekday ?? 0) })}</span>
            {s.reviewSince && <span className="text-xs text-faint">{t('members.scheduleReviewSince', { date: formatDateTime(s.reviewSince, locale) })}</span>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Invite to team: a team member (a link with a role, groups and how long it works) or a guest (docs/DECISIONS.md "Guests
 * from Admin › Invite to team"): the shared Guest half (components/GuestInviteChoice.tsx, also in "Invite people"): the
 * one place they join, then the guest invite form of the rooms and projects, whose Cancel comes back here. A full plan
 * says so in place of the places. */
function InviteDialog({ groups, onClose, onCreated, onGuestDone }: { groups: Group[]; onClose: () => void; onCreated: (c: CreatedInvite) => void; onGuestDone: () => void }) {
  const t = useT()
  const act = useAction()
  const me = useMeStrict()
  const [kind, setKind] = useState<InviteKind>('member')
  const kinds = useId()
  const guest = kind === 'guest'
  const choice = useGuestChoice(guest)
  const [role, setRole] = useState<MemberRole>('member')
  const [groupIds, setGroupIds] = useState<string[]>([])
  const [days, setDays] = useState(7)
  const [busy, setBusy] = useState(false)
  // 이 사람이 팀장이에요 (the owner, where the server offers it): a member in the team group for 3 days, whatever is set
  // below, so those settings wait while it is ticked
  const offered = useLeadOffered()
  const [lead, setLead] = useState(false)
  const [leadFor, setLeadFor] = useState('')
  const flagged = offered && lead
  const label = cleanLeadFor(leadFor)
  // a lead link puts them in the team group (the server decides, leadInviteShape): the form shows that group ticked
  const welcome = useWelcome((s) => s.progress)
  useEffect(() => {
    if (offered) void useWelcome.getState().load().catch(() => {})
  }, [offered])
  const leadGroupId = welcome?.teamGroup?.id
  const shownGroupIds = flagged ? (leadGroupId && groups.some((g) => g.id === leadGroupId) ? [leadGroupId] : []) : groupIds
  if (choice.place) return <GuestChoiceForm choice={choice} onDone={onGuestDone} />
  return (
    <Modal
      open
      onClose={onClose}
      // titled by what is picked, never "Invite to team" over "Someone from outside the team" (walkthrough N1)
      title={t(guest ? 'guest.invite.title' : 'members.inviteTitleMember')}
      footer={guest ? <GuestChoiceButtons choice={choice} admin onClose={onClose} /> : (
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={flagged && !label}
            data-testid="invite-create"
            onClick={async () => {
              setBusy(true)
              const r = await act(() => api.call(API.createInvite, { body: flagged ? { leadFor: label } : { role, groupIds, expiresInHours: days * 24 } }))
              setBusy(false)
              if (r && flagged) void useHandover.getState().load(true).catch(() => {})
              if (r) onCreated(r)
            }}
          >
            <Plus size={14} aria-hidden /> {t(flagged ? 'handover.makeLink' : 'members.createLink')}
          </Button>
        </>
      )}
    >
      <InviteKindTabs value={kind} onChange={setKind} panels={kinds} />
      {guest ? <GuestChoicePanel choice={choice} panels={kinds} admin /> : (
      <TabPanel base={kinds} value="member" className="space-y-4">
        {offered && <LeadFlag checked={lead} onChecked={setLead} label={leadFor} onLabel={setLeadFor} />}
        <fieldset disabled={flagged} className="space-y-4 disabled:opacity-60" data-testid="invite-settings">
          <Field label={t('members.role')}>
            <RoleSelect value={flagged ? 'member' : role} onChange={setRole} disabled={!isOwner(me)} />
          </Field>
          <div>
            <p className="mb-1.5 text-label font-medium">{t('admin.groups')}</p>
            <GroupChecks groups={groups} value={shownGroupIds} onChange={setGroupIds} />
          </div>
          <Field label={t('members.validDays')}>
            <select className={inputCls} value={flagged ? LEAD_DAYS : days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 3, 7, 14, 30].map((d) => (
                <option key={d} value={d}>
                  {t('members.days', { n: d })}
                </option>
              ))}
            </select>
          </Field>
        </fieldset>
        {flagged ? (
          <p className="text-xs text-muted" data-testid="lead-note">{t('handover.leadNote', { days: LEAD_DAYS })}</p>
        ) : (
          <>
            <p className="text-xs text-muted">{t('members.inviteNote')}</p>
            <NewPersonPreview role={role} groupIds={groupIds} groups={groups} />
          </>
        )}
      </TabPanel>
      )}
    </Modal>
  )
}

function InviteCreated({ invite, onClose }: { invite: CreatedInvite; onClose: () => void }) {
  const t = useT()
  const [qr, setQr] = useState(false)
  const url = absoluteUrl(invite.url)
  // a lead link: the one-person message, for whom and until when (no QR: it is for one person, sent in a chat)
  if (invite.invite.leadFor)
    return (
      <Modal open onClose={onClose} title={t('handover.linkTitle')} footer={<Button onClick={onClose}>{t('common.done')}</Button>}>
        <LeadMessage url={url} leadFor={invite.invite.leadFor} expiresAt={invite.invite.expiresAt} replaced={!!invite.replacedLead} />
        <LocalLinkNote url={url} className="mt-3" />
      </Modal>
    )
  return (
    <Modal open onClose={onClose} title={t('members.inviteReady')} footer={<Button variant="primary" onClick={onClose}>{t('common.done')}</Button>}>
      <SecretBox label={t('members.inviteLink')} value={url} note={t('members.inviteLinkNote')} />
      <LocalLinkNote url={url} className="mt-2" />
      <div className="mt-3 flex gap-2">
        <CopyButton text={url} label={t('rooms.menu.copyLink')} showLabel className="border border-line" />
        <Button size="sm" variant="ghost" onClick={() => setQr((v) => !v)}>
          <QrIcon size={14} aria-hidden /> {t('members.qr')}
        </Button>
      </div>
      {qr && (
        <div className="mt-4 flex justify-center">
          <QrCode text={url} label={t('members.qr')} />
        </div>
      )}
    </Modal>
  )
}

/**
 * "Must change password", or why the member cannot sign in with the temporary password any more: voided after too
 * many wrong tries (anyone can try a guessable desk username) or past its 7 days. Either way: reset the password.
 */
function TempPasswordBadge({ user }: { user: User }) {
  const t = useT()
  const locale = useLocale()
  const tp = user.tempPassword
  const [tone, text, help, testId] = tp?.voided
    ? (['danger', t('members.tempVoided'), t('members.tempVoidedHelp'), 'temp-voided'] as const)
    : tp && Date.parse(tp.expiresAt) <= Date.now()
      ? (['danger', t('members.tempExpired'), t('members.tempExpiredHelp'), 'temp-expired'] as const)
      : (['warn', t('members.mustChange'), tp ? t('members.tempUntil', { date: formatUntil(tp.expiresAt, locale) }) : undefined, 'must-change'] as const)
  return (
    <span className="inline-flex" title={help} data-testid={testId}>
      <Badge tone={tone}>{text}</Badge>
    </span>
  )
}

/** A problem with the temporary password the admin typed (empty, too short, spaces or Hangul), or null. */
function tempPasswordProblem(v: string): MessageKey | null {
  if (!v) return 'members.tempPasswordEmpty'
  if (!tempPasswordCharsOk(v)) return 'members.tempPasswordChars'
  if ([...v].length < PASSWORD_MIN) return 'auth.passwordRule'
  if (v.length > 128) return 'members.tempPasswordLong'
  return null
}

/**
 * A server refusal shown inside the dialog (under the temporary password field when it is about that field), not as a
 * toast far from the field that stays up after the dialog succeeds. Cleared on the next try and on success.
 */
function useDialogError() {
  const t = useT()
  const locale = useLocale()
  const [error, setError] = useState<{ text: string; tempPassword: boolean } | null>(null)
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setError(null)
    try {
      return await fn()
    } catch (e) {
      setError({ text: errorText(e, locale, t('error.network')), tempPassword: isApiError(e, 'validation') && !!e.body.fields?.['body.temporaryPassword'] })
      return undefined
    }
  }
  return { error, clear: () => setError(null), run }
}

/**
 * The temporary password an admin hands over: pre-filled with a memorable one ("tiger4271"), editable, ↻ for another,
 * copy. Spaces are dropped as typed (they would be invisible on the hand-over screen); Hangul and other non-ASCII
 * characters are refused with a hint about the 한/영 key. The server checks it like any new password (8+ characters,
 * not the username, not a common one) and the same characters rule.
 */
function TempPasswordField({ value, onChange, serverError, hint }: { value: string; onChange: (v: string) => void; serverError?: string | null; hint: string }) {
  const t = useT()
  const id = useId()
  const problem = tempPasswordProblem(value)
  const error = problem ? t(problem) : serverError ?? null
  return (
    <div>
      <label htmlFor={`${id}-input`} className="mb-1.5 block text-label font-medium text-ink">
        {t('members.tempPassword')}
      </label>
      <div className="flex items-center gap-1">
        <input
          id={`${id}-input`}
          className={`${inputCls} font-mono`}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\s+/g, ''))}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={128}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-note`}
          data-testid="temp-password"
        />
        <IconButton label={t('members.tempPasswordAnother')} onClick={() => onChange(newTemporaryPassword())} data-testid="temp-password-new">
          <RefreshCw size={15} />
        </IconButton>
        <CopyButton text={value} className="p-2" />
      </div>
      {error ? (
        <span id={`${id}-note`} role="alert" className="mt-1 block text-xs text-danger" data-testid="temp-password-error">
          {error}
        </span>
      ) : (
        <span id={`${id}-note`} className="mt-1 block text-xs text-faint">
          {hint}
        </span>
      )}
    </div>
  )
}

/** A refusal that is not about the temporary password (e.g. the username is taken), at the bottom of the dialog. */
function DialogError({ error }: { error: { text: string; tempPassword: boolean } | null }) {
  if (!error || error.tempPassword) return null
  return (
    <p role="alert" className="text-sm text-danger" data-testid="dialog-error">
      {error.text}
    </p>
  )
}

/** What the admin hands over once: where to sign in, the username, the temporary password and until when it works. */
export interface HandoverInfo { name: string; username: string; password: string; expiresAt: string; signInUrl: string }

/** Shown once after "add member" / "reset password": the sign-in address, username and temporary password. */
function Handover({ name, username, password, expiresAt, signInUrl, onClose }: HandoverInfo & { onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const date = formatUntil(expiresAt, locale)
  const text = t('members.handoverText', { url: signInUrl, username, password, date })
  return (
    <Modal open onClose={onClose} title={t('members.handoverFor', { name })} footer={<Button variant="primary" onClick={onClose}>{t('common.done')}</Button>}>
      <div className="space-y-3" data-testid="handover">
        <SecretBox label={t('members.handoverUrl')} value={signInUrl} testId="handover-url" />
        <SecretBox label={t('auth.username')} value={username} testId="handover-username" large />
        <SecretBox label={t('members.tempPassword')} value={password} testId="handover-password" large />
        <p className="text-xs text-warn" data-testid="handover-note">
          {t('members.tempPasswordNote', { date })}
        </p>
      </div>
      <div className="mt-3">
        <CopyButton text={text} label={t('members.handoverCopy')} showLabel className="border border-line" />
      </div>
    </Modal>
  )
}

function ResetPasswordDialog({ user, onClose, onDone }: { user: User; onClose: () => void; onDone: (r: { password: string; expiresAt: string; signInUrl: string }) => void }) {
  const t = useT()
  const { error, clear, run } = useDialogError()
  const [pw, setPw] = useState(newTemporaryPassword)
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      open
      onClose={onClose}
      title={t('members.resetTitle', { name: user.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!!tempPasswordProblem(pw)}
            data-testid="reset-temp-submit"
            onClick={async () => {
              setBusy(true)
              const r = await run(() => api.call(API.resetPassword, { params: { id: user.id }, body: { temporaryPassword: pw } }))
              setBusy(false)
              if (r) onDone({ password: r.temporaryPassword, expiresAt: r.expiresAt ?? inTempTtl(), signInUrl: r.signInUrl ?? location.origin })
            }}
          >
            {t('members.resetSave')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted">{t('members.resetBody', { name: user.name })}</p>
        <TempPasswordField
          value={pw}
          onChange={(v) => {
            setPw(v)
            clear()
          }}
          serverError={error?.tempPassword ? error.text : null}
          hint={t('members.resetHint')}
        />
        <DialogError error={error} />
      </div>
    </Modal>
  )
}

/** When a temporary password set now stops working (the server's answer is used when it gives one). */
const inTempTtl = () => new Date(Date.now() + TEMP_PASSWORD_TTL_HOURS * 3600_000).toISOString()

function AddMember({ groups, onClose, onCreated }: { groups: Group[]; onClose: () => void; onCreated: (user: User, r: { password: string; expiresAt: string; signInUrl: string }) => void }) {
  const t = useT()
  const { error, clear, run } = useDialogError()
  const me = useMeStrict()
  const [f, setF] = useState(() => ({ name: '', username: '', email: '', role: 'member' as MemberRole, groupIds: [] as string[], password: newTemporaryPassword() }))
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<typeof f>) => {
    setF({ ...f, ...patch })
    clear()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t('members.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!f.name.trim() || !f.username.trim() || !!tempPasswordProblem(f.password)}
            data-testid="add-member-submit"
            onClick={async () => {
              setBusy(true)
              const r = await run(() => api.call(API.createUser, { body: { name: f.name.trim(), username: f.username.trim(), email: f.email.trim() || null, role: f.role, groupIds: f.groupIds, temporaryPassword: f.password } }))
              setBusy(false)
              if (r) onCreated(r.user, { password: r.temporaryPassword, expiresAt: r.expiresAt ?? inTempTtl(), signInUrl: r.signInUrl ?? location.origin })
            }}
          >
            {t('common.create')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('auth.name')}>
          <input className={inputCls} value={f.name} onChange={(e) => set({ name: e.target.value })} data-autofocus data-testid="add-member-name" />
        </Field>
        <Field label={t('auth.username')} hint={t('auth.usernameHint')}>
          <input className={inputCls} value={f.username} onChange={(e) => set({ username: e.target.value })} autoCapitalize="none" data-testid="add-member-username" />
        </Field>
        <TempPasswordField value={f.password} onChange={(password) => set({ password })} serverError={error?.tempPassword ? error.text : null} hint={t('members.tempPasswordHint')} />
        <Field label={t('settings.email')}>
          <input className={inputCls} type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} />
        </Field>
        <Field label={t('members.role')}>
          <RoleSelect value={f.role} onChange={(role) => set({ role })} disabled={!isOwner(me)} />
        </Field>
        <div>
          <p className="mb-1.5 text-label font-medium">{t('admin.groups')}</p>
          <GroupChecks groups={groups} value={f.groupIds} onChange={(groupIds) => set({ groupIds })} />
        </div>
        <NewPersonPreview role={f.role} groupIds={f.groupIds} groups={groups} />
        <DialogError error={error} />
      </div>
    </Modal>
  )
}

function EditMember({ user, groups, canChangeRole, onClose, onSaved }: { user: User; groups: Group[]; canChangeRole: boolean; onClose: () => void; onSaved: () => void }) {
  const t = useT()
  const act = useAction()
  const [name, setName] = useState(user.name)
  const [role, setRole] = useState<MemberRole>(user.role === 'owner' || user.role === 'admin' ? 'admin' : 'member')
  const [groupIds, setGroupIds] = useState(user.groupIds)
  // '' = follows the team default (null on the wire)
  const [language, setLanguage] = useState<Locale | ''>(user.localeChoice ?? '')
  const teamDefault = useMeStrict().team.defaultLocale
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      open
      onClose={onClose}
      title={t('members.editTitle', { name: user.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            onClick={async () => {
              setBusy(true)
              // groups taken off where the folder conversion added this person by name: that access stays, said first
              const leaving = user.groupIds.filter((g) => !groupIds.includes(g)).map((groupId) => ({ userId: user.id, groupId }))
              if (!(await confirmOriginKept(leaving, { title: t('groups.originTitle'), show: t('groups.originShow'), close: t('common.close') }))) { setBusy(false); return }
              const r = await act(() => api.call(API.updateUser, { params: { id: user.id }, body: { name: name.trim(), groupIds, ...(canChangeRole ? { role } : {}), ...(language !== (user.localeChoice ?? '') ? { locale: language || null } : {}) } }))
              setBusy(false)
              // an admin made a member could see the team invite link: suggest replacing it
              if (r && user.role === 'admin' && r.role === 'member') toast({ level: 'info', text: t('teamLink.adminHint') })
              if (r) onSaved()
            }}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('auth.name')}>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('members.role')} hint={canChangeRole ? undefined : t('members.ownerChangesAdmins')}>
          <RoleSelect value={role} onChange={setRole} disabled={!canChangeRole} />
        </Field>
        <Field label={t('settings.language')}>
          <LanguageSelect value={language || 'team'} onChange={(v) => setLanguage(v === 'team' ? '' : v)} testId="member-locale"
            teamDefault={t('settings.languageTeam', { language: LOCALES.find((l) => l.id === teamDefault)?.label ?? teamDefault })} />
        </Field>
        <div>
          <p className="mb-1.5 text-label font-medium">{t('admin.groups')}</p>
          <p className="mb-1.5 text-xs text-faint" data-testid="member-groups-access-note">{t('groups.accessNote')}</p>
          <GroupChecks groups={groups} value={groupIds} onChange={setGroupIds} />
        </div>
      </div>
    </Modal>
  )
}

