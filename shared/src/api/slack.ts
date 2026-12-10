// The Slack connector (docs/SLACK.md, docs/DECISIONS.md "Slack 커넥터"). Owner: C (server/src/integrations/slack/,
// server/src/routes/slack.ts).
//
// Each team makes an internal Slack app in its own workspace from the manifest below and pastes its two tokens; the
// server keeps one Socket Mode connection to Slack (no public address needed). Or, where the hosting service serves
// the server, the owner adds the official app with "Add to Slack" and copies nothing (mode 'official': the hosting
// service holds the app's secrets and its one connection, and hands this server only its workspace's envelopes and
// bot token). Admins manage Slack too (state, "Add to Slack", on/off, Remove); the team's own app (its tokens: save,
// replace, remove) stays the owner's (docs/DECISIONS.md "Admins manage Slack", 2026-11-13). People link their Slack account to their
// own account here with a one-time link they get in Slack; asking @app in Slack then runs a normal chat turn as them.
// No response of this API ever carries a token: they come in sealed in the browser ('slack.token') and the screen
// only learns whether they are saved.
import { z } from 'zod'
import { IsoTime, RelPath } from './common'
import { Uuid7 } from '../ids'
import { AnswerSharePlace } from './rooms'
import { endpoint, empty } from './endpoint'
import { SealedSecret } from './credentials'

/** off: not turned on (or no tokens) · connecting · connected · error: lastError says why */
export const SlackState = z.enum(['off', 'connecting', 'connected', 'error'])
export type SlackState = z.infer<typeof SlackState>
/** Connecting for longer than this (seconds) is a problem, not a wait: a Socket Mode hello comes within seconds and
 * the hosting service answers its first poll at once, so two minutes means something is in the way. */
export const SLACK_CONNECTING_SLOW_S = 120

/** reason codes only (never Slack's own text): the screen puts them in the reader's words. The official app's own:
 * broker_unreachable (the hosting service does not answer now), not_served (it does not serve this server now),
 * removed (the app was removed from the workspace: "Add to Slack" again) */
export const SlackErrorCode = z.enum(['invalid_auth', 'token_revoked', 'missing_scope', 'not_bot_token', 'not_app_token', 'enterprise_install', 'workspace_changed', 'socket_mode_off', 'app_mismatch', 'unreachable', 'ratelimited', 'key_unsafe', 'broker_unreachable', 'not_served', 'removed', 'bot_refused', 'unknown'])
export type SlackErrorCode = z.infer<typeof SlackErrorCode>

export const SlackWorkspace = z.object({ teamId: z.string(), name: z.string(), url: z.string().nullable() })
export type SlackWorkspace = z.infer<typeof SlackWorkspace>

export const SlackAdmin = z.object({
  /** own: the team's own Slack app (its tokens pasted here); official: the hosting service's app, added with "Add to
   * Slack" (only its bot token is here) */
  mode: z.enum(['own', 'official']),
  /** the hosting service serves this server now: "Add to Slack" can be used (while no own app is saved) */
  official: z.boolean(),
  /** the owner turned it on (off by default) */
  enabled: z.boolean(),
  /** both tokens are saved (the official app: its bot token) */
  tokens: z.boolean(),
  workspace: SlackWorkspace.nullable(),
  /** the app's name as people find it in Slack (`@` and `/invite` go by it): the bot user's display name as Slack says
   * it (read when the tokens are saved and at each connection), else the manifest's; never its user name (`trinaax`) */
  botName: z.string().nullable(),
  /** the Slack app's id (A…), for links to its settings pages in Slack; null until known */
  appId: z.string().nullable(),
  state: SlackState,
  /** while `state` is connecting: how many seconds it has been (the server's clock); null otherwise. Over
   * SLACK_CONNECTING_SLOW_S the screens say Slack is not answering, with what to do (docs/DECISIONS.md "Slack: one
   * state for the list and the page"). Optional: an older server does not send it. */
  connectingFor: z.number().int().nonnegative().nullable().optional(),
  lastError: SlackErrorCode.nullable(),
  /** where the links in Slack open (the address the owner saved the tokens from) */
  linkOrigin: z.string().nullable(),
  /** people who linked their Slack account */
  linked: z.number().int(),
  /** the app manifest to paste in Slack (JSON), and the address that opens Slack's "create app" with it filled in */
  manifest: z.string(),
  createUrl: z.string().url(),
  /** the app's client id and secret are saved ("Sign in with Slack") */
  signIn: z.boolean(),
  /** where Slack sends people back after "Sign in with Slack" (in the manifest); null: the team has no https address */
  redirectUrl: z.string().nullable(),
  /** whether the bot may read threads and channels (docs/SLACK.md "Marketplace-safe reading": the bot scopes
   * channels:history and groups:history): ok, missing (an app from before them: "Update Slack permissions"), null (no
   * tokens, or Slack has not said yet) */
  readScopes: z.enum(['ok', 'missing']).nullable(),
  /** the bot scopes to add for reading (own app: OAuth & Permissions › Bot Token Scopes); empty when none is missing */
  missingScopes: z.array(z.string()),
})
export type SlackAdmin = z.infer<typeof SlackAdmin>

