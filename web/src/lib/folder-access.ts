// Who can see a folder, on the Files page (docs/DECISIONS.md "Who can see a folder, in place"): where the chip shows and
// what it says. Words only: what a member may learn is decided by the server (GET /api/files/audience answers a count
// only where they can write), and admins' names come from the admin endpoints.
import type { Access, AccessTreeNode, AudienceSplit, FolderAudience, Project } from '@mycel/shared/api'
import type { MessageKey } from '../i18n'
import { byRoleLine } from './whoByRole'
import { isProjectsFolder } from './projectFolders'

type T = (key: MessageKey, params?: Record<string, string | number>) => string

/** Top folders that only hold folders with rules of their own: a count of the container itself would mislead. */
const CONTAINERS = new Set(['users', 'groups', 'projects', 'connected'])

/**
 * Where a folder's chip comes from, before anything is asked: `own` the caller's own folder (and anything in it),
 * `project` the folder of a team project they see (its `Project.audience`), `ask` a folder they can write (the server's
 * count), or none: the team root, the containers, someone else's personal folder (never listed anyway), a folder they
 * can only read or pass through.
 */
export type ChipPlace = 'own' | 'project' | 'ask'
export function chipPlace(path: string, o: { me: string; access: Access; project?: Project | null }): ChipPlace | null {
  if (path === '' || CONTAINERS.has(path)) return null
  const segs = path.split('/')
  if (segs[0] === 'users') return segs[1] === o.me ? 'own' : null
  if (o.project && !o.project.inTrash && o.project.audience !== undefined) return 'project'
  return o.access === 'write' ? 'ask' : null
}

/** No rule lets a member open it: only the owner and admins can (an admin's tree answer; never for members). */
export const adminsOnly = (self: Pick<AccessTreeNode, 'who'>, members: number) => members > 0 && !self.who.some((w) => w.reason === 'rule' && w.access !== 'none')

/** `people`: how many see it. With `byRole` (the owner and admins only: the server's AudienceSplit), `n` is the people
 * by its rules and `byRole` the owner and admins who see it only by their role; without it, `n` is everyone who sees it,
 * the owner and admins included (a member's answer). `members`: a team project's folder in projects/, whose count is
 * its members only, the owner and admins included only as members (docs/DECISIONS.md "Project contents only for
 * members"): never a role part, never "(팀장·관리자 포함)", never "팀장과 관리자만". */
export type Chip = { kind: 'onlyYou' } | { kind: 'team' } | { kind: 'adminsOnly' } | { kind: 'people'; n: number; byRole?: number; members?: true; chat?: true }

/** A count as a chip: apart when the server split it (nobody by a rule: the owner and admins only). */
const people = (n: number, split: AudienceSplit | undefined): Chip =>
  !split ? { kind: 'people', n } : split.direct === 0 ? { kind: 'adminsOnly' } : { kind: 'people', n: split.direct, byRole: split.byRole }

/** What the chip says, once the answers it needs are here; null while they are not (never a wrong number). `apart`: the
 * chip, which says the server's split when there is one; the panel's headline takes the total as before (the panel is
 * redesigned in its own branch). */
export function chipOf(place: ChipPlace | null, o: { audience?: FolderAudience | null; project?: Project | null; adminsOnly?: boolean; apart?: boolean; chat?: boolean }): Chip | null {
  // a chat's synced folder (who opens it follows the chat): a count says what it counts, the chat's people and admins,
  // as the folder's line and the chat's line do. Always the total, never the owner's and admins' split: the folder's
  // line names the admins in it, and a member and an admin saw two numbers for one folder (post-merge QA)
  const c = chipFor(place, o.chat ? { ...o, apart: false } : o)
  return o.chat && c?.kind === 'people' ? { ...c, chat: true } : c
}
function chipFor(place: ChipPlace | null, o: { audience?: FolderAudience | null; project?: Project | null; adminsOnly?: boolean; apart?: boolean }): Chip | null {
  if (place === 'own') return { kind: 'onlyYou' }
  if (place === 'project') {
    if (o.project?.audience === undefined) return null
    // projects/<name>: its members, nobody by role; a project made before outside projects/ is an ordinary folder
    if (isProjectsFolder(o.project.folderPath)) return { kind: 'people', n: o.project.audience, members: true }
    return people(o.project.audience, o.apart ? o.project.audienceSplit : undefined)
  }
  if (place !== 'ask' || o.audience?.people === undefined) return null
  if (o.adminsOnly) return { kind: 'adminsOnly' }
  return o.audience.everyone ? { kind: 'team' } : people(o.audience.people, o.apart ? o.audience.split : undefined)
}

/** The chip's words: "나만 봐요", "팀 전체가 봐요", "팀장과 관리자만", "3명" (by its rules: the owner and admins apart),
 * "6명이 봐요" (everyone, a member's count). */
export function chipText(t: T, c: Chip): string {
  if (c.kind === 'onlyYou') return t('folderAccess.onlyYou')
  if (c.kind === 'team') return t('folderAccess.team')
  if (c.kind === 'adminsOnly') return t('accessTree.who.adminsOnly')
  return c.byRole !== undefined ? t('folderAccess.direct', { n: c.n }) : t(c.chat ? 'folderAccess.peopleChat' : 'folderAccess.people', { n: c.n })
}

/** The panel's headline (a chip without the split): a count says the owner and admins are in it, except a team
 * project's members (the owner and admins are in it only as members). */
export function headlineText(t: T, c: Chip): string {
  return c.kind === 'people' ? t(c.members ? 'folderAccess.people' : c.chat ? 'folderAccess.peopleChat' : 'folderAccess.peopleAll', { n: c.n }) : chipText(t, c)
}

/** The "Who can open it" panel's headline, in its one verb: "6 people can open it (owner and admins included)" (a
 * member's total), "3 people can open it" (the owner and admins: the server's split; the role line follows; and a team
 * project's members, who are everyone that opens it, docs/DECISIONS.md "Project contents only for members"), "Everyone
 * at {team} can open it", "Only you can open it", "Only the owner and admins can open it". */
export function panelHeadline(t: T, c: Chip, team: string): string {
  if (c.kind === 'onlyYou') return t('folderAccess.onlyYouOpen')
  if (c.kind === 'team') return t('folderAccess.everyoneOpens', { team })
  if (c.kind === 'adminsOnly') return t('folderAccess.hintAdminsOnly')
  return c.byRole !== undefined || c.members ? t('folderAccess.openCountApart', { n: c.n }) : t('folderAccess.openCount', { n: c.n })
}

/** The chip's accessible name. Apart: "3명이 봐요 · 팀장·관리자 2명도 볼 수 있어요" (a number, never a name; no role part at
 * 0); otherwise the panel's headline. */
export function chipLabel(t: T, c: Chip): string {
  if (c.kind !== 'people' || c.byRole === undefined) return headlineText(t, c)
  return [t('folderAccess.people', { n: c.n }), byRoleLine(t, c.byRole)].filter(Boolean).join(' · ')
}
