// <app> in Chrome without a team (docs/decisions/20261201-chrome-standalone-local-mcp.md): the person's own AI app
// (Claude Code, Codex, Claude) runs a local MCP server (chrome-extension/local/), which reaches the extension in each
// browser profile through a helper Chrome starts for our extension ids only (native messaging). The helper serves a Unix
// socket only this OS user can open; each MCP session connects to it. No network port, no account, no server.
//
//   extension <-native port-> helper (`host` mode, one per profile) <-socket lines-> MCP server (`mcp` mode, per AI session)
//
// The browser calls are the team mode's own frames (shared/src/api/chrome.ts): browser.call / browser.cancel / run.end /
// history.search one way, browser.ack / browser.result / history.result / run.stopped back. What is only local is here.
// Pure: no Node, no DOM (imported by the extension and the local program).
import { z } from 'zod'
import { BROWSER_UPLOAD_MAX_FILES, BrowserUploadTicket } from './api/browser'

/** Chrome's name for the helper; its manifest is `<name>.json` in each browser's NativeMessagingHosts folder. Not the
 * desktop app's helper (CHROME_NATIVE_HOST): both can be installed at once. */
export const CHROME_LOCAL_HOST = 'com.mycel.chrome_local'
/** what the two sides speak; each accepts the other one step older (the store often lags the setup command).
 * 2: `local.file` (file_upload of the person's own files, docs/decisions/20261209-chrome-local-file-upload.md); the
 * rest is protocol 1's, so a side of 1 still meets a side of 2 and only file_upload needs both at 2 or later */
export const CHROME_LOCAL_PROTOCOL = 2
export const CHROME_LOCAL_MIN_PROTOCOL = 1
/** how long the extension waits for the person's answer to a site question (ask.html) */
export const CHROME_LOCAL_ASK_MS = 3 * 60_000
/** how long the MCP lets one browser call take (several site questions may come in one call) */
export const CHROME_LOCAL_CALL_MS = 6 * 60_000
/** the protocol both sides need for file_upload of local files */
export const CHROME_LOCAL_FILES_PROTOCOL = 2

/** at most this many bytes of files in one file_upload in Chrome (they cross into the page as base64): the team's tickets
 * and the person's own files alike */
export const CHROME_UPLOAD_MAX_BYTES = 25 * 1024 * 1024
/** at most this many files in one local file_upload (the team tool's own cap) */
export const CHROME_LOCAL_UPLOAD_MAX_FILES = BROWSER_UPLOAD_MAX_FILES
/** the bytes of one `local.file` frame before base64: Chrome takes at most 1 MB per message from a helper; 576 KiB is
 * 768 KiB of base64 (a multiple of 3: no padding inside a file) with room for the rest of the frame */
export const CHROME_LOCAL_FILE_CHUNK = 576 * 1024
/** the base64 of one chunk at most */
export const CHROME_LOCAL_FILE_CHUNK_B64 = (CHROME_LOCAL_FILE_CHUNK / 3) * 4
/** how many bytes a base64 text holds */
export const base64Bytes = (b64: string) => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0)
/** a standalone run's id: `mcp:local:<random>`; the extension refuses any other id from the native port, so the local
 * AI never reaches a team chat's window */
export const LOCAL_RUN_PREFIX = 'mcp:local:'
/** of the extension's 8 task windows (MAX_RUNS), standalone runs hold at most this many, so a team's chats always have
 * at least 8 - 6 = 2 of their own (and any finished run's window). Six: a session with a few agents working at once,
 * each its own task (docs/decisions/20261223-chrome-runs-per-task.md) */
export const LOCAL_RUNS_MAX = 6
/** the folder of the local program under the person's home (0700) */
export const CHROME_LOCAL_DIR = '.trina-chrome'
/** where a Linux package puts the program (root's; the person's own files stay in ~/.trina-chrome) */
export const CHROME_LOCAL_LINUX_DIR = '/opt/trina-chrome'
/** the MCP server's name in the AI apps' settings */
export const CHROME_LOCAL_MCP_NAME = 'trina-chrome'