export const SlackTokensBody = z.object({
  /** Bot User OAuth Token (xoxb-), sealed for 'slack.token' */
  botToken: SealedSecret,
  /** App-Level Token with connections:write (xapp-), sealed for 'slack.token' */
  appToken: SealedSecret,
  /** Basic Information › App Credentials: the Client ID (not a secret) and the Client Secret, sealed for 'slack.token' */
  clientId: z.string().max(64),
  clientSecret: SealedSecret,
  /** the address the page is open at (window.location.origin), as with GET /api/admin/slack: where links open and the
   * redirect URL of "Sign in with Slack", the same one the manifest showed */
  origin: z.string().max(200).optional(),
})

export const MySlack = z.object({
  /** the team uses Slack (turned on, tokens saved) */
  available: z.boolean(),
  workspace: z.string().nullable(),
  link: z.object({ slackUserId: z.string(), slackName: z.string().nullable(), linkedAt: IsoTime }).nullable(),
  /** "Sign in with Slack" can be used to link (the app's client id and secret saved, an https address) */
  signIn: z.boolean(),
  /** someone else set this account's e-mail in the last 7 days: the e-mail proves nothing until then */
  emailSetByOther: z.boolean(),
  /** the AI may read Slack threads and channels for me: linked, and the Slack app has the reading permissions (only
   * conversations the app was invited to and I am in) */
  read: z.boolean(),
})
export type MySlack = z.infer<typeof MySlack>

/** the token from the address /slack/link?t=<token> (43 characters); sent in a POST body, never in a path */
export const SlackLinkBody = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
export const SlackLinkPreview = z.object({
  workspace: z.string(),
  /** as Slack's profile says: the display name, the full name and the user name (all set by the person, so the page
   * shows them together with the id) */
  slack: z.object({ userId: z.string(), name: z.string().nullable(), realName: z.string().nullable(), handle: z.string().nullable() }),
  /** the person signed in here, who would be linked */
  me: z.object({ name: z.string(), username: z.string() }),
  expiresAt: IsoTime,
  /** this account is linked to another Slack account already: unlink that one first (confirm answers 409) */
  linkedElsewhere: z.boolean(),
  /** the proof (docs/DECISIONS.md "Slack 커넥터"): the Slack account's e-mail, as Slack gives it, is this account's.
   * mismatch / missing / recent: confirm is refused; the person links with "Sign in with Slack" instead (`signIn`);
   * unavailable: Slack did not answer now. */
  emailCheck: z.enum(['match', 'mismatch', 'missing', 'recent', 'unavailable']),
  /** "Sign in with Slack" can be used here instead */
  signIn: z.boolean(),
  /** the e-mail of this account that was compared (the person's own; Slack's is not shown) */
  email: z.string().nullable(),
})
export type SlackLinkPreview = z.infer<typeof SlackLinkPreview>

/** A Slack channel "Send to Slack" may post to: one I am in and the team's Slack app was invited to (docs/SLACK.md
 * "Send to Slack"). A channel shared with another organization (Slack Connect) is never listed. */
export const SlackChannel = z.object({ id: z.string(), name: z.string(), private: z.boolean() })
export type SlackChannel = z.infer<typeof SlackChannel>
export const SlackChannels = z.object({ items: z.array(SlackChannel) })
export type SlackChannels = z.infer<typeof SlackChannels>
/** What "Send to Slack" sends as a card: a finished answer of a chat I see, or a team file I may open. */
export const SlackSendItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('answer'), chatId: Uuid7, messageId: Uuid7 }).strict(),
  z.object({ kind: z.literal('file'), path: RelPath }).strict(),
])
export type SlackSendItem = z.infer<typeof SlackSendItem>
export const SlackSendBody = z.object({
  channel: z.string().regex(/^[CG][A-Z0-9]{2,40}$/),
  item: SlackSendItem,
  /** "Send anyway": the key of the notice I was shown (it binds what it said, the item, the channel and me) */
  confirmKey: z.string().max(200).optional(),
}).strict()
export type SlackSendBody = z.infer<typeof SlackSendBody>
/** sent, or a notice first: what it used that not everyone on the team can see (the places as I may be told them, my
 * own material apart, "other material"); posted only with its key. */
export const SlackSendResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('sent') }),
  z.object({
    status: z.literal('confirm'),
    places: z.array(AnswerSharePlace),
    own: z.array(z.enum(['folder', 'browser', 'connection'])),
    otherPlaces: z.boolean(),
    /** how many people of the channel's linked Trina accounts cannot open it (null: not known) */
    unable: z.number().int().nonnegative().nullable(),
    key: z.string(),
  }),
])
export type SlackSendResult = z.infer<typeof SlackSendResult>

