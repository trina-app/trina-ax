// Folder sync, the server part (docs/decisions/20261202-folder-sync.md; plan docs/AGENTS/plan/20261202-0756-terminal-
// project-git.md on the branch plan/terminal-project-git, PR 1a). Owner: C (server/src/sync/, registered by
// server/src/routes/sync.ts). The desktop app keeps a project chat's folder in step with the project's team folder. A
// hidden git repo per synced folder on the team server records whole-project points; the computer runs no git.
//
// Every call checks the chat again (the person must still see it), and the folder access: read for link and changes,
// write for send. A refusal has `params.reason` (one fixed word); the app shows its own words for it.
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { RelPath } from './common'
import { endpoint, multipart, stream } from './endpoint'

/** A git commit id (40 hex characters, SHA-1 repos only). */
export const SyncCommit = z.string().regex(/^[0-9a-f]{40}$/)

/** Limits of one send (plan "Zip caps on real bytes"): the zip itself, each entry's real bytes, all entries. */
export const SYNC_ZIP_MAX = 45 * 1024 * 1024
export const SYNC_ENTRY_MAX = 5 * 1024 * 1024
export const SYNC_ENTRIES_MAX = 5000
/** Repo rules (plan decision 5): media over 1 MB and any file over 5 MB stay plain team files, never in the repo. */
export const SYNC_MEDIA_REPO_MAX = 1024 * 1024
export const SYNC_FILE_REPO_MAX = SYNC_ENTRY_MAX
/** A file over this size that a send writes keeps no earlier version. */
export const SYNC_NO_HISTORY_FROM = 20 * 1024 * 1024
/** A folder with more pictures than this keeps its pictures out of the repo (rendered frames). */
export const SYNC_FRAMES_MAX = 200
/** The repo of one synced folder at most (code and text only). */
export const SYNC_REPO_MAX = 1024 * 1024 * 1024
/** Linked subfolders (each its own repo) of one project at most, besides the project folder itself. */
export const SYNC_ROOTS_MAX = 5

/** Why a call was refused (HttpError params.reason). */
export const SYNC_REFUSALS = [
  // git is not on the server (or too old): sync is off; Settings › System says so to admins
  'git_missing',
  // the chat has no project (solo chats and chats shared by name are not synced in this version)
  'no_project',
  // a guest
  'guest',
  // the person cannot open the folder (or it is in the trash)
  'no_access',
  // the chat of the call is one the person cannot see (never in it, deleted, or no such chat: one answer for all, so it
  // never tells whether a chat exists). A person taken out of a people chat gets the chat's own reason,
  // 'no_longer_shared', instead. Both carry a plain sentence
  'not_in_chat',
  // the person can read but not change the folder (send only)
  'read_only',
  // the subfolder is not a folder in the project
  'bad_subfolder',
  // the repo is over SYNC_REPO_MAX
  'repo_full',
  // the folder holds more files than one sync reads (20,000)
  'too_many_files',
  // a path in the send is refused by the exclusion table's rules (a name with ':', a control or format character, a
  // device name, an 8.3 name, '..', an absolute path) or, for a file the send writes, by the rules for a new name
  // (shared/src/manifest/names.ts), or two paths fold to one name. A refusal by name lists every such path in
  // params.paths (params.path: the first): the app leaves them out, lists them and sends the rest
  'bad_path',
  // a zip over the caps, damaged, with two entries of one name, or names that differ between its two directories
  'bad_zip',
  // a media upload that is missing, not finished, or for another path
  'bad_upload',
  // the project has SYNC_ROOTS_MAX linked subfolders already (link of one more, or use of one past them that came back
  // from the trash); the project folder itself is always allowed
  'too_many_roots',
  // the subfolder is inside or around a subfolder that is linked already
  'nested_root',
  // the project's folder uses a GitHub repository (shared/src/api/sync-github.ts): Trina's sync never keeps it
  'github_mode',
  // a path of the send is in a subfolder that has its own access now (made limited since the computer's last look); no
  // folder is named (the sender may not be able to read it): the app learns its left-out folders again at the next link
  'left_out',
] as const
export type SyncRefusal = (typeof SYNC_REFUSALS)[number]

