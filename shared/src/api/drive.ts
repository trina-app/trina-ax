// Google Drive: a person's own connection, and Drives an admin shares with the team (docs/GOOGLE-DRIVE.md "Sharing a
// Drive with the team"). OAuth secrets never cross this API.
import { z } from 'zod'
import { DriveId } from '../drive-tools'
import { endpoint, empty } from './endpoint'
import { CLAIM_DRIVE_FLOW_PATH } from './auth'
import { IntegrationAccess } from './integrations'
/** What a disconnect did at Google: revoked, could not be told (unavailable), not asked (another sign-in here uses the
 * same grant: not_needed), or kept on purpose (kept: the hosting service's shared Google app, whose grant the same
 * person's other Trina servers and teams use too; docs/decisions/20261128-google-broker-grant-kept.md). */
export const Revocation = z.enum(['revoked', 'unavailable', 'not_needed', 'kept'])
export type Revocation = z.infer<typeof Revocation>
export const DriveAccount = z.object({ name: z.string().nullable(), email: z.string().nullable() })
/** A folder (or a shared drive) a team share gives access to, with everything below it. */
export const DriveShareFolder = z.object({ id: z.string(), name: z.string(), kind: z.enum(['folder', 'drive']) })
export type DriveShareFolder = z.infer<typeof DriveShareFolder>
/** A team share as a member it is for sees it: its name and folders. Never the account, never a token. */
export const DriveTeamShare = z.object({ id: z.string(), name: z.string(), folders: z.array(DriveShareFolder), wholeDrive: z.boolean() })
export type DriveTeamShare = z.infer<typeof DriveTeamShare>
/** `personalAllowed`: always true now (no members' switch since 2026-11-12, docs/DECISIONS.md "No members' switch for
 * connectors"); kept for older apps, which may still read false from an older server. `teamShares`: the Drives an admin
 * shares with this person, usable without a connection. `hostedApp`: the sign-in uses the hosting service's shared
 * Google app (not a company's own), which Google may show as unverified while its review is pending; an older server
 * sends none. */
export const DriveConnection = z.object({
  configured: z.boolean(), status: z.enum(['disabled', 'disconnected', 'connected', 'needs_reconnect']),
  account: DriveAccount.nullable(), scopes: z.array(z.string()), expiresAt: z.string().nullable(),
  personalAllowed: z.boolean().optional(), teamShares: z.array(DriveTeamShare).optional(), hostedApp: z.boolean().optional(),
})
export type DriveConnection = z.infer<typeof DriveConnection>
export const DriveFlow = z.object({
  flowId: z.string(), state: z.enum(['pending', 'exchanging', 'ready', 'failed', 'expired', 'completed']),
  account: DriveAccount.nullable(), expiresAt: z.string(), reason: z.string().nullable(),
})
export type DriveFlow = z.infer<typeof DriveFlow>
/** Admin › App connectors: whether this server has a Google client, where it came from, and whether an admin can set
 * it up here. `source`: "app" set up in this page, "server" by the operator (installer, client file or environment),
 * "service" a hosted server that signs in through the hosting service (nothing to set up).
 * `blocked`: why the page cannot set it up ("hosted" the hosting service owns it, "server" the operator's own client,
 * "public_host" no public https address to send Google back to). Never the client secret, never the client ID. */
/** `membersCanConnect`: always true now: once Google Drive is set up every member may connect their own (no members'
 * switch since 2026-11-12, docs/DECISIONS.md "No members' switch for connectors"; kept for older apps). `sharesOn`: team
 * shares that work now. */
