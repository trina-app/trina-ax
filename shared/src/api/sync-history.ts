// The whole-folder history of a synced folder, on the web (plan docs/AGENTS/plan/20261202-0756-terminal-project-git.md
// on the branch plan/terminal-project-git, "Whole-project history and restore (web)", PR 3; decision
// docs/decisions/20261203-folder-history.md). Owner: C (server/src/sync/history.ts and restore.ts, registered by
// server/src/routes/sync-history.ts).
//
// The Files screen shows "Version history" in the menu of a folder that the folder sync keeps (mode 'trina' only). The
// list shows each point of the folder, newest first, with the names of the people as they are now; a row opens to its
// file names. A person who can change the folder can restore the whole folder to a point and can start the history
// again (the way out when the history is full). A person who can only read the folder sees the list only.
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { endpoint } from './endpoint'
import { SyncCommit } from './sync'

/** A synced folder the person can open (the Files screen's menu shows Version history only for these). */
export const SyncFolder = z.object({
  syncId: Uuid7,
  /** the folder's path in the team folder now */
  folder: z.string(),
  /** 'trina': the team server keeps the history. Other modes (GitHub, later) show no Version history here. */
  mode: z.string(),
  /** the person can change the folder: restore and "Start the history again" are shown */
  canRestore: z.boolean(),
  /** a chat's synced folder whose access the chat manages (docs/decisions/20261205-folder-sync-solo.md): the Files
   * screen says so inside it ("Who can open this folder follows the chat …"). `title`: the chat's title now. Absent: a
   * project's folder, a chat folder still in its creator's own files, or an older server */
  chat: z.object({ chatId: Uuid7, title: z.string() }).optional(),
  /** mode 'github' (docs/decisions/20261205-folder-sync-github.md): a project folder kept by a GitHub repository, not by
   * Trina (syncId is then the project's id; no Version history). `repo` "owner/name" only for the person who set it and
   * for admins; `linker` that person's name now (null: unknown or gone), for "ask {name}" */
  github: z.object({ repo: z.string().nullable(), linker: z.string().nullable() }).optional(),
})
export type SyncFolder = z.infer<typeof SyncFolder>
export const SyncFolders = z.object({ folders: z.array(SyncFolder) })
export type SyncFolders = z.infer<typeof SyncFolders>

/** A person of a point, with the name as it is now (null: the account was deleted, "Former member"). */
export const SyncPerson = z.object({ id: z.string(), name: z.string().nullable() })
export type SyncPerson = z.infer<typeof SyncPerson>

/**
 * What made a point:
 * - computer: a send from a computer (one person);
 * - team: changes made in the team folder (Files screen, the server's AI, uploads), one or more people (none known:
 *   "the team");
 * - merge: two people's changes combined;
 * - restore: a person restored the folder to an earlier point (`restoredTo`: that point's time);
 * - restart: a person started the history again (earlier points are gone);
 * - removed: every file this point changed was deleted for good later, so it holds none of them now (server/src/sync/
 *   rewrite.ts). Older apps never see it in a list they read with an older contract: they show the people only.
 */
export const SYNC_POINT_KINDS = ['computer', 'team', 'merge', 'restore', 'restart', 'removed'] as const
export type SyncPointKind = (typeof SYNC_POINT_KINDS)[number]

export const SyncPoint = z.object({
  commit: SyncCommit,
  kind: z.enum(SYNC_POINT_KINDS),
  people: z.array(SyncPerson),
  /** files changed at this point (files in limited subfolders and files removed for good are not counted) */
  files: z.number().int().nonnegative(),
  at: z.string(),
  /** restore: the time of the point the folder was restored to */
  restoredTo: z.string().optional(),
  /** true: the folder's first point, sent from a computer ("Dion sent the folder for the first time"). Absent: any other
   * point, or an older server */
  first: z.literal(true).optional(),
})
export type SyncPoint = z.infer<typeof SyncPoint>

export const SyncHistoryQuery = z.object({
  /** points to skip from the newest (paging) */
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(30),
})
export const SyncHistory = z.object({
  syncId: Uuid7,
  folder: z.string(),
  mode: z.string(),
  canRestore: z.boolean(),
  /** the history's size on the server and its limit ("Start the history again" frees it) */
  bytes: z.number().int().nonnegative(),
  maxBytes: z.number().int().positive(),
  /** newest first */
  points: z.array(SyncPoint),
  /** more points after these (the next page) */
  more: z.boolean(),
  /** content deleted for good was removed from this history then (the dialog says so in one line) */
  removedAt: z.string().optional(),
})
export type SyncHistory = z.infer<typeof SyncHistory>

export const SyncPointFiles = z.object({
  files: z.array(z.object({ path: z.string(), change: z.enum(['added', 'changed', 'deleted']) })),
})
export type SyncPointFiles = z.infer<typeof SyncPointFiles>

export const SyncRestoreBody = z.strictObject({ commit: SyncCommit })
export const SyncRestored = z.object({
  /** the new point: the restore itself (it can be restored back) */
  head: SyncCommit,
  /** files written back to how they were at that point */
  written: z.number().int().nonnegative(),
  /** files the point did not have, moved to the team trash */
  removed: z.number().int().nonnegative(),
  /** files that could not be written (a folder or a large file in their place now): left as they are */
  skipped: z.array(z.string()),
  /** computers' changes that were waiting to be combined, kept as conflict copies */
  closed: z.number().int().nonnegative(),
})
export type SyncRestored = z.infer<typeof SyncRestored>

export const SyncRestarted = z.object({ head: SyncCommit.nullable(), bytes: z.number().int().nonnegative() })
export type SyncRestarted = z.infer<typeof SyncRestarted>

export const SYNC_HISTORY = {
  syncFolders: endpoint({ method: 'GET', path: '/api/sync/folders', auth: 'user', owner: 'C', response: SyncFolders,
    summary: 'The synced folders the person can open now (folder sync), each with its mode and whether the person can restore it. The Files screen shows Version history in their menu. A guest gets an empty list.' }),
  syncHistory: endpoint({ method: 'GET', path: '/api/sync/:id/history', auth: 'user', owner: 'C', query: SyncHistoryQuery, response: SyncHistory,
    summary: 'The points of a synced folder, newest first: who (names as they are now; null for a deleted account), how many files, when. Needs read access to the folder. 429 past 60 a minute.' }),
  syncPoint: endpoint({ method: 'GET', path: '/api/sync/:id/history/:commit', auth: 'user', owner: 'C', response: SyncPointFiles,
    summary: 'The file names changed at one point of a synced folder. Files in limited subfolders and files removed for good are left out. Needs read access to the folder.' }),
  syncRestore: endpoint({ method: 'POST', path: '/api/sync/:id/restore', auth: 'user', owner: 'C', body: SyncRestoreBody, response: SyncRestored,
    summary: 'Restore the whole synced folder to a point, as one new point by the person (it can be restored back). Changed files keep their versions; files the point did not have go to the team trash; media and large files stay as they are. Waiting combines are closed as conflict copies first. Needs write access. 429 past 10 a minute.' }),
  syncRestart: endpoint({ method: 'POST', path: '/api/sync/:id/restart', auth: 'user', owner: 'C', response: SyncRestarted,
    summary: 'Start the history of a synced folder again: the folder now becomes the only point and every earlier point is removed (the way out when the history is full). The files do not change. Needs write access. 429 past 10 a minute.' }),
} as const
