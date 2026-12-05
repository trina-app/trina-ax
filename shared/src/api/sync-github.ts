// Folder sync, GitHub mode (docs/decisions/20261205-folder-sync-github.md; plan
// docs/AGENTS/plan/20261205-1010-folder-sync-github.md). Owner: C (server/src/sync/github.ts, registered by
// server/src/routes/sync-github.ts).
//
// When a project chat's folder is first linked on a computer, the person picks "Keep in step with the team" (Trina's
// sync, shared/src/api/sync.ts) or "Connect a GitHub repository". The choice is the project's: set by the first editor
// who links, followed by every later computer. In GitHub mode Trina's sync never touches the folder, the folder has no
// Version history in Files, and the person clones the repository themselves (GitHub's token stays on the server: the
// computer never gets it). The repository list comes only from the requester's own personal GitHub connection.
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { endpoint } from './endpoint'

/** A GitHub account or repository name as this feature takes it: GitHub's own characters only, never `.` or `..` (the
 * name goes into a clone address and a shell line). */
export const GITHUB_NAME = /^[A-Za-z0-9_.-]{1,100}$/
export const isGitHubName = (s: unknown): s is string => typeof s === 'string' && GITHUB_NAME.test(s) && s !== '.' && s !== '..'
export const GitHubName = z.string().refine(isGitHubName, { message: 'not a GitHub name' })

/** Why a GitHub-mode call was refused (HttpError params.reason), besides the folder sync's own (no_project, guest,
 * no_access, read_only). */
export const SYNC_GITHUB_REFUSALS = [
  // the project's folder is kept by Trina's sync already (a sync_roots row): its mode is set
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
  /** the project's repository (github only) */
  repo: z.object({ owner: z.string(), name: z.string() }).optional(),
  /** the person set GitHub mode (only their pane says "Uses GitHub: owner/repo") */
  mine: z.boolean(),
  /** mode none and the person may change the folder: their computer offers the two choices */
  canChoose: z.boolean(),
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

export const SyncGitHubBody = z.strictObject({ chatId: Uuid7, owner: GitHubName, repo: GitHubName })

export const SYNC_GITHUB = {
  syncMode: endpoint({ method: 'GET', path: '/api/sync/mode', auth: 'user', owner: 'C', query: SyncModeQuery, response: SyncMode,
    summary: 'How a project chat\'s folder is kept in step: none yet, Trina\'s sync, or a GitHub repository (with its name). For someone who can see the chat and its project folder; a guest is refused.' }),
  syncGitHubRepos: endpoint({ method: 'GET', path: '/api/sync/github/repos', auth: 'user', owner: 'C', query: SyncModeQuery, response: SyncGitHubRepos,
    summary: 'The GitHub repositories the requester\'s own personal GitHub connection reaches (GitHub\'s installations of the server\'s app), to pick one for a project folder. Never a team connection or another person\'s. Needs edit access to the chat\'s project folder. 429 past 10 a minute.' }),
  setSyncGitHub: endpoint({ method: 'POST', path: '/api/sync/github', auth: 'user', owner: 'C', body: SyncGitHubBody, response: SyncMode,
    summary: 'Set a project folder to use a GitHub repository instead of Trina\'s sync (the first editor who links decides). The repository must be one the requester\'s own GitHub connection reaches. Refused when Trina\'s sync keeps the folder already (mode_set) or another repository is set (other_repo). 429 past 10 a minute.' }),
} as const