export const SyncLinkBody = z.strictObject({
  chatId: Uuid7,
  /** a folder inside the project's folder, relative to it (needs write access); absent: the whole project folder */
  subfolder: RelPath.refine((p) => p !== '', { message: 'required' }).optional(),
})
export const SyncLinked = z.object({
  syncId: Uuid7,
  mode: z.literal('trina'),
  /** the synced folder's path in the team folder, as it is now */
  folder: z.string(),
  /** the folder's latest point (null: nothing synced yet, an empty folder) */
  head: SyncCommit.nullable(),
  /** false: read only, the computer only receives */
  canSend: z.boolean(),
  /** subfolders inside with their own access ("Limit access"): never synced. Only those the person can see. */
  leftOut: z.array(z.string()),
})
export type SyncLinked = z.infer<typeof SyncLinked>

export const SyncChangesQuery = z.object({
  chatId: Uuid7,
  /** the point the computer has; absent: everything */
  since: SyncCommit.optional(),
})

/** One file of a send's zip, or of the media list. */
export const SyncMediaUpload = z.strictObject({
  path: RelPath,
  /** an upload session (POST /api/upload-sessions, target path = the synced folder plus `path`, onExists replace)
   * with every chunk sent and not completed: the send places it */
  uploadId: Uuid7,
  /** sha256 of the team file the computer last had (null: a new file) */
  baseSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
})

/** The send's description (multipart field `meta`, JSON). The zip (part `file`) holds the changed files by path. */
export const SyncSendMeta = z.strictObject({
  chatId: Uuid7,
  /** the turn this send belongs to (the person's own turn in that chat), for the file events and the audit row */
  turnId: Uuid7.optional(),
  /** the point the computer's files are based on (null: the computer has nothing from the team yet) */
  base: SyncCommit.nullable(),
  /** paths deleted on the computer since `base` */
  deletes: z.array(RelPath.refine((p) => p !== '')).max(SYNC_ENTRIES_MAX).default([]),
  /** large media and files over SYNC_FILE_REPO_MAX, sent as chunked uploads */
  media: z.array(SyncMediaUpload).max(500).default([]),
  /** sha256 of the team file the computer last had (null: none) for zip entries and deletes. Needed for every path the
   * repo does not keep (media over 1 MB, the pictures of a frames folder, files over 5 MB: the `media` list of
   * changes); the server ignores it for paths the repo keeps. Missing for such a path: an unknown base, so a changed
   * file is kept both and a delete is not done. */
  bases: z.array(z.strictObject({ path: RelPath, baseSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable() })).max(SYNC_ENTRIES_MAX).default([]),
})
export type SyncSendMeta = z.infer<typeof SyncSendMeta>
export const SyncSendFields = z.object({
  meta: z.string().min(2).max(2 * 1024 * 1024),
  /** one id on every part of a send the desktop split into parts (by size): on a person's first send the folder's
   * history shows the parts as one first send. Kept apart from `meta` (strict) so an older server ignores it */
  sendId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional(),
})

export const SyncSent = z.object({
  /** the folder's latest point after this send */
  head: SyncCommit.nullable(),
  /** the point made from this send's files (the computer's own files exactly). After a merge `head` also holds other
   * people's bytes: the computer receives changes since `own` before it uses `head` as its base, so every byte it did
   * not send arrives as a received change. Absent with needsCombine. */
  own: SyncCommit.optional(),
  /** paths written or deleted as sent */
  applied: z.array(z.string()),
  /** text conflicts that wait for the AI to combine them: the team file stays for now; the conflicting versions with
   * markers are at chat:sync/<pendingId>/<path> for that chat's turn. The next sync records the combined file. Left
   * 24 h: the team file stays and this version becomes a conflict copy. */
  conflicts: z.array(z.string()),
  /** the waiting combine of `conflicts` (sync_pending) */
  pendingId: Uuid7.optional(),
  /** a file changed on the team since `base`: the team file stays, the computer's version is a conflict copy */
  keptBoth: z.array(z.object({ path: z.string(), copy: z.string() })),
  /** deletes not done: the team file changed since the computer's base, the base is unknown (`bases`), or the path is
   * now a folder. The team file stays and comes back with the next receive. Absent when every delete was done. */
  notDeleted: z.array(z.string()).optional(),
  /** files of the send left out, each with its reason: a type the team files do not keep (a program or script name, a
   * native program, a page named as a picture: uploads/file-type.ts). The team side leaves the same files out. */
  refused: z.array(z.object({ path: z.string(), reason: z.string() })),
  /** `base` is not a point of the folder this server knows (or null on a folder with files): nothing was written. The
   * computer receives first (changes since `base`) and sends again on the new point. `paths`: the sent paths that the
   * team changed too. A known `base` that is not the latest point is merged. */
  needsCombine: z.object({ head: SyncCommit.nullable(), paths: z.array(z.string()) }).optional(),
})
export type SyncSent = z.infer<typeof SyncSent>