export const SLACK = {
  slackAdmin: endpoint({ method: 'GET', path: '/api/admin/slack', auth: 'admin', owner: 'C', query: z.object({ origin: z.string().max(200).optional() }), response: SlackAdmin, summary: 'The Slack connector: state, workspace, the manifest to create the app with. Never a token.' }),
  saveSlackTokens: endpoint({ method: 'PUT', path: '/api/admin/slack/tokens', auth: 'owner', owner: 'C', body: SlackTokensBody, response: SlackAdmin, summary: 'Check and save the bot and app-level tokens (sealed in the browser). The owner only. Another workspace than before removes every link.' }),
  setSlackEnabled: endpoint({ method: 'POST', path: '/api/admin/slack/enabled', auth: 'admin', owner: 'C', body: z.object({ enabled: z.boolean() }), response: SlackAdmin, summary: 'Turn the connector on (needs saved tokens) or off.' }),
  removeSlack: endpoint({ method: 'DELETE', path: '/api/admin/slack', auth: 'admin', owner: 'C', response: SlackAdmin, summary: 'Remove the tokens and every link; the connector is off. The team\'s own Slack app (mode own, tokens saved): the owner only (an admin: 403 owner_only).' }),
  mySlack: endpoint({ method: 'GET', path: '/api/slack/me', auth: 'user', owner: 'C', response: MySlack, summary: 'Whether the team uses Slack and the Slack account linked to me.' }),
  unlinkSlack: endpoint({ method: 'DELETE', path: '/api/slack/me', auth: 'user', owner: 'C', response: MySlack, summary: 'Unlink my Slack account.' }),
  previewSlackLink: endpoint({ method: 'POST', path: '/api/slack/link/preview', auth: 'user', owner: 'C', body: SlackLinkBody, response: SlackLinkPreview, summary: 'What confirming this one-time link would link: the Slack account and me. Changes nothing.' }),
  confirmSlackLink: endpoint({ method: 'POST', path: '/api/slack/link/confirm', auth: 'user', owner: 'C', body: SlackLinkBody, response: MySlack, summary: 'Link the Slack account of this one-time link to me (used up).' }),
  startSlackSignIn: endpoint({ method: 'POST', path: '/api/slack/signin', auth: 'user', owner: 'C', body: z.object({}), response: z.object({ authorizationUrl: z.string().url() }), summary: 'Start "Sign in with Slack" to link the Slack account I sign in to (10 minutes, this session only).' }),
  recheckSlackReadScopes: endpoint({ method: 'POST', path: '/api/admin/slack/read-scopes/recheck', auth: 'admin', owner: 'C', body: z.object({}), response: SlackAdmin, summary: '"I updated them": asks Slack again now which permissions the Slack app\'s bot has (reading threads and channels).' }),
  startSlackInstall: endpoint({ method: 'POST', path: '/api/admin/slack/official/install', auth: 'admin', owner: 'C', body: z.object({ origin: z.string().max(200).optional() }), response: z.object({ authorizationUrl: z.string().url() }), summary: '"Add to Slack": Slack\'s install page of the hosting service\'s official app (10 minutes, this owner or admin only). `origin`: the address the page is open at, where links in Slack open.' }),
  cancelSlackSignIn: endpoint({ method: 'DELETE', path: '/api/slack/signin/flow', auth: 'user', owner: 'C', response: empty, status: 204, summary: 'Cancel my "Sign in with Slack" of this session that is still waiting: a window left open cannot finish it afterwards.' }),
  cancelSlackInstall: endpoint({ method: 'DELETE', path: '/api/admin/slack/install/flow', auth: 'admin', owner: 'C', response: empty, status: 204, summary: 'Cancel my "Add to Slack" of this session that is still waiting: a window left open cannot finish it afterwards.' }),
  slackChannels: endpoint({ method: 'GET', path: '/api/slack/channels', auth: 'user', owner: 'C', response: SlackChannels, summary: '"Send to Slack": the Slack channels my linked Slack account is in and the team\'s Slack app was invited to (no Slack Connect channel). Not linked: an empty list. Kept 30 seconds per person; 60 lists per person in 15 minutes, then 429.' }),
  sendToSlack: endpoint({ method: 'POST', path: '/api/slack/send', auth: 'user', owner: 'C', body: SlackSendBody, response: SlackSendResult, summary: 'Post a card of a finished answer I see, or a team file I may open, to a Slack channel I and the app are in: title, a short excerpt, a picture when the app may upload files, and an "Open in Trina" link that opens only through Trina\'s own access. First the check of sharing wider: what it used that not everyone on the team can see answers `confirm` (post again with its key). A confidential chat: 409 slack_confidential; Slack Connect or a channel not shared with the app: 409 slack_channel; not linked: 409 slack_not_linked; past 30 sends per person in 15 minutes: 429. Nothing about who may open it in Trina changes.' }),
  cancelSlackLink: endpoint({ method: 'POST', path: '/api/slack/link/cancel', auth: 'user', owner: 'C', body: SlackLinkBody, response: empty, status: 204, summary: 'Throw this one-time link away without linking.' }),
} as const
