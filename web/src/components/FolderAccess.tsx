// "Who can open it" on the Files page (docs/DECISIONS.md "Who can see a folder, in place" and "Who can open it, like
// Drive's Share"): a chip at the end of the breadcrumbs for the folder on screen, and a panel (the chip, or a folder
// row's ⋯ menu "Share"; docs/DECISIONS.md "Share like Google Drive (P1)": the dialog is titled Share "<name>", and Admin ›
// Folder permissions opens the same one). What a member learns is the server's answer (GET /api/files/audience: a count only where they can
// write) or a team project's own count (Project.audience); their own folder says "only you" by its path. The owner and
// admins' chip says the people by its rules ("3명"; the server's split, never sent to members). An admin's panel is
// Drive's Share dialog in our words (pages/admin/FolderSharing.tsx, loaded only for admins): the people and groups who
// can open it, one general access setting, changed in place. A team project's folder and everything inside it are shown,
// not changed, and asked of no admin endpoint (their people follow the project's members). Nothing here decides access.
import { ChevronLeft, UserRound, Users } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Access, AccessTreeNode, FolderAudience, Project } from '@mycel/shared/api'
import { api, API, errorText } from '../lib/api'
import { adminsOnly, chipLabel, chipOf, chipPlace, chipText, panelHeadline, type ChipPlace } from '../lib/folder-access'
import { hasPanel, inProjects } from '../lib/folder-sharing'
import { useFolderName, useFolderWords } from '../lib/folderLabels'
import { useLocale, useT } from '../i18n'
import { accessChanged } from '../store/live'
import { audienceRead, keptAudience } from '../store/teamFiles'
import { isAdmin, useMeStrict } from '../store/session'
import { canManage } from '../lib/stepUp'
import { offersFolderShare, type OwnShare } from '../lib/folder-share'
import { openFileShare } from './FileShareDialog'
import { peopleText } from './FolderShareParts'
import { Button, ErrorNote, Modal, Skeleton } from './ui'

const FolderSharing = lazy(() => import('../pages/admin/FolderSharing'))

/** An admin's tree row of the folder (who sees it, grouped) and how many people rules decide for. */
export interface AdminSelf { self: AccessTreeNode; members: number }

/**
 * The answers a folder's chip and panel need: the server's count where the caller can write (`ask`), and for an admin
 * the tree's row of the folder (for "owner and admins only" and the panel's words; never for their own folder, which
 * the admin endpoints refuse). Asked again when the path changes and when the caller's access changes.
 */
export function useFolderAccess(path: string | null, place: ChipPlace | null, admin: boolean) {
  const t = useT()
  const locale = useLocale()
  const askAudience = place === 'ask'
  // never inside a team project's folder: its people follow the project's members, and no admin endpoint is asked there
  const askSelf = admin && place !== null && place !== 'own' && path !== null && !inProjects(path)
  // the count as last answered for this folder (store/teamFiles.ts) shows at once and is asked again behind it
  const keptNow = () => (askAudience && path !== null ? keptAudience(path) : null)
  const [audience, setAudience] = useState<FolderAudience | null>(keptNow)
  const [self, setSelf] = useState<AdminSelf | null>(null)
  /** the asks that are done (answered or failed): the chip waits for them, so it never shows a number it must take back */
  const [done, setDone] = useState(() => ({ audience: !askAudience || !!keptNow(), self: !askSelf }))
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => accessChanged.on(() => setTick((n) => n + 1)), [])
  useEffect(() => {
    const kept = keptNow()
    setAudience(kept)
    setSelf(null)
    setError(null)
    setDone({ audience: !askAudience || !!kept, self: !askSelf })
    if (path === null) return
    let live = true
    const keep = askAudience ? audienceRead(path) : null
    if (askAudience)
      api.call(API.folderAudience, { query: { path } }).then(
        (r) => {
          keep?.(r)
          if (live) (setAudience(r), setDone((d) => ({ ...d, audience: true })))
        },
        // (a count shown from a moment ago stays: the next visit asks again)
        (e) => (keep?.(null), live && !kept && (setError(errorText(e, locale, t('error.network'))), setDone((d) => ({ ...d, audience: true })))),
      )
    if (askSelf)
      api.call(API.explainAccessTree, { query: { path, limit: 1 } }).then(
        (r) => live && (setSelf({ self: r.self, members: r.members }), setDone((d) => ({ ...d, self: true }))),
        () => live && setDone((d) => ({ ...d, self: true })),
      )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, askAudience, askSelf, tick])
  const ready = done.audience && done.self
  return { audience, self, error, ready, adminsOnly: !!self && adminsOnly(self.self, self.members) }
}