/** the two sides can talk: each one's protocol is inside the other's range */
export const protocolsMeet = (a: { protocol: number; minProtocol: number }, b: { protocol: number; minProtocol: number }) =>
  a.protocol >= b.minProtocol && b.protocol >= a.minProtocol

/** One browser profile of this computer, as the helper found it (Local State): its key `<browser>/<folder>` */
export const LocalProfile = z.object({
  key: z.string().max(200),
  browser: z.enum(['chrome', 'edge', 'brave']),
  dir: z.string().max(120),
  name: z.string().max(200),
  email: z.string().max(254).optional(),
  /** the browser's own name for it, when the person named the profile in the extension (`name` is then theirs) */
  chromeName: z.string().max(200).optional(),
  /** its person turned standalone off there: the program only says so (no call reaches that profile) */
  off: z.boolean().optional(),
})
export type LocalProfile = z.infer<typeof LocalProfile>

/** A person's AI app connected to this profile now (one per MCP session): the popup shows it with Disconnect */
export const LocalClient = z.object({ id: z.string().max(64), name: z.string().max(80), since: z.number() })
export type LocalClient = z.infer<typeof LocalClient>

/** One row of "Connect all profiles" */
export const ConnectState = z.enum(['connected', 'connecting', 'install', 'skipped', 'failed'])
export type ConnectState = z.infer<typeof ConnectState>
export const ConnectRow = z.object({
  key: z.string().max(200),
  name: z.string().max(200),
  email: z.string().max(254).optional(),
  browser: z.enum(['chrome', 'edge', 'brave']),
  state: ConnectState,
  /** why `failed` (plain words) */
  reason: z.string().max(300).optional(),
})
export type ConnectRow = z.infer<typeof ConnectRow>

/** A profile's site settings, as one profile offers them to another (each copies only after its own person's click) */
export const LocalSiteSettings = z.object({
  sites: z.array(z.string().max(260)).max(500),
  office: z.array(z.string().max(260)).max(500),
  loopback: z.array(z.string().max(260)).max(200),
  allSites: z.boolean(),
})
export type LocalSiteSettings = z.infer<typeof LocalSiteSettings>

/** extension -> helper (beside the team mode's client frames) */
export const LocalExtFrame = z.discriminatedUnion('type', [
  /** the first message: the extension's version range and a one-time mark it wrote into its own storage (the helper
   * finds the profile folder holding it) */
  z.object({ type: z.literal('local.hello'), protocol: z.number().int(), minProtocol: z.number().int(), version: z.string().max(40), mark: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional() }),
  /** "Connect all profiles": `skip` the profiles the person skipped (keys) */
  z.object({ type: z.literal('local.connectAll'), skip: z.array(z.string().max(200)).max(200), stores: z.boolean() }),
  /** the person skipped or un-skipped a row while it runs */
  z.object({ type: z.literal('local.skip'), key: z.string().max(200), skip: z.boolean() }),
  /** offer this profile's site settings to the other connected profiles */
  z.object({ type: z.literal('local.offer'), from: z.string().max(200), settings: LocalSiteSettings }),
  /** Disconnect one AI app (its sessions) */
  z.object({ type: z.literal('local.disconnect'), client: z.string().max(64) }),
  /** add the MCP server to this person's AI apps (Claude Code, Codex, the Claude app): sent by the guide page once the
   * helper says they were not set up for this person yet (a Linux package cannot reach anyone's home), and by Set up
   * again. `force`: also when this person was set up before (an app they removed it from gets it again). */
  z.object({ type: z.literal('local.setupApps'), force: z.boolean() }),
  /** "Also remove from this computer": the helper runs the uninstall for this person */
  z.object({ type: z.literal('local.uninstall') }),
  /** the person renamed this profile in the extension (empty: the browser's own name again) */
  z.object({ type: z.literal('local.label'), label: z.string().max(60) }),
  /** "Allow all sites in all my profiles" in this profile: the program tells the others, whose ask window then offers
   * "all sites here too" (each profile still decides with its own person's click) */
  z.object({ type: z.literal('local.allProfiles'), on: z.boolean() }),
  /** how many profiles this computer has, and how many are connected now (the popup offers Connect all only when one
   * is left) */
  z.object({ type: z.literal('local.profiles') }),
])
export type LocalExtFrame = z.infer<typeof LocalExtFrame>