/** The zip of GET /api/sync/:id/changes: `changes.json` (this shape) first, then `files/<path>` for each file. */
export const SyncChangesList = z.object({
  head: SyncCommit.nullable(),
  /** the `since` the list is counted from (null: everything). Null for a `since` the server no longer has (its history
   * started again: docs/decisions/20261204-r2-sync-followup.md): the app treats it as a fresh start (a file that differs
   * is kept both, a file the team no longer has is never sent back as new). */
  since: SyncCommit.nullable(),
  files: z.array(z.object({ path: z.string(), size: z.number().int().nonnegative(), sha256: z.string(), exec: z.boolean() })),
  deletes: z.array(z.string()),
  /** every media file and large file of the folder now (never in the repo): fetched with the download route on request */
  media: z.array(z.object({ path: z.string(), size: z.number().int().nonnegative(), sha256: z.string(), version: z.number().int().nonnegative() })),
  leftOut: z.array(z.string()),
  /** restores of the whole folder between `since` and `head` (Files › Version history; server/src/sync/restore.ts),
   * oldest first. Each one brings back other people's bytes, so the app counts it as received code for this computer,
   * also for the person who pressed it (plan decision 12 / C1). Absent from an older server. */
  restores: z.array(z.object({ commit: SyncCommit, by: z.string().nullable(), at: z.string(), to: z.string() })).optional(),
  /** paths whose text conflict waits in this chat for the AI's combine (chat:sync/), as of this call: the app holds its
   * runs in the folder and says so on the pane until the list is empty. Absent from an older server. */
  waiting: z.array(z.string()).optional(),
  /** the team folder's latest changes are not recorded yet: the repo is at SYNC_REPO_MAX even after its history started
   * again (the folder's own files are more than the cap), or the team's storage is full (until space is freed). The
   * list is as of `head`; sends are refused (repo_full, storage_full) meanwhile. */
  full: z.enum(['repo_full', 'storage_full']).optional(),
})
export type SyncChangesList = z.infer<typeof SyncChangesList>

export const SYNC = {
  syncLink: endpoint({ method: 'POST', path: '/api/sync/link', auth: 'user', owner: 'C', body: SyncLinkBody, response: SyncLinked,
    summary: 'Link a project chat\'s folder (or a subfolder of it) for folder sync from the desktop app. Needs read access; a guest, a chat without a project and a folder in the trash are refused (params.reason). Makes the hidden repo and its first point from the team folder. 503 git_missing while the server has no git. 429 past 10 a minute.' }),
  syncChanges: endpoint({ method: 'GET', path: '/api/sync/:id/changes', auth: 'user', owner: 'C', query: SyncChangesQuery, response: stream(false),
    summary: 'The files changed since a point, as one zip: changes.json (SyncChangesList) then files/<path>. Commits the team folder\'s own changes first. Needs read access and the chat. 429 past 60 a minute.' }),
  syncSend: endpoint({ method: 'POST', path: '/api/sync/:id/send', auth: 'user', owner: 'C', body: multipart(SyncSendFields, SYNC_ZIP_MAX), response: SyncSent,
    summary: 'Send the computer\'s changes: a zip of changed files (each at most 5 MB, 45 MB and 5,000 entries in all) and `meta` (SyncSendMeta). One send = one point authored by the person. Each file is written only if the team file did not change since `base`, else both are kept. A known `base` that is not the latest point is merged: clean changes are written, text conflicts wait for the AI at chat:sync/ (conflicts, pendingId), files that cannot be merged are kept both. An unknown `base` writes nothing and answers needsCombine. Needs write access. 429 past 30 a minute.' }),
} as const