/** The chip for the folder on screen; nothing where a member learns nothing new, while loading, or after a failure.
 * A folder of mine that can be shared says "Shared" (people on it, or on a
 * folder above it) or "Only you see it", and opens the Share dialog (`own`: the Files page's read of it). */
export function FolderAccessChip({ path, access, project, onOpen, own = null, chat = false }: { path: string; access: Access; project: Project | null; onOpen: () => void; own?: OwnShare | null; chat?: boolean }) {
  const me = useMeStrict()
  if (offersFolderShare(path, me.user.id)) return own ? <OwnShareChip path={path} own={own} /> : null
  return <AccessChip path={path} access={access} project={project} onOpen={onOpen} chat={chat} />
}

/** My own folder's chip: Shared (with whom, in its name) or Only you; it opens the dialog */
function OwnShareChip({ path, own }: { path: string; own: OwnShare }) {
  const t = useT()
  const Icon = own.shared ? Users : UserRound
  // only me on the folder, but things inside it have people of their own: said, not "Only you see it" alone
  const inside = !own.shared && (own.inside ?? 0) > 0 ? t('folderAccess.onlyYouSharedInside', { n: own.inside ?? 0 }) : null
  const label = own.shared ? (own.people.length ? t('folderAccess.sharedWith', { people: peopleText(t, own.people) }) : t('files.sharedThrough', { folder: own.through ?? '' })) : inside ?? t('folderAccess.onlyYou')
  return (
    <button
      type="button"
      onClick={() => openFileShare(path)}
      aria-haspopup="dialog"
      aria-label={label}
      title={label}
      className={CHIP}
      data-testid="folder-access-chip"
      data-kind={own.shared ? 'shared' : inside ? 'inside' : 'onlyYou'}
    >
      <Icon size={11} aria-hidden /> {own.shared ? t('files.sharedBadge') : inside ?? t('folderAccess.onlyYou')}
    </button>
  )
}

const CHIP = "relative ml-2 inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-micro font-medium whitespace-nowrap text-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-md:after:absolute max-md:after:-inset-x-1 max-md:after:-inset-y-2.5 max-md:after:content-['']"

/** `chat`: a chat's synced folder, whose people follow the chat (the count says so) */
function AccessChip({ path, access, project, onOpen, chat }: { path: string; access: Access; project: Project | null; onOpen: () => void; chat: boolean }) {
  const t = useT()
  const me = useMeStrict()
  const place = chipPlace(path, { me: me.user.id, access, project })
  // the tree's row is an admin read: only for a sign-in that may manage now (lib/stepUp.ts), never a background 403
  const a = useFolderAccess(path, place, canManage(me))
  const chip = a.ready ? chipOf(place, { audience: a.audience, project, adminsOnly: a.adminsOnly, apart: true, chat }) : null
  if (!chip) return null
  const Icon = chip.kind === 'onlyYou' ? UserRound : Users
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={chipLabel(t, chip)}
      className={CHIP}
      data-testid="folder-access-chip"
      data-kind={chip.kind}
    >
      <Icon size={11} aria-hidden /> {chipText(t, chip)}
    </button>
  )
}

/** An admin changes who can open it in the panel: any team folder with a panel, but not a team project's folder in
 * projects/ or anything inside it (by its path, so a project list that failed to load does not offer it), and not a
 * personal folder. A project made before outside projects/ keeps it (its page sends admins to Admin too). */