/** One AI app's setup: added (with the settings file it changed), absent (not on this computer), or failed (the line
 * to type, when its own command did not work) */
export const LocalAppResult = z.object({
  app: z.enum(['claude', 'codex', 'claude-desktop']),
  state: z.enum(['added', 'absent', 'failed']),
  file: z.string().max(500).optional(),
})
export type LocalAppResult = z.infer<typeof LocalAppResult>

/** helper -> extension (beside the team mode's server frames) */
export const LocalHostFrame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('local.ready'), protocol: z.number().int(), minProtocol: z.number().int(), version: z.string().max(40), profile: LocalProfile.nullable(),
    /** the AI apps were set up for this person (by the installer, the setup command or an earlier local.setupApps);
     * missing from an older helper: taken as set up */
    appsSetUp: z.boolean().optional(),
    /** what that setup found and changed (the guide page says "no AI app found" from it) */
    apps: z.array(LocalAppResult).max(10).optional(),
    /** the person skipped this profile in "Connect all": a profile that turned itself on goes off again */
    skipped: z.boolean().optional(),
    /** another profile of this person allows all sites in all their profiles (a hint for the ask window only) */
    allProfiles: z.boolean().optional(),
    /** this installation of the program (made at install, gone with Remove): a profile that kept its grants from an
     * earlier installation drops them */
    installId: z.string().regex(/^[0-9a-f]{32}$/).optional() }),
  /** the two sides cannot talk: which one is older */
  z.object({ type: z.literal('local.mismatch'), protocol: z.number().int(), minProtocol: z.number().int(), version: z.string().max(40) }),
  z.object({ type: z.literal('local.clients'), clients: z.array(LocalClient).max(64) }),
  z.object({ type: z.literal('local.progress'), rows: z.array(ConnectRow).max(300), done: z.boolean() }),
  /** another profile offers its site settings: this profile's person decides in its own window */
  z.object({ type: z.literal('local.offer'), from: z.string().max(200), settings: LocalSiteSettings }),
  /** the answer to local.setupApps */
  z.object({ type: z.literal('local.apps'), apps: z.array(LocalAppResult).max(10) }),
  /** the answer to local.uninstall: what is left to do by hand (nothing when empty) */
  z.object({ type: z.literal('local.removed'), ok: z.boolean() }),
  /** "Allow all sites in all my profiles" went on or off in another profile (the same hint as in local.ready) */
  z.object({ type: z.literal('local.allProfiles'), on: z.boolean() }),
  /** this profile's name changed (the person renamed it): the profile as the program names it now */
  z.object({ type: z.literal('local.profile'), profile: LocalProfile }),
  /** the answer to local.profiles: browser profiles on this computer (with or without the extension) and the
   * connected ones */
  z.object({ type: z.literal('local.profiles'), total: z.number().int().min(0), live: z.number().int().min(0) }),
  /** one piece of a file of this computer for a file_upload call that follows (protocol 2): the AI app's MCP read it
   * (the person's own file, read as that app may), the call names it by `ticket` (random, once), the pieces come in
   * order from `offset` 0 and the extension checks the whole by its size and sha256 before the page sees it */
  z.object({ type: z.literal('local.file'), ticket: BrowserUploadTicket, size: z.number().int().min(0).max(CHROME_UPLOAD_MAX_BYTES), offset: z.number().int().min(0).max(CHROME_UPLOAD_MAX_BYTES), data: z.string().max(CHROME_LOCAL_FILE_CHUNK_B64) }),
  /** the session that sent these tickets closed before a call took them: the extension forgets them now */
  z.object({ type: z.literal('local.fileDrop'), tickets: z.array(BrowserUploadTicket).max(100) }),
])
export type LocalHostFrame = z.infer<typeof LocalHostFrame>

// where the installers live: chrome-local-files.ts (no zod there: the release check runs it without `bun install`)
export * from './chrome-local-files'