export const DriveAdminStatus = z.object({
  configured: z.boolean(), source: z.enum(['app', 'server', 'service', 'none']), canSetUp: z.boolean(),
  blocked: z.enum(['hosted', 'server', 'public_host']).nullable(), redirectUri: z.string().nullable(), connectedMembers: z.number().int(),
  membersCanConnect: z.boolean().optional(), sharesOn: z.number().int().optional(),
  /** The Drive shared with the team, as the Welcome's tools step and the chat's connect card show it (the first that
   * works, else the first; null: none): its account, whether it works, how many it reaches and whether its rule reaches
   * nobody. Never its folders or rule; the list (listDriveShares) is the team's Google data and asks for the step-up
   * (docs/decisions/20261207-step-up-google-data-only.md). Absent from an older server. */
  teamShare: z.object({
    id: z.string(), name: z.string(), account: DriveAccount, status: z.enum(['connected', 'needs_reconnect']),
    usedBy: z.number().int(), nobody: z.boolean(),
  }).nullable().optional(),
})
export type DriveAdminStatus = z.infer<typeof DriveAdminStatus>
/** A Drive an admin shares with the team, as admins see it. `reason` while it needs a new sign-in: "owner_gone" the
 * admin whose Google account it is left, was disabled or is no longer an admin (its tokens were deleted);
 * "signed_out" Google refused the sign-in; "client_changed" the server's Google client changed. `usedBy`: the active
 * people its rule reaches today. Never a token. */
export const DriveShare = z.object({
  id: z.string(), name: z.string(), account: DriveAccount, owner: z.object({ id: z.string(), name: z.string() }).nullable(),
  folders: z.array(DriveShareFolder), wholeDrive: z.boolean(), access: IntegrationAccess,
  status: z.enum(['connected', 'needs_reconnect']), reason: z.enum(['owner_gone', 'signed_out', 'client_changed']).nullable(),
  usedBy: z.number().int(), createdAt: z.string(), updatedAt: z.string(),
})
export type DriveShare = z.infer<typeof DriveShare>
export const DriveShareName = z.string().trim().min(1).max(60)
export const UpdateDriveShareBody = z.object({
  name: DriveShareName.optional(), folders: z.array(DriveId).max(50).optional(), wholeDrive: z.boolean().optional(), access: IntegrationAccess.optional(),
}).strict()
/** `membersOn`: ignored (kept so an older app's request still parses); there is no members' switch to turn on since
 * 2026-11-12 (docs/DECISIONS.md "No members' switch for connectors"). */
export const CompleteDriveFlowBody = z.object({ membersOn: z.literal(true).optional() })
/** `connectUrl`: on a hosted team that signs in through the hosting service, its own start page for this sign-in
 * (it explains Google's screen, then links to `authorizationUrl`). The web opens it first; the phone app opens Google.
 * `openPath`: only for a sign-in started in the desktop app, a page of this server (GO_PATH with a key) that the app
 * opens in the system browser instead: it names the Trina person the Drive will belong to, then links on to the
 * sign-in page (server/src/integrations/google-drive/app-return.ts). It lets no browser finish anything. */
/** A Google sign-in's start: `client` 'desktop' when the desktop app's page starts it (its session may be recorded as
 * another kind): a return in a browser without a session then waits for the app's one-time code (app-return.ts) */
export const StartBody = z.object({ client: z.literal('desktop').optional() })
const Authorization = z.object({ flowId: z.string(), authorizationUrl: z.string().url(), connectUrl: z.string().url().optional(), openPath: z.string().max(512).optional(), expiresAt: z.string() })
/** The Google OAuth web client: the JSON file Google Cloud downloads (`file`), or its client ID and secret. */
export const SetDriveClientBody = z.object({
  file: z.string().min(1).max(16_384).optional(), clientId: z.string().min(1).max(512).optional(), clientSecret: z.string().min(1).max(4096).optional(),
}).strict().refine((b) => (b.file !== undefined) !== (b.clientId !== undefined || b.clientSecret !== undefined) && (b.file !== undefined || (b.clientId !== undefined && b.clientSecret !== undefined)),
  { message: 'give the client file, or the client ID and secret' })