export const editableHere = (path: string, place: ChipPlace | null) => place !== null && place !== 'own' && hasPanel(path) && !inProjects(path)

/** Whether a folder row's ⋯ menu offers "Who can open it" (where the chip would show for that folder). */
export function offersFolderAccess(path: string, access: Access, me: string, project: Project | null): boolean {
  return chipPlace(path, { me, access, project }) !== null
}

/**
 * The panel: who can open the folder, as far as the caller may know. Asked again each time it opens. Members: the count
 * and who changes it; their own folder: only them; a team project's folder: its count and that its members decide.
 * Admins: FolderSharing (the people and groups, general access, changed in place), or on a team project's folder and
 * inside it the count apart and the way to its members. "Change there" on a row from a folder above shows that folder
 * here, with the way back; leaving with changes asks first (`guard`).
 */
export function FolderAccessPanel({ target, project, projectOf, onClose, fromAdmin, onSaved, guard: outerGuard }: {
  target: { path: string; access: Access } | null
  project: Project | null
  /** a team project by its folder (the folders shown after "Change there") */
  projectOf?: (path: string) => Project | null
  onClose: () => void
  /** opened from Admin › Folder permissions (admins only): any folder there is shared here, the team root and the top
   * folders too (a team project's folder only by its address: the server refuses it, and the dialog says why) */
  fromAdmin?: boolean
  /** after a save in the dialog */
  onSaved?: (path: string) => void
  /** the caller's copy of the leave question (Admin asks it before its own moves) */
  guard?: MutableRefObject<() => Promise<boolean>>
}) {
  const t = useT()
  const me = useMeStrict()
  const admin = isAdmin(me)
  const nameOf = useFolderName()
  const navigate = useNavigate()
  /** the folders shown after "Change there", the last on screen (admins only; they write everywhere outside users/) */
  const [trail, setTrail] = useState<string[]>([])
  useEffect(() => setTrail([]), [target?.path])
  const path = target ? (trail[trail.length - 1] ?? target.path) : null
  const access: Access = !target ? 'none' : trail.length ? 'write' : target.access
  const proj = !target ? null : trail.length ? (projectOf?.(path!) ?? null) : project
  const place = path !== null ? chipPlace(path, { me: me.user.id, access, project: proj }) : null
  // the panel reads and writes admin endpoints: an owner or admin whose sign-in has not confirmed it's them gets the
  // member's view here (lib/stepUp.ts); Admin asks them to confirm
  const sharing = canManage(me) && path !== null && (fromAdmin ? !path.startsWith('users/') : editableHere(path, place))
  // the count (members, one's own folder, a team project's folder and inside it): never an admin endpoint
  const a = useFolderAccess(!sharing && place ? path : null, place, false)
  const chip = a.ready ? chipOf(place, { audience: a.audience, project: proj, apart: admin }) : null
  /** set by FolderSharing: true when the panel may go (nothing changed, or the admin dropped it) */
  const ownGuard = useRef<() => Promise<boolean>>(async () => true)
  const guard = outerGuard ?? ownGuard
  /** the add field's list: Esc closes it before the panel */
  const list = useRef({ open: false, close: () => {} })
  const close = async () => {
    if (list.current.open) {
      list.current.close()
      return
    }
    if (await guard.current()) onClose()
  }
  /** leave for another page ('' = just close), the leave question already asked */
  const leave = (to: string) => {
    onClose()
    if (to) navigate(to)
  }
  const go = async (to: string) => {
    if (await guard.current()) leave(to)
  }
  const back = async () => {
    if (await guard.current()) setTrail((tr) => tr.slice(0, -1))
  }
  const previous = trail.length > 1 ? trail[trail.length - 2]! : target?.path ?? ''
  const projectFolder = place === 'project' && proj
  /** the sheet's footer, where FolderSharing puts what will happen and its buttons (always in sight, on phones too) */
  const [footerEl, setFooterEl] = useState<HTMLDivElement | null>(null)
  return (
    <Modal open={!!target && (!!place || sharing)} onClose={() => void close()} title={path !== null ? t('folderAccess.title', { name: path === '' ? me.team.name : nameOf(path) }) : t('folderAccess.menu')} width={520} footer={sharing ? <div ref={setFooterEl} className="w-full" data-testid="sharing-footer-slot" /> : undefined}>
      {target && (place || sharing) && path !== null && (
        <div className="space-y-3" data-testid="folder-access-panel" data-path={path}>
          {trail.length > 0 && (
            <button type="button" onClick={() => void back()} className="-mt-1 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm font-medium text-muted hover:text-ink sm:min-h-0" data-testid="folder-access-back">
              <ChevronLeft size={16} aria-hidden /> {t('folderAccess.backTo', { folder: nameOf(previous) })}
            </button>
          )}
          {sharing ? (
            <>
              {projectFolder && <ProjectLines project={proj} admin go={go} />}
              <Suspense fallback={<Skeleton lines={4} />}>
                <FolderSharing key={path} path={path} project={proj} projectOf={projectOf ?? (() => null)} onSwap={(to) => setTrail((tr) => [...tr, to])} onLeave={leave} guard={guard} list={list} footer={footerEl} admin={fromAdmin} onSaved={() => onSaved?.(path)} />
              </Suspense>
            </>
          ) : (
            <>
              {/* no headline once the answers are in without a count (a plugin's managed folder: no write passes there) */}
              {a.error && !chip ? (
                <ErrorNote>{a.error}</ErrorNote>
              ) : !chip ? (
                !a.ready && <Skeleton lines={2} />
              ) : (
                <div>
                  <p className="text-base font-semibold text-ink" data-testid="folder-access-headline">
                    {panelHeadline(t, chip, me.team.name)}
                  </p>
                </div>
              )}
              {place === 'own' && <p className="text-sm text-muted">{t('folderAccess.ownFolder')}</p>}
              {projectFolder && <ProjectLines project={proj} admin={admin} go={go} />}
              {place === 'ask' && !admin && <p className="text-sm text-muted">{t('folderAccess.adminsChange')}</p>}
              {/* inside a team project nothing more: the owner and admins open it only as its members, and Admin › Folder
                  permissions changes nothing there (docs/DECISIONS.md "Project contents only for members") */}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}

/** A team project's folder: whose members decide, #298's own pieces ([Members] for whoever may change them, else who
 * does), and the way to the project. */
function ProjectLines({ project, admin, go }: { project: Project; admin: boolean; go: (to: string) => Promise<void> }) {
  const t = useT()
  const words = useFolderWords()
  return (
    <div className="space-y-1.5 text-sm" data-testid="folder-access-project">
      <p className="text-muted break-keep">{t('folderAccess.project', { name: project.name })}</p>
      {/* #298's own pieces: whoever may change the members gets its dialog (?members=1 opens it only for them); anyone
          else reads who does, as on the project page (the creator by name only while they can) */}
      {!project.membersEditable && (
        <p className="text-muted break-keep" data-testid="folder-access-members-hint">
          {admin
            ? /^projects\/[^/]+$/.test(project.folderPath)
              ? t('projects.membersFolderMissing')
              : t('projects.legacyNote', { folder: words.path(project.folderPath) || t('files.root') })
            : project.creatorChangesMembers && project.createdBy
              ? t('projects.membersByCreator', { name: project.createdBy.name })
              : t('projects.membersByAdmins')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-0.5">
        {project.membersEditable && (
          <Button size="sm" onClick={() => void go(`/projects/${project.id}?members=1`)} data-testid="folder-access-members">
            <Users size={14} aria-hidden /> {t('projects.participants')}
          </Button>
        )}
        <Link
          to={`/projects/${project.id}`}
          onClick={(e) => {
            e.preventDefault()
            void go(`/projects/${project.id}`)
          }}
          className="text-accent-text underline-offset-2 hover:underline"
          data-testid="folder-access-open-project"
        >
          {t('files.openProject')}
        </Link>
      </div>
    </div>
  )
}
