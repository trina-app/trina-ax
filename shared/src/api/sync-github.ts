// Folder sync, GitHub mode (docs/decisions/20261205-folder-sync-github.md; plan
// docs/AGENTS/plan/20261205-1010-folder-sync-github.md). Owner: C (server/src/sync/github.ts, registered by
// server/src/routes/sync-github.ts).
//
// Trina's sync (shared/src/api/sync.ts) is the default: nobody is asked. An editor may switch a project's folder to a
// GitHub repository from the quiet line on the terminal pane ("Developers can use a GitHub repository instead"). The
// choice is the project's, followed by every computer. In GitHub mode Trina's sync never touches the folder, the folder
// has no Version history in Files, and the person clones the repository themselves (GitHub's token stays on the server:
// the computer never gets it). The repository list comes only from the requester's own personal GitHub connection. An
// admin can reset the choice (resetSyncGitHub): the project goes back to Trina's sync.
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { empty, endpoint } from './endpoint'

/** A GitHub account or repository name as this feature takes it: GitHub's own characters only, never `.` or `..` (the
 * name goes into a clone address and a shell line). */
export const GITHUB_NAME = /^[A-Za-z0-9_.-]{1,100}$/
export const isGitHubName = (s: unknown): s is string => typeof s === 'string' && GITHUB_NAME.test(s) && s !== '.' && s !== '..'
export const GitHubName = z.string().refine(isGitHubName, { message: 'not a GitHub name' })

/** Why a GitHub-mode call was refused (HttpError params.reason), besides the folder sync's own (no_project, guest,
 * no_access, read_only). */
export const SYNC_GITHUB_REFUSALS = [
  // the project's folder is kept by Trina's sync already (a sync_roots row) and the request did not confirm that Trina's
  // sync stops for everyone (replaceTrina)
  'mode_set',
  // the project uses another repository already
  'other_repo',
  // the repository is not one the person's own GitHub connection reaches
  'not_reachable',
  // the person has no personal GitHub connection (or it needs a new sign-in)
  'not_connected',
] as const

export const SyncModeQuery = z.object({ chatId: Uuid7 })
export const SyncMode = z.object({
  /** none: nobody linked the folder yet; trina: Trina's sync keeps it; github: a GitHub repository does */
  mode: z.enum(['none', 'trina', 'github']),
  /** the project's repository (github only, and only for the person who set it and for admins: others ask them) */
  repo: z.object({ owner: z.string(), name: z.string() }).optional(),
  /** github: the name of the person who set it (null: their account is gone), for "Ask {linker} for the repository" */
  linker: z.string().nullable().optional(),
  /** github: when it was set (the computer starts again when this changes: another repository's commits) */
  setAt: z.string().optional(),
  /** the person set GitHub mode */
  mine: z.boolean(),
  /** the person may change the project folder (an editor) and it does not use GitHub yet: their pane offers the quiet
   * "use a GitHub repository instead" line; mode none for a reader means their computer waits for an editor */
  canChoose: z.boolean(),
  /** github: the repository is no longer one its linker's own GitHub connection lists (renamed, moved, deleted, access
   * taken away): an admin switches the folder back to normal sync. Absent: reachable, or it could not be told now
   * (GitHub did not answer, a list cut short), or only the linker's sign-in lapsed (`signedOut`) */
  gone: z.literal(true).optional(),
  /** github: the linker's own GitHub connection is gone or needs a new sign-in, so the repository cannot be checked (it
   * may be fine): the linker connects GitHub again. Older servers said `gone` for this */
  signedOut: z.literal(true).optional(),
  /** github: the person is the owner or an admin, so their pane offers "Switch back to normal sync" (resetSyncGitHub) */
  canReset: z.literal(true).optional(),
})
export type SyncMode = z.infer<typeof SyncMode>

export const SyncGitHubRepo = z.object({ owner: z.string(), name: z.string(), private: z.boolean() })
export type SyncGitHubRepo = z.infer<typeof SyncGitHubRepo>
export const SyncGitHubRepos = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ok'),
    repos: z.array(SyncGitHubRepo),
    /** GitHub has more than were listed (more installations or pages than one look reads) */
    more: z.boolean(),
    /** where the person lets the app see more repositories (null: the server's app has no slug) */
    installUrl: z.string().nullable(),
  }),
  /** no personal GitHub connection, or its sign-in no longer works: the computer shows one line and Connect */
  z.object({ state: z.literal('not_connected') }),
])
export type SyncGitHubRepos = z.infer<typeof SyncGitHubRepos>

/** replaceTrina: the person saw that Trina's sync of the project stops for everyone (needed when Trina's sync keeps it) */
export const SyncGitHubBody = z.strictObject({ chatId: Uuid7, owner: GitHubName, repo: GitHubName, replaceTrina: z.boolean().optional() })

export const SYNC_GITHUB = {
  syncMode: endpoint({ method: 'GET', path: '/api/sync/mode', auth: 'user', owner: 'C', query: SyncModeQuery, response: SyncMode,
    summary: 'How a project chat\'s folder is kept in step: none yet, Trina\'s sync, or a GitHub repository. The repository\'s name only for the person who set it and for admins; others get the setter\'s name to ask. For someone who can see the chat and its project folder; a guest is refused.' }),
  syncGitHubRepos: endpoint({ method: 'GET', path: '/api/sync/github/repos', auth: 'user', owner: 'C', query: SyncModeQuery, response: SyncGitHubRepos,
    summary: 'The GitHub repositories the requester\'s own personal GitHub connection reaches (GitHub\'s installations of the server\'s app), to pick one for a project folder. Never a team connection or another person\'s. Needs edit access to the chat\'s project folder. 429 past 10 a minute.' }),
  setSyncGitHub: endpoint({ method: 'POST', path: '/api/sync/github', auth: 'user', owner: 'C', body: SyncGitHubBody, response: SyncMode,
    summary: 'Set a project folder to use a GitHub repository instead of Trina\'s sync (editors). The repository must be one the requester\'s own GitHub connection reaches. When Trina\'s sync keeps the folder already, the body must carry replaceTrina: true (the person saw that it stops for everyone), else mode_set. Another repository set already: other_repo. Audited. 429 past 10 a minute.' }),
  resetSyncGitHub: endpoint({ method: 'DELETE', path: '/api/admin/sync/github/:projectId', auth: 'admin', owner: 'C', response: empty, status: 204,
    summary: 'An admin resets a project\'s GitHub choice: the folder goes back to Trina\'s sync (its earlier history is kept) or to no choice. Audited with the repository it had. 404 when the project has none.' }),
} as const