export const DRIVE = {
  myDriveConnection: endpoint({ method: 'GET', path: '/api/integrations/google-drive', auth: 'user', owner: 'C', response: DriveConnection, summary: 'Own Google Drive connection; never a token.' }),
  authorizeDrive: endpoint({ method: 'POST', path: '/api/integrations/google-drive/authorize', auth: 'user', owner: 'C', body: StartBody, response: Authorization, summary: 'Start personal Google authorization in a system browser.' }),
  driveFlow: endpoint({ method: 'GET', path: '/api/integrations/google-drive/flows/:id', auth: 'user', owner: 'C', response: DriveFlow, summary: 'Poll the flow started by this same signed-in session.' }),
  completeDriveFlow: endpoint({ method: 'POST', path: '/api/integrations/google-drive/flows/:id/complete', auth: 'user', owner: 'C', body: CompleteDriveFlowBody, response: DriveConnection, summary: 'Confirm the Google account shown by this own authorization flow. membersOn is ignored (no members switch since 2026-11-12).' }),
  claimDriveFlow: endpoint({ method: 'POST', path: CLAIM_DRIVE_FLOW_PATH, auth: 'user', owner: 'C', body: z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict(), response: DriveFlow, summary: 'The desktop app finishes a sign-in Google answered in a browser without a session: the one-time code from the return page (link fragment). Only a flow of this same session; the person then confirms the account.' }),
  cancelDriveFlow: endpoint({ method: 'DELETE', path: '/api/integrations/google-drive/flows/:id', auth: 'user', owner: 'C', response: empty, status: 204, summary: 'Cancel this own authorization flow.' }),
  disconnectDrive: endpoint({ method: 'DELETE', path: '/api/integrations/google-drive', auth: 'user', owner: 'C', response: z.object({ disconnected: z.literal(true), revocation: Revocation }), summary: 'Immediately disable own Drive access, then attempt Google revocation.' }),
  driveAdminStatus: endpoint({ method: 'GET', path: '/api/admin/google-drive', auth: 'admin', owner: 'C', response: DriveAdminStatus, summary: 'Whether Google Drive is set up on this server, by whom, and how many members are connected; never the client.' }),
  setDriveClient: endpoint({ method: 'PUT', path: '/api/admin/google-drive/client', auth: 'admin', owner: 'C', stepUp: 'google-data', body: SetDriveClientBody, response: DriveAdminStatus, summary: 'Set up Google Drive with a Google OAuth web client (stored as a private server file; members then connect their own account). Refused on hosted servers, without a public address, and when the operator set the client.' }),
  setDriveMembers: endpoint({ method: 'PUT', path: '/api/admin/google-drive/members', auth: 'admin', owner: 'C', body: z.object({ on: z.boolean() }).strict(), response: DriveAdminStatus, summary: 'The old members switch, kept for older apps: admin-only, changes nothing (every member may connect their own once Google Drive is set up).' }),
  listDriveShares: endpoint({ method: 'GET', path: '/api/admin/google-drive/shares', auth: 'admin', owner: 'C', stepUp: 'google-data', response: z.object({ items: z.array(DriveShare) }), summary: 'Drives shared with the team: account, folders, who may use them; never a token.' }),
  authorizeDriveShare: endpoint({ method: 'POST', path: '/api/admin/google-drive/shares/authorize', auth: 'admin', owner: 'C', stepUp: 'google-data', body: StartBody.extend({ shareId: z.string().optional() }).strict(), response: Authorization, summary: 'Start the Google sign-in for a Drive to share with the team (or a new sign-in for one, shareId). Polled and cancelled like an own flow.' }),
  completeDriveShareFlow: endpoint({ method: 'POST', path: '/api/admin/google-drive/shares/flows/:id/complete', auth: 'admin', owner: 'C', stepUp: 'google-data', body: z.object({ name: DriveShareName.optional() }).strict(), response: DriveShare, summary: 'Confirm the Google account: a new share (no folders and nobody yet), or the new sign-in of a share.' }),
  driveShareFolders: endpoint({ method: 'GET', path: '/api/admin/google-drive/shares/:id/folders', auth: 'admin', owner: 'C', stepUp: 'google-data', query: z.object({ q: z.string().trim().max(100).optional() }), response: z.object({ items: z.array(DriveShareFolder) }), summary: "The share account's top-level folders and shared drives, or folders whose name has q." }),
  updateDriveShare: endpoint({ method: 'PATCH', path: '/api/admin/google-drive/shares/:id', auth: 'admin', owner: 'C', stepUp: 'google-data', body: UpdateDriveShareBody, response: DriveShare, summary: 'Change a share: its name, folders (checked with Google), the whole Drive, who may use it.' }),
  stopDriveShare: endpoint({ method: 'DELETE', path: '/api/admin/google-drive/shares/:id', auth: 'admin', owner: 'C', stepUp: 'google-data', response: z.object({ stopped: z.literal(true), revocation: Revocation }), summary: 'Stop sharing: the tokens are deleted at once, then Google revocation is attempted.' }),
} as const
