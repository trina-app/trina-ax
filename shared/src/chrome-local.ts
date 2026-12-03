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
import { PRODUCT } from './product'

/** Chrome's name for the helper; its manifest is `<name>.json` in each browser's NativeMessagingHosts folder. Not the
 * desktop app's helper (CHROME_NATIVE_HOST): both can be installed at once. */
export const CHROME_LOCAL_HOST = 'com.mycel.chrome_local'
/** what the two sides speak; each accepts the other one step older (the store often lags the setup command) */
export const CHROME_LOCAL_PROTOCOL = 1
export const CHROME_LOCAL_MIN_PROTOCOL = 1
/** a standalone run's id: `mcp:local:<random>`; the extension refuses any other id from the native port, so the local
 * AI never reaches a team chat's window */
export const LOCAL_RUN_PREFIX = 'mcp:local:'
/** of the extension's 8 task windows, standalone runs hold at most this many: a team's chats are never locked out */
export const LOCAL_RUNS_MAX = 4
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
    apps: z.array(LocalAppResult).max(10).optional() }),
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
])
export type LocalHostFrame = z.infer<typeof LocalHostFrame>

/** Where the setup command and its files live: a redirect to the immutable assets of the GitHub Release
 * `chrome-v<version>` (docs/RELEASE-CI.md section 16). Each extension version shows the command of its own version. */
export const CHROME_LOCAL_INSTALL_BASE = 'https://trina.app/chrome'
export const CHROME_LOCAL_UNINSTALL_URL = `${CHROME_LOCAL_INSTALL_BASE}/uninstall`
/** The one command the person pastes into Terminal (Mac) */
export const localSetupCommand = (version: string) => `curl -fsSL ${CHROME_LOCAL_INSTALL_BASE}/${version}/install.sh | sh`

/** The installer files of a release (docs/decisions/20261202-chrome-local-installer.md), by system */
export type SetupSystem = 'mac' | 'win' | 'deb' | 'rpm'
export function localSetupFile(version: string, sys: SetupSystem, arch: 'x64' | 'arm64' = 'x64'): string {
  switch (sys) {
    case 'mac': return `${PRODUCT.artifactBase}-Chrome-Setup-${version}.dmg`
    case 'win': return `${PRODUCT.artifactBase}-Chrome-Setup-${version}.exe`
    case 'deb': return `trina-chrome_${version}_${arch === 'arm64' ? 'arm64' : 'amd64'}.deb`
    case 'rpm': return `trina-chrome-${version}-1.${arch === 'arm64' ? 'aarch64' : 'x86_64'}.rpm`
  }
}
export const localSetupUrl = (version: string, file: string) => `${CHROME_LOCAL_INSTALL_BASE}/${version}/${file}`
